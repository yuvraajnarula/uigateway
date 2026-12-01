/**
 * Captures the demo frames used by VIDEO-SCRIPT.md.
 *
 *   node demo/restaurant/shoot.mjs
 *
 * Uses the installed Chrome (same as `npm run eval:site`) so it works offline.
 * Frames land in demo/restaurant/screenshots/.
 */
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright-core";

const CHROME =
  process.env.CHROME_PATH ??
  (process.platform === "win32"
    ? "C:/Program Files/Google/Chrome/Application/chrome.exe"
    : process.platform === "darwin"
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
      : "/usr/bin/google-chrome");

const root = process.cwd();
const site = pathToFileURL(join(root, "demo", "restaurant", "site", "index.html")).href;
const out = join(root, "demo", "restaurant", "screenshots");
mkdirSync(out, { recursive: true });

const browser = await chromium.launch({ executablePath: CHROME, headless: true });
try {
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  await desktop.goto(site, { waitUntil: "networkidle" });
  await desktop.screenshot({ path: join(out, "01-hero.png") });
  await desktop.screenshot({ path: join(out, "02-full-page.png"), fullPage: true });

  await desktop.locator("#menu").scrollIntoViewIfNeeded();
  await desktop.waitForTimeout(300);
  await desktop.screenshot({ path: join(out, "03-menu.png") });

  await desktop.locator("#reserve").scrollIntoViewIfNeeded();
  await desktop.waitForTimeout(300);
  await desktop.screenshot({ path: join(out, "04-reserve.png") });

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });
  await mobile.goto(site, { waitUntil: "networkidle" });
  await mobile.screenshot({ path: join(out, "05-mobile.png") });
  await mobile.screenshot({ path: join(out, "06-mobile-full.png"), fullPage: true });

  console.log(`wrote 6 frames to ${out}`);
} finally {
  await browser.close();
}
