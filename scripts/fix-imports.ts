import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, dirname } from "node:path";

const DIST = "dist/packages";

const PACKAGE_MAP: Record<string, string> = {
  "@uigw/protocol": "protocol/src/index",
  "@uigw/design-md": "design-md/src/index",
  "@uigw/profile": "profile/src/index",
  "@uigw/kb": "kb/src/index",
  "@uigw/adapters": "adapters/src/index",
  "@uigw/matcher": "matcher/src/index",
  "@uigw/verifier": "verifier/src/index",
  "@uigw/gateway": "gateway/src/index",
  "@uigw/orchestrator": "orchestrator/src/index",
};

function rewriteFile(file: string): void {
  let content = readFileSync(file, "utf8");
  let changed = false;
  const fileDir = dirname(file);

  for (const [alias, relPath] of Object.entries(PACKAGE_MAP)) {
    const target = join(DIST, relPath + ".js");
    const rel = relative(fileDir, target);
    // Normalize to POSIX and ensure it starts with ./
    const relPosix = rel.split(join("/")).join("/");
    const importPath = relPosix.startsWith(".") ? relPosix : "./" + relPosix;

    const patterns = [
      `from "${alias}"`,
      `from '${alias}'`,
      `import("${alias}")`,
      `import('${alias}')`,
    ];
    for (const pattern of patterns) {
      if (content.includes(pattern)) {
        content = content.split(pattern).join(pattern.startsWith("import(")
          ? `import("${importPath}")`
          : `from "${importPath}"`);
        changed = true;
      }
    }
  }

  // Node ESM requires a file extension. TypeScript emitted extensionless
  // relative specifiers because the source uses the bundler resolution; add
  // .js for compiled local modules, leaving assets and already-correct paths.
  content = content.replace(/(from\s+["']|import\(\s*["'])(\.[^"']*)(["'])/g, (whole, prefix, specifier, suffix) => {
    if (/\.(js|mjs|cjs|json|css|node)$/.test(specifier)) return whole;
    // A directory import compiles to <dir>/index.js, not <dir>.js.
    const direct = join(fileDir, `${specifier}.js`);
    if (existsSync(direct)) {
      changed = true;
      return `${prefix}${specifier}.js${suffix}`;
    }
    const index = join(fileDir, specifier, "index.js");
    if (existsSync(index)) {
      changed = true;
      return `${prefix}${specifier.replace(/\/$/, "")}/index.js${suffix}`;
    }
    return whole;
  });

  if (changed) {
    writeFileSync(file, content);
  }
}

function walk(dir: string): void {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      walk(full);
    } else if (entry.isFile() && entry.name.endsWith(".js")) {
      rewriteFile(full);
    }
  }
}

walk(DIST);

// Fix shebang in CLI entry point (compiled JS runs with node, not tsx)
const cliFile = join(DIST, "transports/src/cli.js");
const cliContent = readFileSync(cliFile, "utf8");
if (cliContent.startsWith("#!/usr/bin/env tsx")) {
  writeFileSync(cliFile, "#!/usr/bin/env node\n" + cliContent.slice("#!/usr/bin/env tsx\n".length));
}
// Make the bin executable in the packed tarball (Windows ignores this bit).
try {
  chmodSync(cliFile, 0o755);
} catch {
  // non-POSIX filesystem
}

console.log("Rewrote @uigw/* imports to relative paths in dist/");
