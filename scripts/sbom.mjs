#!/usr/bin/env node
/**
 * Generate a CycloneDX-style SBOM from package-lock.json. No network access.
 * Usage: node scripts/sbom.mjs [--out path]
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const args = process.argv.slice(2);
const outIndex = args.indexOf("--out");
const out = outIndex >= 0 ? args[outIndex + 1] : join(".tmp", "sbom.cdx.json");
const lock = JSON.parse(readFileSync(join(process.cwd(), "package-lock.json"), "utf8"));
const root = JSON.parse(readFileSync(join(process.cwd(), "package.json"), "utf8"));

const components = Object.entries(lock.packages ?? {})
  .filter(([path]) => path.startsWith("node_modules/"))
  .map(([path, pkg]) => {
    const name = path.replace(/^node_modules\//, "").replace(/\/node_modules\//g, "/");
    return {
      type: "library",
      name,
      version: pkg.version ?? "unknown",
      purl: `pkg:npm/${name.replace("@", "%40")}@${pkg.version ?? "unknown"}`,
      ...(pkg.license ? { licenses: [{ license: { id: String(pkg.license) } }] } : {}),
      ...(pkg.dev ? { scope: "optional" } : {}),
    };
  });

writeFileSync(
  out,
  JSON.stringify(
    {
      bomFormat: "CycloneDX",
      specVersion: "1.5",
      version: 1,
      metadata: {
        timestamp: new Date().toISOString(),
        component: { type: "application", name: root.name, version: root.version },
      },
      components,
    },
    null,
    2,
  ),
);
console.error(`wrote ${components.length} components to ${out}`);
