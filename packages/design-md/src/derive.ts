import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { compileDesignMd } from "./compile";
import { importDesignTokens } from "./dtcg";
import { checkSatisfiability } from "./satisfiability";
import type { CompiledDesign, TokenKind } from "./types";

export interface DeriveDesignMdOptions {
  /** Libraries the caller already knows are installed/preferred. */
  libraries?: string[];
  /** Extra supported library ids for satisfiability. */
  supportedLibraries?: string[];
  /** Existing project mode, used by satisfiability only. */
  mode?: "greenfield" | "existing";
  maxFiles?: number;
}

export interface DeriveDesignMdResult {
  ok: boolean;
  design_md: string;
  /** Token names inferred from project files. */
  inferred: string[];
  /** Token names filled from the neutral default palette. */
  defaults: string[];
  /** Token names the caller must supply before the design is complete. */
  unknown: string[];
  /**
   * Precise next steps for the caller: which defaulted brand tokens to confirm
   * and which constraints to resolve. Empty when nothing needs a human answer.
   */
  questions: string[];
  sources: string[];
  design: CompiledDesign;
  satisfiable: boolean;
  contradictions: Array<{ code: string; detail: string; a: string; b: string }>;
  errors: Array<{ line: number; message: string }>;
}

const DEFAULT_TOKENS: Record<string, string> = {
  "color.primary": "#0f172a",
  "color.primary_foreground": "#f8fafc",
  "color.secondary": "#64748b",
  "color.secondary_foreground": "#f8fafc",
  "color.accent": "#f97316",
  "color.accent_foreground": "#ffffff",
  "color.background": "#ffffff",
  "color.foreground": "#0f172a",
  "color.muted": "#f1f5f9",
  "color.muted_foreground": "#64748b",
  "color.border": "#e2e8f0",
  "color.destructive": "#ef4444",
  "color.destructive_foreground": "#ffffff",
  "radius.sm": "4px",
  "radius.md": "8px",
  "radius.lg": "12px",
  "radius.full": "9999px",
  "font.sans": "Inter, system-ui, sans-serif",
  "font.mono": "JetBrains Mono, monospace",
  "space.xs": "4px",
  "space.sm": "8px",
  "space.md": "16px",
  "space.lg": "24px",
  "space.xl": "32px",
  mode: "light",
};

/**
 * Derive a valid Design MD from evidence already in the project. This never
 * invents copy or components: it reads CSS custom properties, Tailwind config
 * values, DTCG token files and an existing DESIGN.md, and falls back to a
 * neutral palette only for tokens the project does not define.
 */
