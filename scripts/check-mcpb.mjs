#!/usr/bin/env node
/**
 * Build the plugin bundle, zip it into a real `.mcpb`, and validate the result.
 *
 *   node scripts/check-mcpb.mjs
 *
 * Writes `.tmp/ui-gateway.mcpb`. Three checks, because each fails differently:
 *
 * 1. `manifest.json` is validated against the official MCPB 0.3 JSON Schema
 *    (cached under `.tmp/mcpb/`, override with `MCPB_SCHEMA_URL`). The schema is
 *    the contract Smithery and other hosts read, so a typo in a key or a wrong
 *    `server.type` fails here rather than at publish time.
 * 2. The archive is re-read with an independent unzip pass: `manifest.json` must
 *    be at the archive root (a common mistake is zipping the parent folder),
 *    every path must be relative and free of `..`, and `server.entry_point` must
 *    exist inside the archive.
 * 3. Names and versions must match `package.json`, so a stale bundle cannot be
 *    published under the new version.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import Ajv from "ajv";
import addFormats from "ajv-formats";
import { unzipSync, zipSync } from "fflate";

const root = process.cwd();
const bundleDir = join(root, ".tmp", "ui-gateway-plugin");
const schemaCache = join(root, ".tmp", "mcpb", "mcpb-manifest-v0.3.schema.json");
const artifact = join(root, ".tmp", "ui-gateway.mcpb");
const SCHEMA_URL =
  process.env.MCPB_SCHEMA_URL ??
  "https://raw.githubusercontent.com/modelcontextprotocol/mcpb/main/schemas/mcpb-manifest-v0.3.schema.json";

function fail(title, details) {
  console.error(`✗ ${title}`);
  for (const detail of details) console.error(`  - ${detail}`);
  process.exit(1);
}

/** Every file under `dir`, keyed by its posix path relative to `dir`. */
function readTree(dir) {
  const files = {};
  const walk = (current) => {
    for (const name of readdirSync(current).sort()) {
      const full = join(current, name);
      if (statSync(full).isDirectory()) {
        walk(full);
      } else {
        files[relative(dir, full).split(sep).join("/")] = new Uint8Array(readFileSync(full));
      }
    }
  };
  walk(dir);
  return files;
}

async function loadSchema() {
  if (!existsSync(schemaCache)) {
    let response;
    try {
      response = await fetch(SCHEMA_URL);
    } catch (error) {
      fail("could not download the MCPB schema", [
        `${SCHEMA_URL}: ${error instanceof Error ? error.message : String(error)}`,
        `Place the schema at ${schemaCache} or set MCPB_SCHEMA_URL to run offline.`,
      ]);
    }
    if (!response.ok) {
      fail("could not download the MCPB schema", [`${SCHEMA_URL} returned HTTP ${response.status}`]);
    }
    mkdirSync(join(root, ".tmp", "mcpb"), { recursive: true });
    writeFileSync(schemaCache, await response.text(), "utf8");
  }
  return JSON.parse(readFileSync(schemaCache, "utf8"));
}

execFileSync(process.execPath, ["scripts/package-plugin.mjs"], { stdio: "inherit" });

const manifestPath = join(bundleDir, "manifest.json");
if (!existsSync(manifestPath)) fail("the bundle has no manifest.json", [bundleDir]);
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
const packageJson = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));

const schema = await loadSchema();
const ajv = new Ajv({ allErrors: true, strict: false });
addFormats(ajv);
const validate = ajv.compile(schema);
if (!validate(manifest)) {
  fail(
    `manifest.json does not validate against MCPB ${manifest.manifest_version ?? "0.3"}`,
    (validate.errors ?? []).map((error) => `${error.instancePath || "/"} ${error.message}`),
  );
}

const files = readTree(bundleDir);
if (!files["manifest.json"]) fail("manifest.json is not at the bundle root", Object.keys(files));
// Fixed timestamp keeps the archive byte-identical between runs.
writeFileSync(artifact, zipSync(files, { level: 9, mtime: 315532800000 }));

const archive = unzipSync(new Uint8Array(readFileSync(artifact)));
const names = Object.keys(archive).sort();
const problems = [];
if (!names.includes("manifest.json")) problems.push(`manifest.json missing from the archive root (${names.join(", ")})`);
for (const name of names) {
  if (name.startsWith("/") || name.includes("..") || name.includes("\\")) {
    problems.push(`unsafe archive path: ${name}`);
  }
}
const entryPoint = manifest.server?.entry_point;
if (!entryPoint) {
  problems.push("server.entry_point is missing");
} else if (!names.includes(entryPoint)) {
  problems.push(`server.entry_point ${entryPoint} is not in the archive`);
}
if (manifest.name !== packageJson.name) {
  problems.push(`manifest name ${manifest.name} does not match package.json ${packageJson.name}`);
}
if (manifest.version !== packageJson.version) {
  problems.push(`manifest version ${manifest.version} does not match package.json ${packageJson.version}`);
}
const packedManifest = names.includes("manifest.json")
  ? JSON.parse(new TextDecoder().decode(archive["manifest.json"]))
  : undefined;
if (packedManifest && JSON.stringify(packedManifest) !== JSON.stringify(manifest)) {
  problems.push("the manifest inside the archive differs from the bundle's manifest.json");
}
if (problems.length > 0) fail("the .mcpb archive is not publishable", problems);

const kilobytes = (statSync(artifact).size / 1024).toFixed(0);
console.log(
  `✅ ${relative(root, artifact)}: ${names.length} files, ${kilobytes} KB, ${manifest.name}@${manifest.version} ` +
    `validates against MCPB ${manifest.manifest_version ?? "0.3"} (entry ${entryPoint})`,
);
