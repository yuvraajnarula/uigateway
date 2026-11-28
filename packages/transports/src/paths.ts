import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Locate the ui-gateway package root. Works from source
 * (packages/transports/src), from compiled output (dist/packages/transports/src)
 * and from an installed package. Falls back to the working directory so a
 * broken install degrades to a readable "resource not available" message
 * instead of throwing at import time.
 */
export function packageRoot(): string {
  let current = dirname(fileURLToPath(import.meta.url));
  for (let depth = 0; depth < 8; depth += 1) {
    const manifest = join(current, "package.json");
    if (existsSync(manifest)) {
      try {
        const parsed = JSON.parse(readFileSync(manifest, "utf8")) as { name?: unknown };
        if (parsed.name === "ui-gateway") return current;
      } catch {
        // Keep walking; a malformed parent manifest is not our root.
      }
    }
    const parent = resolve(current, "..");
    if (parent === current) break;
    current = parent;
  }
  return process.cwd();
}