export function deriveDesignMd(
  projectDir: string,
  options: DeriveDesignMdOptions = {},
): DeriveDesignMdResult {
  const root = resolve(projectDir);
  const sources: string[] = [];
  const inferred: Record<string, string> = {};
  const detectedLibraries = new Set(options.libraries ?? readLibraries(root));

  const existing = readExistingDesign(root);
  if (existing) {
    sources.push(existing.file);
    const compiled = compileDesignMd(existing.text);
    if (compiled.errors.length === 0) {
      const satisfiability = checkSatisfiability({
        design: compiled,
        supportedLibraries: options.supportedLibraries ?? [...detectedLibraries],
        ...(options.mode ? { mode: options.mode } : {}),
      });
      return {
        ok: satisfiability.satisfiable && satisfiability.unsupported.length === 0,
        design_md: existing.text,
        inferred: compiled.token_definitions.map((token) => token.name),
        defaults: [],
        unknown: [],
        questions: [
          ...satisfiability.contradictions.map(
            (contradiction) =>
              `Resolve the ${contradiction.code} conflict between ${contradiction.a} and ${contradiction.b}.`,
          ),
          ...(satisfiability.unsupported.length > 0
            ? [`Choose a supported UI library (unsupported: ${satisfiability.unsupported.join(", ")}).`]
            : []),
        ],
        sources,
        design: compiled,
        satisfiable: satisfiability.satisfiable,
        contradictions: satisfiability.contradictions.map(toContradiction),
        errors: compiled.errors,
      };
    }
  }

  for (const file of findFiles(root, [".css"], options.maxFiles ?? 60)) {
    const text = readText(file);
    if (!text) continue;
    const before = Object.keys(inferred).length;
    for (const [name, value] of cssVariables(text)) {
      const token = tokenFromCssVariable(name, value);
      if (token) inferred[token.name] = token.value;
    }
    if (Object.keys(inferred).length > before) sources.push(relativePosix(root, file));
  }

  for (const file of findTailwindConfigs(root)) {
    const text = readText(file);
    if (!text) continue;
    const before = Object.keys(inferred).length;
    for (const [name, value] of tailwindTheme(text)) {
      if (!inferred[name]) inferred[name] = value;
    }
    if (Object.keys(inferred).length > before) sources.push(relativePosix(root, file));
  }

  for (const file of findTokenFiles(root)) {
    const text = readText(file);
    if (!text) continue;
    try {
      const imported = importDesignTokens(text);
      if (imported.ok) {
        const tokens = compileDesignMd(imported.design_md).token_definitions;
        for (const token of tokens) {
          if (!inferred[token.name]) inferred[token.name] = token.value;
        }
        sources.push(relativePosix(root, file));
      }
    } catch {
      // A malformed token file is reported as a missing source, not a crash.
    }
  }

  const tokenMap: Record<string, string> = { ...DEFAULT_TOKENS, ...inferred };
  const defaults = Object.keys(DEFAULT_TOKENS).filter((name) => !(name in inferred));
  const designMd = renderDesignMd(tokenMap, [...detectedLibraries]);
  const compiled = compileDesignMd(designMd);
  const satisfiability = checkSatisfiability({
    design: compiled,
    supportedLibraries: options.supportedLibraries ?? [...detectedLibraries],
    ...(options.mode ? { mode: options.mode } : {}),
  });

  // Turn "we filled this in with a neutral default" into a precise question, so
  // a caller who wants a branded design knows exactly what to confirm. Keep it
  // to the brand-defining tokens rather than every spacing/radius value.
  const BRAND_TOKENS = ["color.primary", "color.background", "color.foreground", "font.sans"];
  const questions: string[] = [];
  for (const name of BRAND_TOKENS) {
    if (defaults.includes(name)) {
      questions.push(`Confirm ${name}: no value was found in the project; using the default ${tokenMap[name]}.`);
    }
  }
  for (const contradiction of satisfiability.contradictions) {
    questions.push(`Resolve the ${contradiction.code} conflict between ${contradiction.a} and ${contradiction.b}.`);
  }
  if (satisfiability.unsupported.length > 0) {
    questions.push(
      `Choose a supported UI library (unsupported: ${satisfiability.unsupported.join(", ")}).`,
    );
  }

  return {
    ok:
      compiled.errors.length === 0 &&
      satisfiability.satisfiable &&
      satisfiability.unsupported.length === 0,
    design_md: designMd,
    inferred: Object.keys(inferred).filter((name) => name in DEFAULT_TOKENS || name.startsWith("color.") || name.startsWith("radius.") || name.startsWith("font.") || name.startsWith("space.")),
    defaults,
    unknown: [],
    questions,
    sources: [...new Set(sources)],
    design: compiled,
    satisfiable: satisfiability.satisfiable,
    contradictions: satisfiability.contradictions.map(toContradiction),
    errors: compiled.errors,
  };
}

