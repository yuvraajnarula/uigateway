import { build } from "esbuild";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { chromium } from "playwright-core";
import { detectProject } from "@uigw/profile";
import {
  defaultKb,
  existingChakraDesign,
  existingMantineDesign,
  existingMuiDesign,
  makeGateway,
  projectDir,
  SAMPLE_INTENTS,
  sampleHandoff,
} from "../../test/helpers";

import { verifyPage } from "../../packages/verifier/src/page";

interface Case {
  name: string;
  project: "existing-mui" | "existing-chakra" | "existing-mantine";
  design: () => string;
  provider: "mui" | "chakra" | "mantine";
}

interface Check {
  name: string;
  passed: boolean;
  detail: string;
}

interface AxeViolation {
  id: string;
  impact: string | null;
  nodes: Array<{ target: string[]; failureSummary?: string; html?: string }>;
}

const CHROME =
  process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";
const AXE_TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"];
const INTERACTIVE =
  'a[href],button,input,select,textarea,summary,[tabindex]:not([tabindex="-1"])';
const CASES: Case[] = [
  { name: "mui", project: "existing-mui", design: existingMuiDesign, provider: "mui" },
  { name: "chakra", project: "existing-chakra", design: existingChakraDesign, provider: "chakra" },
  { name: "mantine", project: "existing-mantine", design: existingMantineDesign, provider: "mantine" },
];

function mainEntry(provider: Case["provider"]): string {
  if (provider === "mui") {
    return [
      'import { createRoot } from "react-dom/client";',
      'import { ThemeProvider } from "@mui/material/styles";',
      'import CssBaseline from "@mui/material/CssBaseline";',
      'import { designTheme } from "./theme.tokens";',
      'import Page from "./Page";',
      'createRoot(document.getElementById("root")!).render(<ThemeProvider theme={designTheme}><CssBaseline /><Page /></ThemeProvider>);',
      "",
    ].join("\n");
  }
  if (provider === "chakra") {
    return [
      'import { createRoot } from "react-dom/client";',
      'import { ChakraProvider } from "@chakra-ui/react";',
      'import { designTheme } from "./theme.tokens";',
      'import Page from "./Page";',
      'createRoot(document.getElementById("root")!).render(<ChakraProvider theme={designTheme}><Page /></ChakraProvider>);',
      "",
    ].join("\n");
  }
  return [
    'import { createRoot } from "react-dom/client";',
    'import { MantineProvider } from "@mantine/core";',
    'import "@mantine/core/styles.css";',
    'import { designTheme } from "./theme.tokens";',
    'import Page from "./Page";',
    'createRoot(document.getElementById("root")!).render(<MantineProvider theme={designTheme}><Page /></MantineProvider>);',
    "",
  ].join("\n");
}

