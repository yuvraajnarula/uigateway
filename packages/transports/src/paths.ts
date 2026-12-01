import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Directory this module was loaded from.
 *
 * Smithery's capability scan bundles the entry to CommonJS, where a bundler
 * blanks `import.meta` to `{}`; `fileURLToPath(import.meta.url)` then throws on
 * `undefined` at import time and the whole server fails to load. `__dirname` is
 * the bundle's own directory in that case. Both anchors resolve to the package
 * root by walking up, so prefer whichever one exists.
 */
function moduleDirectory(): string | undefined {
  if (typeof __dirname === "string") return __dirname;
  const url: unknown = import.meta.url;
  return typeof url === "string" ? dirname(fileURLToPath(url)) : undefined;
}

/**
 * Locate the ui-gateway package root. Works from source
 * (packages/transports/src), from compiled output (dist/packages/transports/src),
 * from an installed package and from a CommonJS bundle. Falls back to the
 * working directory so a broken install degrades to a readable "resource not
 * available" message instead of throwing at import time.
 */
export function packageRoot(): string {
  let current = moduleDirectory() ?? process.cwd();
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
