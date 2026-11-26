import type { PagePlan, VerificationCheck } from "@uigw/protocol";
import { parseScaffold, type ParsedAttribute, type ParsedJsxNode } from "./ast";

export interface VerifyPageFile {
  filename: string;
  code: string;
}

export interface VerifyPageInput {
  code: string;
  filename?: string;
  files?: VerifyPageFile[];
  page_plan?: PagePlan;
}

export interface VerifyPageIssue {
  code:
    | "SYNTAX_ERROR"
    | "DEAD_ANCHOR"
    | "BROKEN_ANCHOR"
    | "MISSING_REGION_ID"
    | "DUPLICATE_ID"
    | "UNUSED_IMPORT"
    | "MISSING_ALT"
    | "UNLABELED_CONTROL"
    | "MISSING_MAIN"
    | "RESPONSIVE_CONFLICT"
    | "DUPLICATE_DISPLAY_UTILITY";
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
  const sources: Source[] = [
    { filename: input.filename ?? "Page.tsx", code: input.code },
    ...(input.files ?? []),
  ].map((file) => {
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
    }
  }

  for (const source of sources) {
    for (const node of source.jsx) {
      const className = stringAttribute(node, "className");
      if (className) issues.push(...responsiveUtilityIssues(className, source.filename));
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

  const byCode = (codes: VerifyPageIssue["code"][]) =>
    issues.filter((issue) => codes.includes(issue.code));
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
      passed: byCode(["UNUSED_IMPORT"]).length === 0,
      detail: byCode(["UNUSED_IMPORT"]).map((issue) => issue.message).join("; ") || "imports used",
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

interface UtilityGroup {
  breakpoint: string;
  family: string;
  values: Map<string, string[]>;
}

function responsiveUtilityIssues(className: string, file: string): VerifyPageIssue[] {
  const groups = new Map<string, UtilityGroup>();
  const displayByBreakpoint = new Map<string, string[]>();

  for (const token of className.split(/\s+/).filter(Boolean)) {
    const [breakpoint, utility] = splitUtility(token);
    const family = utilityFamily(utility);
    if (!family) continue;

    const key = `${breakpoint}:${family}`;
    const group = groups.get(key) ?? { breakpoint, family, values: new Map() };
    const values = group.values.get(utility) ?? [];
    values.push(token);
    group.values.set(utility, values);
    groups.set(key, group);

    if (family === "display") {
      const displays = displayByBreakpoint.get(breakpoint) ?? [];
      displays.push(token);
      displayByBreakpoint.set(breakpoint, displays);
    }
  }

  const issues: VerifyPageIssue[] = [];
  for (const group of groups.values()) {
    if (group.values.size > 1) {
      issues.push({
        code: "RESPONSIVE_CONFLICT",
        message: `${group.breakpoint} has conflicting ${group.family} utilities: ${[...group.values.values()]
          .flat()
          .join(", ")}`,
        file,
      });
    }
  }
  for (const [breakpoint, tokens] of displayByBreakpoint) {
    if (tokens.length > 1) {
      issues.push({
        code: "DUPLICATE_DISPLAY_UTILITY",
        message: `${breakpoint} contains more than one display utility: ${tokens.join(", ")}`,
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

function stringAttribute(node: ParsedJsxNode, name: string): string | undefined {
  const attribute = node.attributes.find(
    (candidate: ParsedAttribute) => candidate.name === name && candidate.kind === "string",
  );
  return typeof attribute?.value === "string" ? attribute.value : undefined;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
