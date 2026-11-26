import { createServer } from "node:http";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright-core";

interface Check {
  name: string;
  passed: boolean;
  detail: string;
}

const FIXTURE = join(process.cwd(), "evals", "fixtures", "site", "dashboard.html");
const CHROME =
  process.env.CHROME_PATH ?? "C:/Program Files/Google/Chrome/Application/chrome.exe";

async function main(): Promise<void> {
  const html = readFileSync(FIXTURE, "utf8");
  const server = createServer((request, response) => {
    if (request.url === "/" || request.url === "/dashboard") {
      response.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      response.end(html);
      return;
    }
    if (request.url === "/favicon.ico") {
      response.writeHead(204);
      response.end();
      return;
    }
    response.writeHead(404);
    response.end("not found");
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server did not bind a port");
  const url = `http://127.0.0.1:${address.port}/`;

  const checks: Check[] = [];
  const consoleErrors: string[] = [];
  const browser = await chromium.launch({ executablePath: CHROME, headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    page.on("pageerror", (error) => consoleErrors.push(error.message));

    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForSelector('[data-testid="orders-table"]');

    const anchors = await page.$$eval('a[href^="#"]', (links) =>
      links.map((link) => {
        const href = link.getAttribute("href") ?? "";
        return { href, exists: href.length > 1 && Boolean(document.getElementById(href.slice(1))) };
      }),
    );
    const dead = anchors.filter((anchor) => !anchor.exists).map((anchor) => anchor.href);
    checks.push({
      name: "no dead or broken anchors",
      passed: dead.length === 0,
      detail: dead.length === 0 ? `${anchors.length} anchors resolved` : `broken: ${dead.join(", ")}`,
    });

    const duplicateIds = await page.evaluate(() => {
      const seen = new Set<string>();
      const duplicates = new Set<string>();
      for (const element of document.querySelectorAll("[id]")) {
        if (seen.has(element.id)) duplicates.add(element.id);
        seen.add(element.id);
      }
      return [...duplicates];
    });
    checks.push({
      name: "unique ids",
      passed: duplicateIds.length === 0,
      detail: duplicateIds.length === 0 ? "no duplicate ids" : `duplicates: ${duplicateIds.join(", ")}`,
    });

    await page.fill('[data-testid="search"]', "zzz-no-match");
    const emptyVisible = await page.isVisible('[data-testid="empty-state"]');
    const tableHidden = await page.isHidden('[data-testid="orders-table"]');
    checks.push({
      name: "search empty state",
      passed: emptyVisible && tableHidden,
      detail: emptyVisible && tableHidden ? "empty state shown and table hidden" : "empty state/table state mismatch",
    });

    await page.click('[data-testid="empty-clear"]');
    const tableVisible = await page.isVisible('[data-testid="orders-table"]');
    const emptyHidden = await page.isHidden('[data-testid="empty-state"]');
    checks.push({
      name: "clear filters restores rows",
      passed: tableVisible && emptyHidden,
      detail: tableVisible && emptyHidden ? "rows restored" : "rows did not return",
    });

    await page.locator('[data-testid="row-open"]').first().click();
    const detailVisible = await page.isVisible('[data-testid="detail-panel"]');
    const detailOrder = await page.textContent('[data-testid="detail-order"]');
    checks.push({
      name: "row detail opens",
      passed: detailVisible && detailOrder === "1042",
      detail: detailVisible ? `detail shows order ${detailOrder}` : "detail panel stayed hidden",
    });

    await page.keyboard.press("Escape");
    const detailClosed = await page.isHidden('[data-testid="detail-panel"]');
    checks.push({
      name: "row detail closes with Escape",
      passed: detailClosed,
      detail: detailClosed ? "closed" : "detail stayed open",
    });

    await page.setViewportSize({ width: 390, height: 844 });
    const menuVisible = await page.isVisible('[data-testid="menu-button"]');
    await page.click('[data-testid="menu-button"]');
    const mobileMenuVisible = await page.isVisible('[data-testid="mobile-menu"]');
    const expanded = await page.getAttribute('[data-testid="menu-button"]', "aria-expanded");
    checks.push({
      name: "mobile navigation opens",
      passed: menuVisible && mobileMenuVisible && expanded === "true",
      detail:
        menuVisible && mobileMenuVisible && expanded === "true"
          ? "menu button and drawer visible with aria-expanded"
          : "menu button/drawer state mismatch",
    });

    await page.click('[data-testid="mobile-menu"] a[href="#orders"]');
    const mobileMenuClosed = await page.isHidden('[data-testid="mobile-menu"]');
    const hash = new URL(page.url()).hash;
    checks.push({
      name: "mobile navigation closes and targets a section",
      passed: mobileMenuClosed && hash === "#orders",
      detail: mobileMenuClosed ? `closed, hash ${hash}` : "menu stayed open",
    });

    checks.push({
      name: "no console errors",
      passed: consoleErrors.length === 0,
      detail: consoleErrors.length === 0 ? "none" : consoleErrors.join(" | "),
    });
  } finally {
    await browser.close();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  for (const check of checks) {
    console.log(`${check.passed ? "PASS" : "FAIL"}  ${check.name} — ${check.detail}`);
  }
  const failed = checks.filter((check) => !check.passed);
  if (failed.length > 0) {
    console.error(`\n${failed.length}/${checks.length} site checks failed`);
    process.exitCode = 1;
    return;
  }
  console.log(`\n${checks.length}/${checks.length} site checks passed`);
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
