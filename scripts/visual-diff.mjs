#!/usr/bin/env node
/**
 * Optional visual regression check. Compares two directories of screenshots
 * (from Playwright, Chromatic, or any tool) by file bytes and reports
 * added/removed/changed images. Exit 1 on drift.
 *
 * Usage: node scripts/visual-diff.mjs <baseline-dir> <current-dir> [--out report.json]
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";

const [baselineDir, currentDir] = process.argv.slice(2).filter((arg) => !arg.startsWith("--"));
const outIndex = process.argv.indexOf("--out");
const out = outIndex >= 0 ? process.argv[outIndex + 1] : undefined;
if (!baselineDir || !currentDir || !existsSync(baselineDir) || !existsSync(currentDir)) {
  console.error("usage: visual-diff <baseline-dir> <current-dir> [--out report.json]");
  process.exit(2);
}

function images(root, dir = root) {
  const found = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) found.push(...images(root, path));
    else if (/\.(png|jpe?g|webp)$/i.test(entry)) found.push(relative(root, path).replace(/\\/g, "/"));
  }
  return found;
}

const hash = (path) => createHash("sha256").update(readFileSync(path)).digest("hex");
const baseline = new Map(images(baselineDir).map((file) => [file, hash(join(baselineDir, file))]));
const current = new Map(images(currentDir).map((file) => [file, hash(join(currentDir, file))]));

const added = [...current.keys()].filter((file) => !baseline.has(file));
const removed = [...baseline.keys()].filter((file) => !current.has(file));
const changed = [...current.keys()].filter(
  (file) => baseline.has(file) && baseline.get(file) !== current.get(file),
);

const report = {
  generated_at: new Date().toISOString(),
  baseline: baselineDir,
  current: currentDir,
  added,
  removed,
  changed,
  ok: added.length === 0 && removed.length === 0 && changed.length === 0,
};
if (out) writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exit(report.ok ? 0 : 1);
