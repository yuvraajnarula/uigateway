import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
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
  /**
   * Directory for the throwaway project. The OS temp directory by default, so
   * module resolution cannot walk up into the host project's node_modules.
   */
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

  const dir = options.workDir ?? join(tmpdir(), `uigw-tsc-${randomUUID()}`);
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

    const modules = new Set<string>();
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

      // Every bare specifier the scaffold references is stubbed, whatever the
      // import form (named, default, namespace or side-effect). Otherwise the
      // resolution would fall through to whatever the host project has
      // installed, which is exactly the coupling the sandbox must not have.
      const imports = /(?:\bfrom\s*|\bimport\s*)["']([^"']+)["']/g;
      let match: RegExpExecArray | null;
      while ((match = imports.exec(file.code)) !== null) {
        const specifier = match[1]!;
        if (!isBareSpecifier(specifier)) continue;
        modules.add(specifier);
      }
      writeFileSync(join(dir, `${candidate}${ext}`), file.code);
    }

    const declarations = [
      "// Library types are stubbed: the KB is the pinned component surface, so the",
      "// sandbox never reads the host project's node_modules for them.",
      "declare namespace JSX {",
      "  interface Element {}",
      "  interface ElementClass {}",
      "  interface ElementAttributesProperty {}",
      "  interface ElementChildrenAttribute { children: {} }",
      "  interface IntrinsicElements { [name: string]: any }",
      "}",
      ... [...modules].sort().map((module) => `declare module "${module}";`),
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
      // A killed run leaves stdout as an empty string, so prefer whichever of
      // stdout/stderr actually carries text, then the Node error message. An
      // empty stdout must never mask a timeout or a crash report.
      const failure = error as {
        stdout?: unknown;
        stderr?: unknown;
        code?: unknown;
        signal?: unknown;
        message?: unknown;
      };
      const stdout = typeof failure.stdout === "string" ? failure.stdout.trim() : "";
      const stderr = typeof failure.stderr === "string" ? failure.stderr.trim() : "";
      const message = typeof failure.message === "string" ? failure.message : String(error);
      const output = stdout || stderr || message;
      const diagnostics = output
        .split("\n")
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 20);
      const timedOut = failure.code === "ETIMEDOUT" || failure.signal === "SIGTERM" || /\btimed out\b/i.test(stderr);
      return {
        compiled: false,
        detail: timedOut
          ? "tsc timed out in the compile sandbox"
          : "tsc reported errors in generated scaffolds",
        diagnostics,
      };
    }
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      // Best effort; the sandbox lives in the OS temp directory.
    }
  }
}

/** A specifier that is not a local file path and must therefore be stubbed. */
function isBareSpecifier(specifier: string): boolean {
  if (specifier.startsWith(".") || specifier.startsWith("/")) return false;
  if (/^[a-zA-Z]:[\\/]/.test(specifier)) return false;
  return true;
}

function resolveTsc(): string | undefined {
  try {
    const require = createRequire(import.meta.url);
    return require.resolve("typescript/bin/tsc");
  } catch {
    return undefined;
  }
}
