#!/usr/bin/env node
/**
 * Import the built Smithery entry on the oldest supported Node.
 *
 * `packages/transports/src/smithery.ts` reads `package.json` through an import
 * attribute (`with { type: "json" }`), and tsc preserves it in dist. Node 20
 * accepts that syntax only from 20.10 and rejects older variants such as
 * `assert { type: "json" }`, while tsx and vitest rewrite it either way — so
 * typecheck and `npm test` cannot see a regression here. Importing the compiled
 * file is the only check that uses the real Node loader.
 *
 * Run `npm run build` first. Also fails on a missing default export or a
 * `createSandboxServer` that cannot construct a server, which is what Smithery's
 * capability scan calls.
 */
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const entry = resolve(process.cwd(), "dist", "packages", "transports", "src", "smithery.js");
if (!existsSync(entry)) {
  console.error(`${entry} is missing. Run \`npm run build\` first.`);
  process.exit(1);
}

const failures = [];
const check = (condition, message) => {
  if (!condition) failures.push(message);
};

let module;
try {
  module = await import(pathToFileURL(entry).href);
} catch (error) {
  console.error(`✗ importing ${entry} failed on ${process.version}`);
  console.error(error instanceof Error ? error.message : String(error));
  process.exit(1);
}

check(typeof module.default === "function", "default export is not a createServer function");
check(module.configSchema?.parse?.({})?.project === ".", "configSchema does not default `project` to \".\"");
check(typeof module.createSandboxServer === "function", "createSandboxServer is not exported");

let server;
if (typeof module.createSandboxServer === "function") {
  try {
    server = await module.createSandboxServer();
    check(typeof server?.connect === "function", "createSandboxServer did not return an MCP server");
  } catch (error) {
    failures.push(`createSandboxServer threw: ${error instanceof Error ? error.message : String(error)}`);
  }
}

if (failures.length > 0) {
  console.error(`✗ built entry failed checks on ${process.version}`);
  for (const failure of failures) console.error(`  - ${failure}`);
  process.exit(1);
}

if (typeof server?.close === "function") await server.close();
console.log(`✅ built createServer entry loads on ${process.version}`);
