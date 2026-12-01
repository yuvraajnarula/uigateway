#!/usr/bin/env node
/**
 * Upload the MCPB bundle to Smithery's release API.
 *
 *   SMITHERY_API_KEY=... npm run publish:mcpb
 *
 * Re-runs `check:mcpb` first so a stale or schema-invalid archive is never
 * uploaded, and refuses two inputs up front, because both otherwise surface as
 * a 401 that looks like a bad key:
 *
 * - No key, so the CLI does not drop into its interactive prompt.
 * - An Arcade project key (`arc_...`). Smithery has been part of Arcade since
 *   2026-08-05, but the two keep separate credentials: Arcade keys
 *   authenticate api.arcade.dev. Smithery retired its own API keys, CLI and
 *   SDKs on 2026-10-31 and now publishes its directory from the browser.
 *
 * The API reference still documents PUT /servers/{qualifiedName}/releases with a
 * multipart `bundle`, so a Smithery workspace key can still try this path.
 * `SMITHERY_SERVER` overrides the qualified name (default
 * `yuvraajnarula/ui-gateway`).
 */
import { execFileSync } from "node:child_process";

const key = process.env.SMITHERY_API_KEY;
if (!key) {
  console.error("SMITHERY_API_KEY is not set.");
  console.error("Smithery publishes its directory from the browser: sign in at https://smithery.ai/new");
  console.error("and upload .tmp/ui-gateway.mcpb (`npm run check:mcpb` writes a fresh one).");
  console.error("If you have a Smithery workspace key, run:");
  console.error("  SMITHERY_API_KEY=<key> npm run publish:mcpb");
  process.exit(1);
}

if (key.startsWith("arc_")) {
  console.error("SMITHERY_API_KEY holds an Arcade project key (arc_...).");
  console.error("Arcade keys authenticate api.arcade.dev; Smithery keeps its own credentials,");
  console.error("and stopped issuing/accepting them on 2026-10-31. The acquisition did not merge them.");
  console.error("");
  console.error("Publish the bundle from the browser instead:");
  console.error("  1. npm run check:mcpb     # writes .tmp/ui-gateway.mcpb");
  console.error("  2. open https://smithery.ai/new and sign in (email, Google or GitHub)");
  console.error("  3. pick the local / MCPB option and upload .tmp/ui-gateway.mcpb");
  process.exit(1);
}

const server = process.env.SMITHERY_SERVER ?? "yuvraajnarula/ui-gateway";
execFileSync(process.execPath, ["scripts/check-mcpb.mjs"], { stdio: "inherit" });

console.log(`publishing .tmp/ui-gateway.mcpb as ${server}`);
try {
  execFileSync(
    "npx",
    ["-y", "@smithery/cli@4.11.1", "mcp", "publish", ".tmp/ui-gateway.mcpb", "-n", server],
    { stdio: "inherit", shell: process.platform === "win32", env: process.env },
  );
} catch (error) {
  // The CLI has already explained the failure on stderr; do not bury it in a
  // Node stack trace from execFileSync.
  console.error(`smithery publish failed (exit ${error.status ?? 1}).`);
  console.error("A 401 means Smithery rejected the credential: its API keys were retired on");
  console.error("2026-10-31, so publish from https://smithery.ai/new unless you hold a working key.");
  process.exit(typeof error.status === "number" ? error.status : 1);
}

console.log(`published. Check https://smithery.ai/server/${server} before reporting it live.`);
