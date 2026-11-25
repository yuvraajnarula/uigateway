import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";

export function readJsonFile<T = unknown>(path: string): T | undefined {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as T;
  } catch {
    return undefined;
  }
}

export function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

export function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

export function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

export interface WalkOptions {
  maxDepth?: number;
  maxFiles?: number;
  extensions?: string[];
  ignore?: string[];
}

/** Depth- and count-limited recursive file walk. Deterministic ordering. */
export function walkFiles(root: string, options: WalkOptions = {}): string[] {
  const maxDepth = options.maxDepth ?? 4;
  const maxFiles = options.maxFiles ?? 500;
  const extensions = options.extensions;
  const ignore = new Set(options.ignore ?? ["node_modules", ".git", "dist", "build", ".next", "coverage", ".tmp"]);
  const out: string[] = [];

  const visit = (dir: string, depth: number): void => {
    if (out.length >= maxFiles) return;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    entries.sort();
    for (const entry of entries) {
      if (out.length >= maxFiles) return;
      if (ignore.has(entry)) continue;
      const full = join(dir, entry);
      let stat;
      try {
        stat = statSync(full);
      } catch {
        continue;
      }
      if (stat.isDirectory()) {
        if (depth < maxDepth) visit(full, depth + 1);
      } else if (stat.isFile()) {
        if (!extensions || extensions.some((ext) => entry.endsWith(ext))) out.push(full);
      }
    }
  };

  visit(root, 0);
  return out;
}

export function toPosix(path: string): string {
  return path.split("\\").join("/");
}

export function relativePosix(root: string, path: string): string {
  return toPosix(relative(root, path));
}

export function fileExists(path: string): boolean {
  return existsSync(path);
}

/** Minimal JSONC reader: strips comments and trailing commas from tsconfig. */
export function readJsonc<T = unknown>(path: string): T | undefined {
  const text = readText(path);
  if (text === undefined) return undefined;
  try {
    const stripped = text
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/(^|[^:])\/\/.*$/gm, "$1")
      .replace(/,\s*([}\]])/g, "$1");
    return JSON.parse(stripped) as T;
  } catch {
    return undefined;
  }
}
