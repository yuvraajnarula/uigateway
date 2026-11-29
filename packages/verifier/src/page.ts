import type { PagePlan, VerificationCheck } from "@uigw/protocol";
import { parseScaffold, type ParsedAttribute, type ParsedJsxNode } from "./ast";
import { compileScaffolds } from "./tsc";

export interface VerifyPageFile {
  filename: string;
  code: string;
}

export interface VerifyPageInput {
  code: string;
  filename?: string;
  files?: VerifyPageFile[];
  page_plan?: PagePlan;
  compile?: boolean;
  /** Bound for the compile sandbox; defaults to the helper's own timeout. */
  compile_timeout_ms?: number;
  /** Library packages to typecheck against real published .d.ts files. */
  installPackages?: Record<string, string>;
  /** Directory to resolve installPackages from (defaults to workspace node_modules). */
  packageSourceDir?: string;
}

export interface VerifyPageIssue {
  code:
    | "SYNTAX_ERROR"
    | "DEAD_ANCHOR"
    | "BROKEN_ANCHOR"
    | "MISSING_REGION_ID"
    | "DUPLICATE_ID"
    | "UNUSED_IMPORT"
    | "UNRESOLVED_IMPORT"
    | "MISSING_ALT"
    | "UNLABELED_CONTROL"
    | "MISSING_MAIN"
    | "MISSING_STATE"
    | "RESPONSIVE_CONFLICT"
    | "DUPLICATE_DISPLAY_UTILITY"
    | "COMPILE_ERROR";
  message: string;
  file?: string;
  line?: number;
}

export interface VerifyPageResult {
  passed: boolean;
  checks: VerificationCheck[];
  issues: VerifyPageIssue[];
}

interface Source {
  filename: string;
  code: string;
  jsx: ParsedJsxNode[];
  imports: ReturnType<typeof parseScaffold>["imports"];
  ok: boolean;
  syntax_errors: string[];
}

