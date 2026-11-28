#!/usr/bin/env tsx
/**
 * Thin wrapper kept for `npm run mcp:config`. The real implementation lives in
 * packages/transports/src/mcp-config.ts and is exported by the CLI as
 * `ui-gateway mcp:config`, so installed consumers do not need tsx or source.
 */
import { existsSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { detectClient, mergeMcpConfig, readJsonIfPresent, renderMcpConfig, type McpClient } from "../packages/transports/src/mcp-config";

const args = process.argv.slice(2);
const valueOf = (name: string): string | undefined => {
  const inline = args.find((arg) => arg.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};

const project = resolve(valueOf("project") ?? process.cwd());
const requested = valueOf("client");
const client = (requested ?? detectClient(project)) as McpClient;
if (!existsSync(project)) {
  process.stderr.write(`project directory does not exist: ${project}\n`);
  process.exit(1);
}
const write = args.includes("--write");
const rendered = renderMcpConfig({ project, client });
const config = write
  ? mergeMcpConfig(readJsonIfPresent(join(project, rendered.target)), rendered.config)
  : rendered.config;
if (write) writeFileSync(join(project, rendered.target), `${JSON.stringify(config, null, 2)}\n`, "utf8");
process.stdout.write(`${JSON.stringify(config, null, 2)}\n`);
process.stderr.write(`${rendered.instructions}${write ? ` Written to ${rendered.target}.` : ""}\n`);
