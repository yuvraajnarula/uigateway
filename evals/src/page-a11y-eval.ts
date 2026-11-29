import { build } from "esbuild";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { composePage, type PageResponsiveMode } from "../../packages/gateway/src/composition";
import { verifyPage } from "../../packages/verifier/src/page";
import { makeGateway, sampleHandoff } from "../../test/helpers";

interface Check {
  name: string;
  passed: boolean;
  detail: string;
}

interface AxeViolation {
  id: string;
  impact: string | null;
  help: string;
  nodes: Array<{ target: string[] }>;
}

const CHROME =
  process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const MODES: PageResponsiveMode[] = ["tailwind", "mui", "chakra", "mantine", "html"];
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const INTERACTIVE =
  'a[href],button,input,select,textarea,summary,[tabindex]:not([tabindex="-1"])';

async function main(): Promise<void> {
  const require = createRequire(import.meta.url);
  const axePath = require.resolve("axe-core/axe.min.js");
  const root = join(process.cwd(), ".tmp", `page-a11y-${process.pid}`);
  mkdirSync(root, { recursive: true });

  const handoff = sampleHandoff({
    scaffold_mode: "page",
    page_plan: {
      primary_task: "Find an order and open its detail.",
      regions: [
        { id: "region-toolbar", label: "Filters", intent_ids: ["submit-order"] },
        { id: "region-orders-table", label: "Orders", intent_ids: ["orders-table"] },
        { id: "region-summary-card", label: "Summary", intent_ids: ["summary-card"] },
      ],
      nav_targets: [{ label: "Orders", target: "#region-orders-table" }],
      responsive: [
        {
          region_id: "region-orders-table",
          breakpoint: "md",
          strategy: "cards",
          detail: "One column below md, two columns above.",
        },
        {
          region_id: "region-summary-card",
          breakpoint: "md",
          strategy: "collapse",
          detail: "Keep the summary available through a disclosure.",
        },
      ],
      required_states: ["loading", "empty", "error"],
    },
  });

  const gateway = makeGateway();
  const submitted = await gateway.submit(handoff);
  if (!submitted.result) {
    throw new Error(`fixture handoff failed: ${submitted.error?.message ?? submitted.outcome}`);
  }

  const result = submitted.result;
  const firstPage = composePage(handoff, result.intents, { responsiveMode: "tailwind" });
  if (!firstPage) throw new Error("gateway did not compose a page");

  writeFileSync(
    join(root, "box-stub.tsx"),
    [
      "export function Box({ component, as, sx, display, flexDirection, gap, gridTemplateColumns, overflowX, flexWrap, children, ...rest }: any) {",
      '  const Tag = (component ?? as ?? "div") as any;',
      "  return <Tag {...rest}>{children}</Tag>;",
      "}",
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(root, "main.tsx"),
    [
      'import { createRoot } from "react-dom/client";',
      'import Page from "./Page";',
      'const requestedState = new URLSearchParams(location.search).get("state");',
      'createRoot(document.getElementById("root")!).render(<Page {...(requestedState ? { state: requestedState as any } : {})} />);',
      "",
    ].join("\n"),
  );
  writeFileSync(
    join(root, "index.html"),
    [
      "<!doctype html>",
      '<html lang="en">',
      "  <head>",
      '    <meta charset="utf-8" />',
      '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
      "    <title>Generated page accessibility</title>",
      '    <link rel="stylesheet" href="/bundle.css" />',
      "  </head>",
      '  <body><div id="root"></div><script src="/bundle.js"></script></body>',
      "</html>",
      "",
    ].join("\n"),
  );

    const stubTarget = handoff.page_plan?.regions[1]?.id ?? "region-main";
  const intentStubs: Array<{ filename: string; code: string }> = [];
  for (const spec of firstPage.imports) {
    if (!spec.module.startsWith(".")) continue;
    const filename = `${spec.module.slice(2)}.tsx`;
    const components = spec.names.map((name) => {
      const label = name.replace(/^Intent/, "").replace(/([a-z])([A-Z])/g, "$1 $2");
      return [
        `export function ${name}() {`,
        "  return (",
        `    <div data-stub="${name}">`,
        `      <h3>${label}</h3>`,
        `      <button type="button">Open ${label}</button>`,
        `      <a href="#${stubTarget}">View section</a>`,
        "    </div>",
        "  );",
        "}",
        "",
      ].join("\n");
    });
    const code = components.join("\n");
    intentStubs.push({ filename, code });
    writeFileSync(join(root, filename), code);
  }

  const server = createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0];
    const headers = { "cache-control": "no-store" };
    if (path === "/" || path === "/index.html") {
      response.writeHead(200, { ...headers, "content-type": "text/html; charset=utf-8" });
      response.end(readFileSync(join(root, "index.html")));
      return;
    }
    if (path === "/bundle.js") {
      response.writeHead(200, { ...headers, "content-type": "text/javascript; charset=utf-8" });
      response.end(readFileSync(join(root, "bundle.js")));
      return;
    }
    if (path === "/bundle.css") {
      response.writeHead(200, { ...headers, "content-type": "text/css; charset=utf-8" });
      response.end(readFileSync(join(root, "bundle.css")));
      return;
    }
    if (path === "/favicon.ico") {
      response.writeHead(204, headers);
      response.end();
      return;
    }
    response.writeHead(404, headers);
    response.end("not found");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server did not bind");
  const url = `http://127.0.0.1:${address.port}/`;

  const checks: Check[] = [];
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  try {
    for (const mode of MODES) {
              const page = composePage(handoff, result.intents, { responsiveMode: mode });
        if (!page) throw new Error(`no page for mode ${mode}`);
        if (page.files.length > 1) {
          writeFileSync(join(root, "page-state.tsx"), page.files[1].code);
        } else if (page.files.length === 1) {
          writeFileSync(join(root, "page-state.tsx"), page.files[0].code);
        }
            const staticFiles = [...page.files.map((file) => ({ filename: file.filename, code: file.code })), ...intentStubs];
      const staticCheck = verifyPage({
        code: page.code,
        files: staticFiles,
        page_plan: handoff.page_plan,
      });
      checks.push({
        name: `${mode}: static verify_page`,
        passed: staticCheck.passed,
        detail: staticCheck.passed
          ? "syntax, anchors, ids, imports and responsive utilities pass"
          : staticCheck.issues.map((issue) => issue.message).join("; "),
      });

      const compileCheck = verifyPage({
        code: page.code,
        files: staticFiles,
        page_plan: handoff.page_plan,
        compile: true,
      });
      checks.push({
        name: `${mode}: compiled verify_page`,
        passed: compileCheck.passed,
        detail: compileCheck.passed
          ? "tsc found no errors in the generated page and related scaffolds"
          : compileCheck.issues.map((issue) => issue.message).join("; "),
      });

      writeFileSync(join(root, "Page.tsx"), page.code);
      for (const file of page.files) writeFileSync(join(root, file.filename), file.code);
      await build({
        entryPoints: [join(root, "main.tsx")],
        outfile: join(root, "bundle.js"),
        bundle: true,
        platform: "browser",
        format: "iife",
        jsx: "automatic",
        absWorkingDir: root,
        alias: {
          "@mui/material": join(root, "box-stub.tsx"),
          "@chakra-ui/react": join(root, "box-stub.tsx"),
          "@mantine/core": join(root, "box-stub.tsx"),
        },
        define: { "process.env.NODE_ENV": '"production"' },
        logLevel: "silent",
      });

      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const browserPage = await context.newPage();
      const consoleErrors: string[] = [];
      browserPage.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(message.text());
      });
      browserPage.on("pageerror", (error) => consoleErrors.push(error.message));

      await browserPage.goto(url, { waitUntil: "networkidle" });
      await browserPage.waitForSelector("main");
      await browserPage.addScriptTag({ path: axePath });

      const axe = await browserPage.evaluate(
        async ({ tags }) => {
          const axeGlobal = (window as unknown as {
            axe: {
              run: (
                context: Document,
                options: unknown,
              ) => Promise<{ violations: AxeViolation[] }>;
            };
          }).axe;
          return axeGlobal.run(document, { runOnly: { type: "tag", values: tags } });
        },
        { tags: AXE_TAGS },
      );
      checks.push({
        name: `${mode}: axe WCAG A/AA`,
        passed: axe.violations.length === 0,
        detail:
          axe.violations.length === 0
            ? "no WCAG A/AA violations"
            : axe.violations
                .map((violation) => `${violation.id} (${violation.impact ?? "unknown"})`)
                .join(", "),
      });

      const landmarks = await browserPage.evaluate(() => ({
        mains: document.querySelectorAll("main").length,
        labelledNav: document.querySelectorAll("nav[aria-label]").length,
      }));
      checks.push({
        name: `${mode}: landmarks`,
        passed: landmarks.mains === 1 && landmarks.labelledNav >= 1,
        detail: `main=${landmarks.mains}, labelled nav=${landmarks.labelledNav}`,
      });

      const brokenAnchors = await browserPage.$$eval('a[href^="#"]', (links) =>
        links
          .map((link) => link.getAttribute("href") ?? "")
          .filter((href) => href === "#" || !document.getElementById(href.slice(1))),
      );
      checks.push({
        name: `${mode}: anchors`,
        passed: brokenAnchors.length === 0,
        detail: brokenAnchors.length === 0 ? "all anchors resolve" : brokenAnchors.join(", "),
      });

      const duplicateIds = await browserPage.evaluate(() => {
        const seen = new Set<string>();
        const duplicates = new Set<string>();
        for (const element of document.querySelectorAll("[id]")) {
          if (seen.has(element.id)) duplicates.add(element.id);
          seen.add(element.id);
        }
        return [...duplicates];
      });
      checks.push({
        name: `${mode}: unique ids`,
        passed: duplicateIds.length === 0,
        detail: duplicateIds.length === 0 ? "no duplicate ids" : duplicateIds.join(", "),
      });

      const interactiveCount = await browserPage.evaluate((selector) => {
        let visible = 0;
        document.querySelectorAll<HTMLElement>(selector).forEach((element) => {
          if (element.getClientRects().length === 0) return;
          element.dataset.a11yIndex = String(visible);
          visible += 1;
        });
        return visible;
      }, INTERACTIVE);
      const focused = new Set<string>();
      for (let index = 0; index < interactiveCount + 4; index += 1) {
        await browserPage.keyboard.press("Tab");
        const focusedIndex = await browserPage.evaluate(
          () => (document.activeElement as HTMLElement | null)?.dataset?.a11yIndex ?? "",
        );
        if (focusedIndex) focused.add(focusedIndex);
      }
      checks.push({
        name: `${mode}: keyboard reachability`,
        passed: focused.size === interactiveCount && interactiveCount > 0,
        detail: `${focused.size}/${interactiveCount} interactive elements reached by Tab`,
      });

      await browserPage.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await browserPage.keyboard.press("Tab");
      const focusStyle = await browserPage.evaluate(() => {
        const element = document.activeElement as HTMLElement | null;
        if (!element) return { tag: "none", outlineStyle: "none", outlineWidth: "0px" };
        const style = getComputedStyle(element);
        return {
          tag: element.tagName.toLowerCase(),
          outlineStyle: style.outlineStyle,
          outlineWidth: style.outlineWidth,
        };
      });
      checks.push({
        name: `${mode}: visible keyboard focus`,
        passed: focusStyle.outlineStyle !== "none" && focusStyle.outlineWidth !== "0px",
        detail: `${focusStyle.tag} outline: ${focusStyle.outlineStyle} ${focusStyle.outlineWidth}`,
      });

      const collapseId = "page-disclosure-region-summary-card";
      const collapseContent = browserPage.locator(`[id="${collapseId}-content"]`);
      const collapseToggle = browserPage.locator(`[id="${collapseId}-toggle"]`);
      const collapseLabel = browserPage.locator(`label[for="${collapseId}-toggle"]`);
      checks.push({
        name: `${mode}: collapse expanded above breakpoint`,
        passed:
          (await collapseContent.isVisible()) &&
          (await collapseToggle.isHidden()) &&
          (await collapseLabel.isHidden()),
        detail: "content visible; toggle and label hidden above md",
      });

      await browserPage.setViewportSize({ width: 390, height: 844 });
      const mobile = await browserPage.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      checks.push({
        name: `${mode}: no mobile horizontal overflow`,
        passed: mobile.scrollWidth <= mobile.innerWidth + 1,
        detail: `scrollWidth=${mobile.scrollWidth}, viewport=${mobile.innerWidth}`,
      });

      const collapsedAtMobile =
        (await collapseContent.isHidden()) && (await collapseLabel.isVisible());
      await collapseLabel.click();
      const openedAtMobile = await collapseContent.isVisible();
      await collapseLabel.click();
      const reclosedAtMobile = await collapseContent.isHidden();
      checks.push({
        name: `${mode}: collapse is a disclosure below breakpoint`,
        passed: collapsedAtMobile && openedAtMobile && reclosedAtMobile,
        detail: `collapsed=${collapsedAtMobile}, opens=${openedAtMobile}, recloses=${reclosedAtMobile}`,
      });

      for (const state of ["loading", "empty", "error"] as const) {
        await browserPage.goto(`${url}?state=${state}`, { waitUntil: "networkidle" });
        const status = browserPage.getByRole(state === "error" ? "alert" : "status").first();
        const statusText = (await status.textContent()) ?? "";
        const contentHidden = await browserPage.locator('[id="region-submit-order"]').isHidden();
        const busy = await browserPage.getAttribute("main", "aria-busy");
        checks.push({
          name: `${mode}: required state ${state}`,
          passed:
            (await status.isVisible()) &&
            contentHidden &&
            (state !== "loading" || busy === "true"),
          detail: `${statusText.trim()} (content hidden=${contentHidden}, aria-busy=${busy})`,
        });
      }

      checks.push({
        name: `${mode}: no console errors`,
        passed: consoleErrors.length === 0,
        detail: consoleErrors.length === 0 ? "none" : consoleErrors.join(" | "),
      });

      await context.close();
    }
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(root, { recursive: true, force: true });
  }

  for (const check of checks) {
    console.log(`${check.passed ? "PASS" : "FAIL"}  ${check.name} — ${check.detail}`);
  }
  const failed = checks.filter((check) => !check.passed);
  if (failed.length > 0) {
    console.error(`\n${failed.length}/${checks.length} generated-page checks failed`);
    process.exitCode = 1;
    return;
  }
  console.log(`\n${checks.length}/${checks.length} generated-page checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