function renderDesignMd(tokens: Record<string, string>, libraries: string[]): string {
  const order = [
    ...Object.keys(tokens).filter((name) => name.startsWith("color.")),
    ...Object.keys(tokens).filter((name) => name.startsWith("radius.")),
    ...Object.keys(tokens).filter((name) => name.startsWith("font.")),
    ...Object.keys(tokens).filter((name) => name.startsWith("space.")),
    ...Object.keys(tokens).filter((name) => name === "mode"),
    ...Object.keys(tokens).filter(
      (name) => !/^(color|radius|font|space)\./.test(name) && name !== "mode",
    ),
  ];
  const preferred = libraries.filter((library) =>
    ["shadcn", "mui", "chakra", "mantine", "nuxt-ui", "radix", "antd", "bootstrap"].includes(library),
  );
  return [
    "# Design MD: Derived from project",
    "",
    "## Tokens",
    ...order.map((name) => `- ${name}: ${tokens[name]}`),
    "",
    "## Preferences",
    ...(preferred.length > 0 ? [`- preferred_libraries: ${preferred.join(", ")}`] : []),
    "- reuse_order: local, installed, new",
    "- new_dependencies: allow",
    "- on_conflict: design_md",
    "",
    "## Hard constraints",
    "- forbid_pattern: gradient",
    "- forbid_pattern: inline-style",
    "",
    "## Soft constraints",
    ...(preferred.length > 0 ? preferred.map((library) => `- preferred_library: ${library}`) : []),
    "",
  ].join("\n");
}

