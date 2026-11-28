#!/usr/bin/env tsx
/**
 * Regenerate the tool table in README.md from TOOLS, so the README cannot
 * drift from the actual MCP/HTTP surface. Run with `npm run docs:tools`.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { TOOLS } from "../packages/transports/src/tools";

const START = "<!-- TOOLS:START -->";
const END = "<!-- TOOLS:END -->";

export function renderToolTable(): string {
  const rows = TOOLS.map(
    (tool) => `| \`${tool.name}\` | ${tool.description.split(/(?<=\.)\s/)[0]!.replace(/\|/g, "\\|")} |`,
  );
  return [`| Tool | Purpose |`, `| --- | --- |`, ...rows].join("\n");
}

const readmePath = join(process.cwd(), "README.md");
const readme = readFileSync(readmePath, "utf8");
if (!readme.includes(START) || !readme.includes(END)) {
  process.stderr.write(`README.md is missing ${START} / ${END} markers\n`);
  process.exit(1);
}
const next = readme.replace(
  new RegExp(`${START}[\\s\\S]*?${END}`),
  `${START}\n${renderToolTable()}\n${END}`,
);
writeFileSync(readmePath, next, "utf8");
process.stdout.write(`wrote ${TOOLS.length} tools to README.md\n`);
