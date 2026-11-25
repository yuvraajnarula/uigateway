#!/usr/bin/env tsx
/**
 * Fetch real bundle sizes from bundlephobia and update adapter manifests.
 * Run this periodically to keep bundle size estimates current.
 */

import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { fetchBundleSizes, type BundleSizeResult } from "@uigw/kb";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const projectRoot = join(__dirname, "..");

interface ManifestEntry {
  component_id: string;
  library: string;
  name: string;
  package_name: string;
  bundle_size_kb?: number;
  [key: string]: unknown;
}

interface Manifest {
  library: string;
  package_name: string;
  entries: ManifestEntry[];
  [key: string]: unknown;
}

async function main() {
  // Package names for each library
  const libraryPackages: Record<string, string> = {
    shadcn: "@radix-ui/themes",
    mui: "@mui/material",
    chakra: "@chakra-ui/react",
  };

  console.log("Fetching bundle sizes from bundlephobia...");

  const packages = Object.entries(libraryPackages).map(([library, pkg]) => ({
    library,
    package: pkg,
  }));

  const results = await fetchBundleSizes(
    packages.map((p) => ({ name: p.package })),
    { concurrency: 3 },
  );

  for (const { library, package: pkg } of packages) {
    const manifestPath = join(projectRoot, "packages", "adapters", "src", library, "manifest.ts");
    if (!exists(manifestPath)) {
      console.warn(`Manifest not found: ${manifestPath}`);
      continue;
    }

    const bundleInfo = results.get(pkg);
    if (!bundleInfo) {
      console.warn(`No bundle size data for ${pkg}`);
      continue;
    }

    const packageSizeKb = Math.round(bundleInfo.gzip / 1024);
    console.log(`${library} (${pkg}): ${packageSizeKb}KB gzipped`);

    // Read and update manifest
    const manifestContent = readFileSync(manifestPath, "utf8");
    
    // Simple regex to add/update bundle_size_kb for entries
    // This is a basic approach - in production you'd parse the TS properly
    const lines = manifestContent.split("\n");
    let updated = false;
    
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (line.includes("bundle_size_kb:")) {
        // Update existing
        lines[i] = line.replace(/bundle_size_kb:\s*\d+/, `bundle_size_kb: ${packageSizeKb}`);
        updated = true;
      }
    }

    if (updated) {
      writeFileSync(manifestPath, lines.join("\n"), "utf8");
      console.log(`  Updated ${manifestPath}`);
    }
  }

  console.log("Done!");
}

function exists(path: string): boolean {
  try {
    readFileSync(path);
    return true;
  } catch {
    return false;
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});