async function main(): Promise<void> {
  const require = createRequire(import.meta.url);
  const axePath = require.resolve("axe-core/axe.min.js");
  const root = join(process.cwd(), ".tmp", `page-real-${process.pid}`);
  mkdirSync(root, { recursive: true });

  writeFileSync(
    join(root, "index.html"),
    [
      "<!doctype html>",
      '<html lang="en">',
      "  <head>",
      '    <meta charset="utf-8" />',
      '    <meta name="viewport" content="width=device-width, initial-scale=1" />',
      "    <title>Real page accessibility</title>",
      '    <link rel="stylesheet" href="/bundle.css" />',
      "  </head>",
      '  <body><div id="root"></div><script src="/bundle.js"></script></body>',
      "</html>",
      "",
    ].join("\n"),
  );

  const server = createServer((request, response) => {
    const path = (request.url ?? "/").split("?")[0];
    const headers = { "cache-control": "no-store" };
    const files: Record<string, [string, string]> = {
      "/": ["index.html", "text/html; charset=utf-8"],
      "/index.html": ["index.html", "text/html; charset=utf-8"],
      "/bundle.js": ["bundle.js", "text/javascript; charset=utf-8"],
      "/bundle.css": ["bundle.css", "text/css; charset=utf-8"],
    };
    const entry = files[path];
    if (entry) {
      try {
        const body = readFileSync(join(root, entry[0]));
        response.writeHead(200, { ...headers, "content-type": entry[1] });
        response.end(body);
        return;
      } catch {
        if (path === "/bundle.css") {
          response.writeHead(200, { ...headers, "content-type": entry[1] });
          response.end("");
          return;
        }
      }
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
    for (const testCase of CASES) {
      const profile = detectProject(projectDir(testCase.project));
      const gateway = makeGateway({ kb: defaultKb(profile) });
      const handoff = sampleHandoff({
        design_md: testCase.design(),
        project: { dir: projectDir(testCase.project) },
        intents: [SAMPLE_INTENTS[0]!, SAMPLE_INTENTS[2]!],
        scaffold_mode: "page",
        page_plan: {
          primary_task: "Review the order summary.",
          regions: [
            { id: "region-submit-order", label: "Actions", intent_ids: ["submit-order"] },
            { id: "region-summary-card", label: "Summary", intent_ids: ["summary-card"] },
          ],
          nav_targets: [{ label: "Summary", target: "#region-summary-card" }],
          responsive: [
            {
              region_id: "region-summary-card",
              breakpoint: "md",
              strategy: "cards",
              detail: "One column below md, two columns above.",
            },
          ],
          required_states: ["loading", "empty", "error"],
        },
      });
      const response = await gateway.submit(handoff);
      const result = response.result;
      if (!result) throw new Error(`${testCase.name}: submit failed: ${response.error?.message ?? response.outcome}`);
      const pageCode = result.page?.code;
      if (!pageCode) throw new Error(`${testCase.name}: no composed page`);
      const unmapped = result.intents.filter((intent) => !intent.scaffold);
      if (unmapped.length > 0) {
        throw new Error(`${testCase.name}: unmapped intents ${unmapped.map((intent) => intent.intent_id).join(", ")}`);
      }
      const theme = result.token_projection?.find(
        (projection) => projection.library === testCase.provider,
      );
      if (!theme?.files[0]) throw new Error(`${testCase.name}: no native theme projection`);
      writeFileSync(join(root, "theme.tokens.ts"), theme.files[0].code);

      const intentScaffoldFiles: Array<{ filename: string; code: string }> = [];
      for (const intent of result.intents) {
        if (!intent.scaffold) continue;
        const filename = `${intent.intent_id
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-|-$/g, "")}.tsx`;
        intentScaffoldFiles.push({ filename, code: intent.scaffold! });
        writeFileSync(join(root, filename), intent.scaffold!);
      }
      writeFileSync(join(root, "Page.tsx"), pageCode);
      for (const file of result.page?.files ?? []) {
        writeFileSync(join(root, file.filename), file.code);
      }
      writeFileSync(join(root, "main.tsx"), mainEntry(testCase.provider));
      await build({
        entryPoints: [join(root, "main.tsx")],
        outfile: join(root, "bundle.js"),
        bundle: true,
        platform: "browser",
        format: "iife",
        jsx: "automatic",
        absWorkingDir: root,
        define: { "process.env.NODE_ENV": '"production"' },
        loader: { ".css": "css" },
        logLevel: "silent",
      });

      const verifyFiles = [...intentScaffoldFiles, ...result.page?.files ?? []];
      const staticCheck = verifyPage({
        code: pageCode,
        files: verifyFiles,
        page_plan: handoff.page_plan,
      });
      checks.push({
        name: `${testCase.name}: static verify_page`,
        passed: staticCheck.passed,
        detail: staticCheck.passed
          ? "syntax, anchors, ids, imports and responsive utilities pass"
          : staticCheck.issues.map((issue) => issue.message).join("; "),
      });

      const compileResult = verifyPage({
        code: pageCode,
        files: verifyFiles,
        page_plan: handoff.page_plan,
        compile: true,
      });
      const compileIssues = compileResult.issues.filter(
        (issue) => issue.code === "COMPILE_ERROR",
      );
      checks.push({
        name: `${testCase.name}: compiled verify_page`,
        passed: compileResult.passed && compileIssues.length === 0,
        detail:
          compileIssues.length > 0
            ? compileIssues.map((issue) => issue.message).join("; ")
            : compileResult.passed
              ? "tsc compiled the composed page and intent scaffolds"
              : compileResult.issues.map((issue) => issue.message).join("; "),
      });

      const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
      const page = await context.newPage();
      const consoleErrors: string[] = [];
      page.on("console", (message) => {
        if (message.type() === "error") consoleErrors.push(message.text());
      });
      page.on("pageerror", (error) => consoleErrors.push(error.message));
      await page.goto(url, { waitUntil: "networkidle" });
      await page.waitForSelector("main");
      await page.addScriptTag({ path: axePath });

      const axe = await page.evaluate(
        async ({ tags }) => {
          const axeGlobal = (window as unknown as {
            axe: {
              run: (context: Document, options: unknown) => Promise<{ violations: AxeViolation[] }>;
            };
          }).axe;
          return axeGlobal.run(document, { runOnly: { type: "tag", values: tags } });
        },
        { tags: AXE_TAGS },
      );
      checks.push({
        name: `${testCase.name}: axe WCAG A/AA`,
        passed: axe.violations.length === 0,
        detail:
          axe.violations.length === 0
            ? "no WCAG A/AA violations"
            : axe.violations
                .map(
                  (violation) =>
                    `${violation.id} (${violation.impact ?? "unknown"}): ${violation.nodes
                      .flatMap((node) => [...node.target, node.failureSummary ?? ""])
                      .join(", ")}`,
                )
                .join(" | "),
      });

      const landmarks = await page.evaluate(() => ({
        mains: document.querySelectorAll("main").length,
        labelledNav: document.querySelectorAll("nav[aria-label]").length,
      }));
      checks.push({
        name: `${testCase.name}: landmarks`,
        passed: landmarks.mains === 1 && landmarks.labelledNav >= 1,
        detail: `main=${landmarks.mains}, labelled nav=${landmarks.labelledNav}`,
      });

      const brokenAnchors = await page.$$eval('a[href^="#"]', (links) =>
        links
          .map((link) => link.getAttribute("href") ?? "")
          .filter((href) => href === "#" || !document.getElementById(href.slice(1))),
      );
      checks.push({
        name: `${testCase.name}: anchors`,
        passed: brokenAnchors.length === 0,
        detail: brokenAnchors.length === 0 ? "all anchors resolve" : brokenAnchors.join(", "),
      });

      const interactiveCount = await page.evaluate((selector) => {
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
        await page.keyboard.press("Tab");
        const focusedIndex = await page.evaluate(
          () => (document.activeElement as HTMLElement | null)?.dataset?.a11yIndex ?? "",
        );
        if (focusedIndex) focused.add(focusedIndex);
      }
      checks.push({
        name: `${testCase.name}: keyboard reachability`,
        passed: focused.size === interactiveCount && interactiveCount > 0,
        detail: `${focused.size}/${interactiveCount} interactive elements reached by Tab`,
      });

      await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
      await page.keyboard.press("Tab");
      const focusStyle = await page.evaluate(() => {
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
        name: `${testCase.name}: visible keyboard focus`,
        passed: focusStyle.outlineStyle !== "none" && focusStyle.outlineWidth !== "0px",
        detail: `${focusStyle.tag} outline: ${focusStyle.outlineStyle} ${focusStyle.outlineWidth}`,
      });

      await page.setViewportSize({ width: 390, height: 844 });
      const mobile = await page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
      }));
      checks.push({
        name: `${testCase.name}: no mobile horizontal overflow`,
        passed: mobile.scrollWidth <= mobile.innerWidth + 1,
        detail: `scrollWidth=${mobile.scrollWidth}, viewport=${mobile.innerWidth}`,
      });

      checks.push({
        name: `${testCase.name}: no console errors`,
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
    console.error(`\n${failed.length}/${checks.length} real-page checks failed`);
    process.exitCode = 1;
    return;
  }
  console.log(`\n${checks.length}/${checks.length} real-page checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