/** Read-only page verification. Nothing here writes, renders or installs. */
export function verifyPage(input: VerifyPageInput): VerifyPageResult {
  const allFiles = [
    { filename: input.filename ?? "Page.tsx", code: input.code },
    ...(input.files ?? []),
  ];
  const cssFiles = allFiles.filter((file) => /\.css$/i.test(file.filename));
  const hasRelatedSources = (input.files ?? []).some((file) => !/\.css$/i.test(file.filename));
  const sources: Source[] = allFiles
    .filter((file) => !/\.css$/i.test(file.filename))
    .map((file) => {
      const parsed = parseScaffold(file.code);
      return {
        ...file,
        jsx: parsed.jsx,
        imports: parsed.imports,
        ok: parsed.ok,
        syntax_errors: parsed.syntax_errors,
      };
    });

  const issues: VerifyPageIssue[] = [];
  for (const source of sources) {
    for (const error of source.syntax_errors) {
      issues.push({ code: "SYNTAX_ERROR", message: error, file: source.filename });
    }
  }
  for (const file of cssFiles) {
    issues.push(...cssResponsiveIssues(file.code, file.filename));
  }

  const ids = new Map<string, string[]>();
  for (const source of sources) {
    for (const node of source.jsx) {
      const id = stringAttribute(node, "id");
      if (!id) continue;
      const owners = ids.get(id) ?? [];
      owners.push(source.filename);
      ids.set(id, owners);
    }
  }

  for (const [id, owners] of ids) {
    if (owners.length > 1) {
      issues.push({
        code: "DUPLICATE_ID",
        message: `id "${id}" appears ${owners.length} times`,
        file: owners[0],
      });
    }
  }

  for (const source of sources) {
    for (const node of source.jsx) {
      const href = stringAttribute(node, "href");
      if (href === undefined) continue;
      if (href === "" || href === "#") {
        issues.push({
          code: "DEAD_ANCHOR",
          message: `<${node.tag}> uses a placeholder href ("${href}")`,
          file: source.filename,
        });
        continue;
      }
      if (!href.startsWith("#")) continue;
      const target = href.slice(1);
      if (!ids.has(target)) {
        issues.push({
          code: "BROKEN_ANCHOR",
          message: `<${node.tag}> links to "${href}" but no element has id "${target}"`,
          file: source.filename,
        });
      }
    }
  }

  if (input.page_plan) {
    for (const region of input.page_plan.regions) {
      if (!ids.has(region.id)) {
        issues.push({
          code: "MISSING_REGION_ID",
          message: `page_plan region "${region.id}" has no matching element id`,
        });
      }
    }
    for (const target of input.page_plan.nav_targets) {
      if (!target.target.startsWith("#")) continue;
      const id = target.target.slice(1);
      if (!ids.has(id)) {
        issues.push({
          code: "BROKEN_ANCHOR",
          message: `page_plan nav target "${target.label}" points to "${target.target}", which does not exist`,
        });
      }
    }
  }

  for (const source of sources) {
    const { imports } = source;
    for (const spec of imports) {
      const names = [...(spec.default ? [spec.default] : []), ...spec.names];
      for (const name of names) {
        const occurrences = source.code.match(new RegExp(`\\b${escapeRegExp(name)}\\b`, "g"));
        if ((occurrences?.length ?? 0) <= 1) {
          issues.push({
            code: "UNUSED_IMPORT",
            message: `"${name}" is imported from "${spec.module}" but never used`,
            file: source.filename,
          });
        }
      }
      if (hasRelatedSources && !resolvesImport(source.filename, spec.module, sources)) {
        issues.push({
          code: "UNRESOLVED_IMPORT",
          message: `import "${spec.module}" does not resolve to a file passed to verify_page`,
          file: source.filename,
        });
      }
    }
  }

  for (const source of sources) {
    for (const node of source.jsx) {
      issues.push(...responsiveNodeIssues(node, source.filename));
      const tag = node.tag.toLowerCase();
      if (tag === "img" && stringAttribute(node, "alt") === undefined) {
        issues.push({
          code: "MISSING_ALT",
          message: `<img> is missing an alt attribute`,
          file: source.filename,
        });
      }
      if (tag === "a" || tag === "button") {
        const named =
          node.text_content.length > 0 ||
          stringAttribute(node, "aria-label") !== undefined ||
          stringAttribute(node, "aria-labelledby") !== undefined ||
          stringAttribute(node, "title") !== undefined;
        if (!named) {
          issues.push({
            code: "UNLABELED_CONTROL",
            message: `<${node.tag}> has no accessible name (add text, aria-label or aria-labelledby)`,
            file: source.filename,
          });
        }
      }
    }
  }

  if (input.page_plan) {
    const hasMain = sources.some((source) =>
      source.jsx.some((node) => node.tag.toLowerCase() === "main"),
    );
    if (!hasMain) {
      issues.push({
        code: "MISSING_MAIN",
        message: "page is missing a <main> landmark",
      });
    }
  }

  if (input.compile) {
    const compileFiles: Parameters<typeof compileScaffolds>[0] = [
      { name: stripExtension(input.filename ?? "Page.tsx"), code: input.code },
      ...((input.files ?? [])
        .filter((file) => !/\.css$/i.test(file.filename))
        .map((file) => ({ name: stripExtension(file.filename), code: file.code }))),
    ];
    if (compileFiles.length > 0) {
      const compilation = compileScaffolds(
        compileFiles,
        {
          ...(input.compile_timeout_ms === undefined ? {} : { timeoutMs: input.compile_timeout_ms }),
          ...(input.installPackages ? { installPackages: input.installPackages } : {}),
          ...(input.packageSourceDir ? { packageSourceDir: input.packageSourceDir } : {}),
        },
      );
      if (compilation.compiled === false) {
        issues.push({
          code: "COMPILE_ERROR",
          message: `${compilation.detail}; first diagnostic: ${compilation.diagnostics[0] ?? "unknown"}`,
        });
      }
    }
  }

  const byCode = (codes: VerifyPageIssue["code"][]) =>
    issues.filter((issue) => codes.includes(issue.code));

  // A page that declares required_states must actually wire them, or a caller
  // treats an incomplete page as complete. States are plain semantic HTML in the
  // page shell (no invented components): a `state === "<state>"` branch, plus
  // aria-busy for loading and a role=status message for empty/error.
  const pageCode = allFiles.map((file) => file.code).join("\n");
  for (const state of input.page_plan?.required_states ?? []) {
    if (state === "success" || state === "disabled") continue;
    const branch = `state === "${state}"`;
    const needsBusy = state === "loading";
    const needsStatus = state === "empty" || state === "error";
    const hasBranch = pageCode.includes(branch);
    const hasBusy = !needsBusy || /aria-busy/.test(pageCode);
    const hasStatus = !needsStatus || /role=["']status["']/.test(pageCode);
    if (!hasBranch || !hasBusy || !hasStatus) {
      const expected = [branch, needsBusy ? "aria-busy" : "", needsStatus ? 'role="status"' : ""]
        .filter(Boolean)
        .join(", ");
      issues.push({
        code: "MISSING_STATE",
        message: `required state "${state}" is not wired (expected ${expected})`,
        file: input.filename ?? "Page.tsx",
      });
    }
  }

  const checks: VerificationCheck[] = [
    {
      name: "syntax",
      passed: sources.every((source) => source.ok),
      detail: sources
        .flatMap((source) => source.syntax_errors)
        .join("; ") || "parsed",
    },
    {
      name: "anchors",
      passed: byCode(["DEAD_ANCHOR", "BROKEN_ANCHOR", "MISSING_REGION_ID"]).length === 0,
      detail: byCode(["DEAD_ANCHOR", "BROKEN_ANCHOR", "MISSING_REGION_ID"])
        .map((issue) => issue.message)
        .join("; ") || "anchors resolve",
    },
    {
      name: "ids",
      passed: byCode(["DUPLICATE_ID"]).length === 0,
      detail: byCode(["DUPLICATE_ID"]).map((issue) => issue.message).join("; ") || "ids unique",
    },
    {
      name: "imports",
      passed: byCode(["UNUSED_IMPORT", "UNRESOLVED_IMPORT"]).length === 0,
      detail:
        byCode(["UNUSED_IMPORT", "UNRESOLVED_IMPORT"])
          .map((issue) => issue.message)
          .join("; ") || "imports used and resolved",
    },
    {
      name: "responsive",
      passed: byCode(["RESPONSIVE_CONFLICT", "DUPLICATE_DISPLAY_UTILITY"]).length === 0,
      detail:
        byCode(["RESPONSIVE_CONFLICT", "DUPLICATE_DISPLAY_UTILITY"])
          .map((issue) => issue.message)
          .join("; ") || "responsive utilities are consistent",
    },
    {
      name: "a11y",
      passed: byCode(["MISSING_ALT", "UNLABELED_CONTROL"]).length === 0,
      detail:
        byCode(["MISSING_ALT", "UNLABELED_CONTROL"])
          .map((issue) => issue.message)
          .join("; ") || "basic accessible names present",
    },
    {
      name: "landmarks",
      passed: byCode(["MISSING_MAIN"]).length === 0,
      detail: byCode(["MISSING_MAIN"]).map((issue) => issue.message).join("; ") || "landmarks present",
    },
    {
      name: "states",
      passed: byCode(["MISSING_STATE"]).length === 0,
      detail:
        byCode(["MISSING_STATE"]).map((issue) => issue.message).join("; ") ||
        "required states wired",
    },
  ];

  return { passed: issues.length === 0, checks, issues };
}

const BREAKPOINTS = new Set(["sm", "md", "lg", "xl"]);
const DISPLAY_UTILITIES = new Set([
  "block",
  "contents",
  "flow-root",
  "flex",
  "grid",
  "hidden",
  "inline",
  "inline-block",
  "inline-flex",
  "inline-grid",
  "inline-table",
  "list-item",
  "table",
  "table-caption",
  "table-cell",
  "table-column",
  "table-column-group",
  "table-footer-group",
  "table-header-group",
  "table-row",
  "table-row-group",
]);

interface ResponsiveEntry {
  scope: string;
  breakpoint: string;
  family: string;
  value: string;
  token: string;
}

interface ConflictGroup {
  breakpoint: string;
  family: string;
  values: Map<string, string[]>;
}

function responsiveNodeIssues(node: ParsedJsxNode, file: string): VerifyPageIssue[] {
  const entries: ResponsiveEntry[] = [];
  const className = stringAttribute(node, "className");
  if (className) {
    for (const token of className.split(/\s+/).filter(Boolean)) {
      const [breakpoint, utility] = splitUtility(token);
      const family = utilityFamily(utility);
      if (!family) continue;
      entries.push({ scope: "element", breakpoint, family, value: utility, token });
    }
  }

  for (const attribute of node.attributes) {
    if (attribute.name === "className") continue;
    if (attribute.name === "sx" && attribute.kind === "expression") {
      for (const value of parseResponsiveObject(attribute.expression ?? "")) {
        const family = propertyFamily(value.key);
        if (family) {
          entries.push({
            scope: "element",
            breakpoint: normalizeBreakpoint(value.breakpoint),
            family,
            value: value.value,
            token: value.value,
          });
        }
      }
      continue;
    }
    const family = propertyFamily(attribute.name);
    if (!family) continue;
    if (attribute.kind === "string" && typeof attribute.value === "string") {
      entries.push({
        scope: "element",
        breakpoint: "base",
        family,
        value: attribute.value,
        token: attribute.value,
      });
    } else if (attribute.kind === "expression") {
      for (const value of parseBreakpointValues(attribute.expression ?? "")) {
        entries.push({
          scope: "element",
          breakpoint: normalizeBreakpoint(value.breakpoint),
          family,
          value: value.value,
          token: value.value,
        });
      }
    }
  }

  const issues = conflictIssues(entries, file);
  if (node.tag.toLowerCase() === "style" && node.text_content) {
    issues.push(...cssResponsiveIssues(node.text_content, file));
  }
  return issues;
}

function conflictIssues(entries: ResponsiveEntry[], file: string): VerifyPageIssue[] {
  const groups = new Map<string, ConflictGroup>();
  const displays = new Map<string, string[]>();
  for (const entry of entries) {
    const key = `${entry.scope}:${entry.breakpoint}:${entry.family}`;
    const group = groups.get(key) ?? {
      breakpoint: entry.breakpoint,
      family: entry.family,
      values: new Map(),
    };
    const values = group.values.get(entry.value) ?? [];
    values.push(entry.token);
    group.values.set(entry.value, values);
    groups.set(key, group);
    if (entry.family === "display") {
      const displayKey = `${entry.scope}:${entry.breakpoint}`;
      const list = displays.get(displayKey) ?? [];
      list.push(entry.token);
      displays.set(displayKey, list);
    }
  }

  const issues: VerifyPageIssue[] = [];
  for (const group of groups.values()) {
    if (group.values.size > 1) {
      issues.push({
        code: "RESPONSIVE_CONFLICT",
        message: `${group.breakpoint} has conflicting ${group.family} values: ${[...group.values.values()]
          .flat()
          .join(", ")}`,
        file,
      });
    }
  }
  for (const [key, tokens] of displays) {
    if (tokens.length > 1) {
      const breakpoint = key.slice(key.lastIndexOf(":") + 1);
      issues.push({
        code: "DUPLICATE_DISPLAY_UTILITY",
        message: `${breakpoint} contains more than one display value: ${tokens.join(", ")}`,
        file,
      });
    }
  }
  return issues;
}

function splitUtility(token: string): [string, string] {
  const parts = token.split(":");
  if (parts.length === 2 && BREAKPOINTS.has(parts[0]!)) {
    return [parts[0]!, parts[1]!];
  }
  return ["base", token];
}

function utilityFamily(utility: string): string | undefined {
  if (DISPLAY_UTILITIES.has(utility)) return "display";
  if (/^flex-(row|col)(-reverse)?$/.test(utility)) return "flex-direction";
  if (/^grid-cols-/.test(utility)) return "grid-template-columns";
  if (/^overflow-x-/.test(utility)) return "overflow-x";
  if (/^items-/.test(utility)) return "align-items";
  if (/^justify-/.test(utility)) return "justify-content";
  return undefined;
}

function propertyFamily(property: string): string | undefined {
  const normalized = property.replace(/([a-z])([A-Z])/g, "$1-$2").toLowerCase();
  if (normalized === "display") return "display";
  if (normalized === "flex-direction") return "flex-direction";
  if (normalized === "grid-template-columns") return "grid-template-columns";
  if (normalized === "overflow-x") return "overflow-x";
  if (normalized === "flex-wrap") return "flex-wrap";
  if (normalized === "align-items") return "align-items";
  if (normalized === "justify-content") return "justify-content";
  return undefined;
}

function normalizeBreakpoint(breakpoint: string): string {
  if (breakpoint === "base" || breakpoint === "xs") return "base";
  if (BREAKPOINTS.has(breakpoint)) return breakpoint;
  if (/^\d+px$/.test(breakpoint)) return breakpoint;
  return "base";
}

function parseResponsiveObject(expression: string): Array<{ key: string; breakpoint: string; value: string }> {
  const properties: Array<{ key: string; breakpoint: string; value: string }> = [];
  const propertyPattern = /([A-Za-z][\w-]*)\s*:\s*(\{[^{}]*\}|"[^"]*"|'[^']*'|[^,}]+)/g;
  let match: RegExpExecArray | null;
  while ((match = propertyPattern.exec(expression))) {
    const key = match[1]!;
    const raw = match[2]!.trim();
    if (raw.startsWith("{")) {
      const innerPattern = /([A-Za-z][\w-]*)\s*:\s*("[^"]*"|'[^']*'|[^,}]+)/g;
      let inner: RegExpExecArray | null;
      while ((inner = innerPattern.exec(raw))) {
        properties.push({
          key,
          breakpoint: inner[1]!,
          value: cleanValue(inner[2]!),
        });
      }
    } else {
      properties.push({ key, breakpoint: "base", value: cleanValue(raw) });
    }
  }
  return properties;
}

function parseBreakpointValues(
  expression: string,
): Array<{ breakpoint: string; value: string }> {
  const values: Array<{ breakpoint: string; value: string }> = [];
  const pattern = /([A-Za-z][\w-]*)\s*:\s*("[^"]*"|'[^']*'|[^,}]+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(expression))) {
    values.push({
      breakpoint: match[1]!,
      value: cleanValue(match[2]!),
    });
  }
  if (values.length === 0) {
    values.push({ breakpoint: "base", value: cleanValue(expression) });
  }
  return values;
}

