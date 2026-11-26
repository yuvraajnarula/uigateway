import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomUUID } from "node:crypto";

export interface CompileFile {
  name: string;
  code: string;
}

export interface CompilationResult {
  /** true/false when the compiler ran, null when it could not run. */
  compiled: boolean | null;
  detail: string;
  diagnostics: string[];
}

export interface CompileOptions {
  enabled?: boolean;
  timeoutMs?: number;
  /** Directory for the throwaway project. Inside the repo by default. */
  workDir?: string;
}

// Recognized non-source asset extensions that must never be written as .tsx.
// Maintained as callers start passing new asset classes; content is untrusted data,
// so we match by extension, not by sniffing content.
const NON_SOURCE_EXTENSIONS = /\.css$|\.json$|\.svg$|\.png$|\.jpg$|\.jpeg$|\.gif$|\.ico$|\.webp$|\.avif$|\.woff$|\.woff2$|\.ttf$|\.eot$|\.otf$|\.mp3$|\.mp4$|\.webm$|\.ogg$|\.pdf$|\.xml$|\.yaml$|\.yml$|\.toml$|\.geojson$|\.md$|\.txt$|\.html$|\.htm$/im;

/**
 * Type-check generated scaffolds in a throwaway project. Library types are
 * stubbed because the KB is the pinned surface; this catches syntax errors and
 * locally inconsistent code, and prop correctness comes from the AST check.
 */
export function compileScaffolds(files: CompileFile[], options: CompileOptions = {}): CompilationResult {
  if (options.enabled === false) {
    return { compiled: null, detail: "tsc sandbox disabled by configuration", diagnostics: [] };
  }
  if (files.length === 0) {
    return { compiled: null, detail: "nothing to compile", diagnostics: [] };
  }

  const tscPath = resolveTsc();
  if (!tscPath) {
    return { compiled: null, detail: "typescript is not installed; compile check skipped", diagnostics: [] };
  }

  const dir = options.workDir ?? resolve(process.cwd(), ".tmp", `tsc-${randomUUID()}`);
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify(
        {
          compilerOptions: {
            target: "ES2022",
            module: "ESNext",
            moduleResolution: "bundler",
            jsx: "preserve",
            strict: true,
            noEmit: true,
            skipLibCheck: true,
            types: [],
          },
          include: ["*.tsx", "*.d.ts"],
        },
        null,
        2,
      ),
    );

    const modules = new Map<string, Set<string>>();
    const usedNames = new Set<string>();
    for (const file of files) {
      const lower = file.name.toLowerCase();
      let candidate = file.name;
      let i = 0;
      while (usedNames.has(lower)) {
        candidate = `${file.name}-${i}`;
        i += 1;
      }
      usedNames.add(lower);

      // A CompileFile.name is a bare stem (for example "Page" from "Page.tsx")
      // or a source-suffixed name supplied by the caller (for example "my.page.tsx").
      // Recognized source extensions are preserved; recognized non-source assets
      // (CSS, JSON, images, …) are skipped; everything else defaults to .tsx so a
      // stem that happens to contain a dot in the middle (for example "my.page")
      // is still compiled as my.page.tsx rather than silently dropped.
      const sourceMatch = /\.(tsx?|jsx?)$/i.exec(file.name);
      let ext: string;
      if (sourceMatch) {
        ext = sourceMatch[0]!;
      } else if (NON_SOURCE_EXTENSIONS.test(file.name)) {
        continue; // skip known non-source assets — do not write them as .tsx
      } else {
        ext = ".tsx"; // bare stem, or stem with an unrecognized dot (for example "my.page")
      }

      const imports = /^\s*import\s+(?:type\s+)?\{([^}]*)\}\s+from\s+["']([^"']+)["']/gm;
      let match: RegExpExecArray | null;
      while ((match = imports.exec(file.code)) !== null) {
        const names = match[1]!
          .split(",")
          .map((part) => part.trim().split(/\s+as\s+/)[0]!.trim())
          .filter(Boolean);
        const set = modules.get(match[2]!) ?? new Set<string>();
        for (const name of names) set.add(name);
        modules.set(match[2]!, set);
      }
      writeFileSync(join(dir, `${candidate}${ext}`), file.code);
    }

    const declarations = [
      "declare namespace JSX {",
      "  interface Element {}",
      "  interface ElementClass {}",
      "  interface ElementAttributesProperty {}",
      "  interface ElementChildrenAttribute { children: {} }",
      "  interface IntrinsicElements { [name: string]: any }",
      "}",
      ... [...modules.entries()].map(
        ([module, names]) =>
          `declare module "${module}" {\n${[...names].map((name) => `  export const ${name}: any;`).join("\n")}\n}`,
      ),
    ];
    writeFileSync(join(dir, "globals.d.ts"), `${declarations.join("\n")}\n`);

    try {
      execFileSync(process.execPath, [tscPath, "--noEmit", "--pretty", "false"], {
        cwd: dir,
        encoding: "utf8",
        timeout: options.timeoutMs ?? 20000,
        stdio: ["ignore", "pipe", "pipe"],
      });
      return { compiled: true, detail: "tsc found no errors in the generated scaffolds", diagnostics: [] };
    } catch (error) {
      const output =
        (error as { stdout?: string; stderr?: string }).stdout ??
        (error as { stderr?: string }).stderr ??
        (error instanceof Error ? error.message : String(error));
      const diagnostics = String(output)
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 20);
      return { compiled: false, detail: "tsc reported errors in generated scaffolds", diagnostics };
    }
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best effort; a leftover .tmp sandbox is ignored by git.
    }
  }
}

function resolveTsc(): string | undefined {
  try {
    const require = createRequire(import.meta.url);
    return require.resolve("typescript/bin/tsc");
  } catch {
    return undefined;
  }
}
