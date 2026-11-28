#!/usr/bin/env node
/**
 * Bundle the skill, references, examples and a ready MCP config into one
 * directory that can be dropped into a plugin marketplace or copied to a
 * client's skill location. Run with `npm run plugin:bundle`.
 */
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const out = join(process.cwd(), ".tmp", "ui-gateway-plugin");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const entry of ["SKILL.md", "references", "examples"]) {
  const source = join(process.cwd(), entry);
  if (!existsSync(source)) {
    console.error(`missing ${entry}`);
    process.exit(1);
  }
  cpSync(source, join(out, entry), { recursive: true });
}

writeFileSync(
  join(out, ".mcp.json"),
  `${JSON.stringify(
    {
      mcpServers: {
        "ui-gateway": { command: "npx", args: ["-y", "ui-gateway", "mcp", "--project", "."] },
      },
    },
    null,
    2,
  )}\n`,
);

writeFileSync(
  join(out, "README.md"),
  [
    "# UI Gateway plugin",
    "",
    "This directory is a self-contained skill bundle.",
    "",
    "1. Copy `SKILL.md`, `references/` and `examples/` to your client's skill location.",
    "2. Merge `.mcp.json` into the client's MCP config.",
    "3. Or run `npx ui-gateway init --project <app>` to do both.",
    "",
  ].join("\n"),
);

console.log(`plugin bundle written to ${out}`);