function cleanValue(value: string): string {
  return value.trim().replace(/^["']|["']$/g, "").replace(/\s*!important\s*$/, "");
}

function cssResponsiveIssues(css: string, file: string): VerifyPageIssue[] {
  const entries: ResponsiveEntry[] = [];
  for (const line of css.split(/\r?\n/)) {
    const media = line.match(/@media\s*\(min-width:\s*(\d+px)\)\s*\{(.*)\}\s*$/);
    if (media) {
      for (const block of media[2]!.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
        entries.push(...cssEntries(block[1]!, media[1]!, block[2]!));
      }
      continue;
    }
    const block = line.match(/^\s*([^{}]+)\{\s*([^{}]*)\}\s*$/);
    if (block) entries.push(...cssEntries(block[1]!, "base", block[2]!));
  }
  return conflictIssues(entries, file);
}

function cssEntries(selector: string, breakpoint: string, declarations: string): ResponsiveEntry[] {
  const entries: ResponsiveEntry[] = [];
  for (const declaration of declarations.split(";")) {
    const match = declaration.match(/^\s*([A-Za-z-]+)\s*:\s*(.+?)\s*$/);
    if (!match) continue;
    const family = propertyFamily(match[1]!);
    if (!family) continue;
    const value = cleanValue(match[2]!);
    entries.push({
      scope: `css:${selector.trim()}`,
      breakpoint,
      family,
      value,
      token: `${match[1]}: ${value}`,
    });
  }
  return entries;
}

function resolvesImport(source: string, module: string, sources: Source[]): boolean {
  if (!module.startsWith(".")) return true;
  if (/\.(css|scss|sass|less)$/.test(module)) return true;
  const sourceDir = source.includes("/") ? source.slice(0, source.lastIndexOf("/")) : "";
  const joined = sourceDir ? `${sourceDir}/${module}` : module;
  const base = normalizePath(joined);
  const candidates = [
    base,
    `${base}.tsx`,
    `${base}.ts`,
    `${base}.jsx`,
    `${base}.js`,
    `${base}/index.tsx`,
    `${base}/index.ts`,
    `${base}/index.jsx`,
    `${base}/index.js`,
  ].map(normalizePath);
  const filenames = new Set(sources.map((candidate) => normalizePath(candidate.filename)));
  return candidates.some((candidate) => filenames.has(candidate));
}

function normalizePath(value: string): string {
  const parts: string[] = [];
  for (const segment of value.replace(/\\/g, "/").split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return parts.join("/");
}

function stripExtension(filename: string): string {
  const dot = filename.lastIndexOf(".");
  return dot >= 0 ? filename.slice(0, dot) : filename;
}

function stringAttribute(node: ParsedJsxNode, name: string): string | undefined {
  const attribute = node.attributes.find(
    (candidate: ParsedAttribute) => candidate.name === name && candidate.kind === "string",
  );
  return typeof attribute?.value === "string" ? attribute.value : undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
