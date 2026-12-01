#!/usr/bin/env node
/**
 * Validate server.json with the official MCP Registry publisher.
 *
 *   npm run check:mcp-registry
 *
 * This is the same validator `mcp-publisher publish` runs: JSON syntax, schema
 * compliance and registry semantic rules. `mcp-publisher validate` sends the
 * file to the registry's validation endpoint, so this check needs network
 * access; that is why it is not part of `npm test`.
 *
 * The offline half of the contract (name/mcpName/version agreement, description
 * length, stdio entry point) is `packages/transports/src/registry-metadata.test.ts`.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const RELEASE = "https://github.com/modelcontextprotocol/registry/releases/latest/download";
const OS = { win32: "windows", darwin: "darwin", linux: "linux" }[process.platform];
const ARCH = { x64: "amd64", arm64: "arm64" }[process.arch];

if (!OS || !ARCH) {
  console.error(`unsupported platform: ${process.platform}/${process.arch}`);
  process.exit(2);
}

const manifest = process.argv[2] ?? "server.json";
if (!existsSync(manifest)) {
  console.error(`missing ${manifest}; the repository root has the registry record`);
  process.exit(2);
}

const dir = join(process.cwd(), ".tmp", "mcp-publisher");
const binary = join(dir, OS === "windows" ? "mcp-publisher.exe" : "mcp-publisher");

if (!existsSync(binary)) {
  const asset = `mcp-publisher_${OS}_${ARCH}.tar.gz`;
  const url = `${RELEASE}/${asset}`;
  console.log(`downloading ${asset}`);
  // The release CDN occasionally answers with a short-lived error such as
  // "618 jwt:expired" from a runner. It is transient, so retry before failing
  // a release on a download.
  let body;
  let failure = "";
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const response = await fetch(url, { redirect: "follow" });
      if (response.ok) {
        body = Buffer.from(await response.arrayBuffer());
        break;
      }
      failure = `${response.status} ${response.statusText}`.trim();
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error);
    }
    if (attempt < 3) {
      console.log(`download attempt ${attempt} failed (${failure}); retrying`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000));
    }
  }
  if (!body) {
    console.error(`could not download the publisher after 3 attempts: ${failure}`);
    process.exit(2);
  }
  mkdirSync(dir, { recursive: true });
  const tarball = join(dir, asset);
  writeFileSync(tarball, body);
  // Run tar from inside the directory and pass a relative name: Windows tar
  // reads "D:\..." as a remote host:path archive and fails.
  execFileSync("tar", ["-xzf", asset], { cwd: dir, stdio: "inherit" });
}

const { name, version } = JSON.parse(readFileSync(manifest, "utf8"));

try {
  execFileSync(binary, ["validate", manifest], { cwd: process.cwd(), stdio: "inherit" });
} catch (error) {
  console.error(`\n${manifest} failed registry validation (${name}@${version}).`);
  process.exit(error.status ?? 1);
}

console.log(`\n${manifest} validated: ${name}@${version}`);