function readExistingDesign(root: string): { file: string; text: string } | undefined {
  for (const name of ["DESIGN.md", "design.md", "docs/DESIGN.md"]) {
    const file = join(root, name);
    if (!existsSync(file)) continue;
    const text = readText(file);
    if (text && /##\s+Tokens/i.test(text)) return { file, text };
  }
  return undefined;
}

function readLibraries(root: string): string[] {
  const manifest = join(root, "package.json");
  if (!existsSync(manifest)) return [];
  try {
    const parsed = JSON.parse(readFileSync(manifest, "utf8")) as {
      dependencies?: Record<string, string>;
      devDependencies?: Record<string, string>;
    };
    const deps = { ...parsed.devDependencies, ...parsed.dependencies };
    const found: string[] = [];
    if (existsSync(join(root, "components.json")) || deps.shadcn) found.push("shadcn");
    if (deps["@mui/material"]) found.push("mui");
    if (deps["@chakra-ui/react"]) found.push("chakra");
    if (deps["@mantine/core"]) found.push("mantine");
    if (deps.antd) found.push("antd");
    if (deps.bootstrap || deps["react-bootstrap"]) found.push("bootstrap");
    if (deps.vue) found.push("vue");
    if (deps.svelte) found.push("svelte");
    if (deps["@angular/core"]) found.push("angular");
    if (deps["solid-js"]) found.push("solid");
    return found;
  } catch {
    return [];
  }
}

function cssVariables(css: string): Array<[string, string]> {
  const found: Array<[string, string]> = [];
  for (const match of css.matchAll(/--([a-zA-Z0-9-_]+)\s*:\s*([^;{}]+);/g)) {
    const name = match[1];
    const value = match[2];
    if (name && value) found.push([name, value.trim()]);
  }
  return found;
}

function tokenFromCssVariable(
  name: string,
  rawValue: string,
): { name: string; value: string; kind: TokenKind } | undefined {
  const value = rawValue.replace(/\s+/g, " ").trim();
  const normalized = name.replace(/^color-/, "").replace(/^radius-/, "").replace(/^font-/, "").replace(/^spacing-/, "");
  if (/^(color-|--)?[a-z]/.test(name)) {
    if (/^#[0-9a-fA-F]{3,8}$/.test(value)) {
      const key = name.startsWith("color-") ? name.slice(6) : name;
      return { name: `color.${normalizeTokenName(key)}`, value: value.toLowerCase(), kind: "color" };
    }
  }
  if (/^\d+(\.\d+)?(px|rem)$/.test(value)) {
    if (name.startsWith("radius")) {
      return { name: `radius.${normalizeTokenName(name.replace(/^radius-?/, "") || "md")}`, value, kind: "radius" };
    }
    if (name.startsWith("spacing") || name.startsWith("space")) {
      return { name: `space.${normalizeTokenName(name.replace(/^(spacing|space)-?/, "") || "md")}`, value, kind: "space" };
    }
  }
  if (name.startsWith("font") && !value.startsWith("var(")) {
    const key = name.replace(/^font-?/, "") || "sans";
    return { name: `font.${normalizeTokenName(key)}`, value, kind: "font" };
  }
  void normalized;
  return undefined;
}

function tailwindTheme(text: string): Array<[string, string]> {
  const found: Array<[string, string]> = [];
  const colorBlock = /colors\s*:\s*\{([\s\S]*?)\n\s{4,}\}/.exec(text)?.[1] ?? "";
  for (const match of colorBlock.matchAll(/([a-zA-Z0-9_-]+)\s*:\s*["'](#[0-9a-fA-F]{3,8})["']/g)) {
    const [, name, value] = match;
    if (name && value) found.push([`color.${normalizeTokenName(name)}`, value.toLowerCase()]);
  }
  const radiusBlock = /borderRadius\s*:\s*\{([\s\S]*?)\n\s{4,}\}/.exec(text)?.[1] ?? "";
  for (const match of radiusBlock.matchAll(/([a-zA-Z0-9_-]+)\s*:\s*["']([\d.]+(?:px|rem))["']/g)) {
    const [, name, value] = match;
    if (name && value) found.push([`radius.${normalizeTokenName(name)}`, value]);
  }
  const fontBlock = /fontFamily\s*:\s*\{([\s\S]*?)\n\s{4,}\}/.exec(text)?.[1] ?? "";
  for (const match of fontBlock.matchAll(/([a-zA-Z0-9_-]+)\s*:\s*\[([\s\S]*?)\]/g)) {
    const [, name, list] = match;
    if (!name || !list) continue;
    const families = [...list.matchAll(/["']([^"']+)["']/g)].map((entry) => entry[1]).filter(Boolean);
    if (families.length > 0) found.push([`font.${normalizeTokenName(name)}`, families.join(", ")]);
  }
  return found;
}

function normalizeTokenName(value: string): string {
  return value
    .replace(/^--/, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "") || "default";
}

function findTailwindConfigs(root: string): string[] {
  return ["tailwind.config.ts", "tailwind.config.js", "tailwind.config.mjs", "tailwind.config.cjs"]
    .map((name) => join(root, name))
    .filter((file) => existsSync(file));
}

function findTokenFiles(root: string): string[] {
  return findFiles(root, [".json"], 200).filter((file) =>
    /(^|[\\/])(tokens|design-tokens|[^\\/]+\.tokens)\.json$/.test(file) ||
    /[\\/]tokens[\\/]/.test(file),
  );
}

function findFiles(root: string, extensions: string[], limit: number): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (found.length >= limit || depth > 3) return;
    let entries: string[];
    try {
      entries = readdirSync(dir).sort();
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= limit) return;
      if (entry === "node_modules" || entry === ".git" || entry === "dist" || entry.startsWith(".")) continue;
      const path = join(dir, entry);
      let stats;
      try {
        stats = statSync(path);
      } catch {
        continue;
      }
      if (stats.isDirectory()) walk(path, depth + 1);
      else if (extensions.some((extension) => entry.endsWith(extension))) found.push(path);
    }
  };
  walk(root, 0);
  return found;
}

function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

function relativePosix(root: string, file: string): string {
  return relative(root, file).replace(/\\/g, "/");
}

function toContradiction(contradiction: {
  code: string;
  detail: string;
  a: string;
  b: string;
}): { code: string; detail: string; a: string; b: string } {
  return {
    code: contradiction.code,
    detail: contradiction.detail,
    a: contradiction.a,
    b: contradiction.b,
  };
}
