import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { extname, join, resolve } from "node:path";
import { compileDesignMd, type CompiledDesign } from "@uigw/design-md";
import { verifyPage, type VerifyPageIssue } from "@uigw/verifier";

export interface CheckOptions {
  paths: string[];
  projectDir: string;
  designPath?: string;
  compile?: boolean;
  maxFiles?: number;
}

export interface CheckFinding {
  file: string;
  line?: number;
  code: string;
  message: string;
  severity: "error" | "warning";
}

export interface CheckResult {
  ok: boolean;
  checked: string[];
  findings: CheckFinding[];
  design_path: string | null;
  summary: { errors: number; warnings: number };
}

const SOURCE_EXTENSIONS = new Set([".tsx", ".ts", ".jsx", ".js", ".vue", ".svelte"]);

/**
 * Check existing project files, not only gateway output. Runs the page checks
 * and the Design MD hard constraints, and prints file/line findings. Read-only.
 */
export function checkFiles(options: CheckOptions): CheckResult {
  const root = resolve(options.projectDir);
  const searchRoots = [
    root,
    ...options.paths
      .map((path) => resolve(root, path))
      .filter((path) => existsSync(path) && statSync(path).isDirectory()),
  ];
  const designPath = options.designPath
    ? resolve(root, options.designPath)
    : searchRoots
        .flatMap((dir) => ["DESIGN.md", "design.md", "docs/DESIGN.md"].map((name) => join(dir, name)))
        .find((path) => existsSync(path));
  const design = designPath ? compileDesignMd(readFileSync(designPath, "utf8")) : undefined;
  const modules = design ? forbiddenModules(design) : new Map<string, string>();

  const files = expandPaths(options.paths.map((path) => resolve(root, path)), options.maxFiles ?? 500);
  const findings: CheckFinding[] = [];
  for (const file of files) {
    const relative = file.slice(root.length + 1).replace(/\\/g, "/");
    const code = readFileSync(file, "utf8");
    if (/\.(tsx|jsx|ts|js)$/.test(file)) {
      const result = verifyPage({
        code,
        filename: relative,
        ...(options.compile ? { compile: true } : {}),
      });
      for (const issue of result.issues) {
        findings.push(toFinding(relative, issue, code));
      }
    }
    if (design) findings.push(...designFindings(relative, code, design, modules));
  }

  const errors = findings.filter((finding) => finding.severity === "error").length;
  const warnings = findings.length - errors;
  return {
    ok: errors === 0,
    checked: files.map((file) => file.slice(root.length + 1).replace(/\\/g, "/")),
    findings,
    design_path: designPath ? designPath.slice(root.length + 1).replace(/\\/g, "/") : null,
    summary: { errors, warnings },
  };
}

function toFinding(file: string, issue: VerifyPageIssue, code: string): CheckFinding {
  return {
    file: issue.file ?? file,
    ...(issue.line !== undefined
      ? { line: issue.line }
      : (() => {
          const line = lineOf(code, issue.message);
          return line ? { line } : {};
        })()),
    code: issue.code,
    message: issue.message,
    severity:
      issue.code === "UNUSED_IMPORT" || issue.code === "DUPLICATE_DISPLAY_UTILITY"
        ? "warning"
        : "error",
  };
}

function designFindings(
  file: string,
  code: string,
  design: CompiledDesign,
  modules: Map<string, string>,
): CheckFinding[] {
  const findings: CheckFinding[] = [];
  for (const entry of design.hard) {
    const constraint = entry.constraint;
    if (constraint.kind === "forbid_library") {
      for (const spec of importModules(code)) {
        if (modules.get(spec) === constraint.library) {
          findings.push({
            file,
            line: lineOf(code, spec) ?? undefined,
            code: "FORBIDDEN_LIBRARY",
            message: `imports "${spec}" but the Design MD forbids library "${constraint.library}"`,
            severity: "error",
          });
        }
      }
      continue;
    }
    if (constraint.kind === "forbid_pattern") {
      const match = patternMatch(constraint.pattern, code);
      if (match) {
        findings.push({
          file,
          line: match.line,
          code: "FORBIDDEN_PATTERN",
          message: `uses forbidden pattern "${constraint.pattern}" (${match.text})`,
          severity: "error",
        });
      }
      continue;
    }
    if (constraint.kind === "max_new_dependencies") {
      const external = [
        ...new Set(
          importModules(code).filter(
            (spec) => !spec.startsWith(".") && !spec.startsWith("@/") && spec !== "react",
          ),
        ),
      ];
      if (external.length > constraint.value) {
        findings.push({
          file,
          code: "MAX_NEW_DEPENDENCIES",
          message: `imports ${external.length} external modules but the Design MD allows ${constraint.value}`,
          severity: "warning",
        });
      }
    }
  }
  return findings;
}

function forbiddenModules(design: CompiledDesign): Map<string, string> {
  const map = new Map<string, string>();
  const known: Record<string, string[]> = {
    mui: ["@mui/material"],
    chakra: ["@chakra-ui/react"],
    mantine: ["@mantine/core"],
    antd: ["antd"],
    bootstrap: ["bootstrap", "react-bootstrap"],
    radix: ["@radix-ui/react-dialog"],
    daisyui: ["daisyui"],
  };
  const forbidden = design.hard
    .filter((entry) => entry.constraint.kind === "forbid_library")
    .map((entry) => (entry.constraint as { kind: "forbid_library"; library: string }).library);
  for (const library of forbidden) {
    for (const module of known[library] ?? [library]) map.set(module, library);
  }
  return map;
}

function patternMatch(
  pattern: string,
  code: string,
): { line: number; text: string } | undefined {
  const rules: Record<string, RegExp> = {
    gradient: /bg-gradient-|linear-gradient\(|radial-gradient\(/,
    "inline-style": /style=\{\{/,
    "arbitrary-tailwind": /className="[^"]*\b[a-z-]+-\[[^\]]+\]/,
    important: /className="[^"]*![a-z-]/,
    animation: /animate-(spin|ping|pulse|bounce)|@keyframes/,
    shadow: /shadow-(sm|md|lg|xl|2xl)/,
  };
  const rule = rules[pattern];
  if (!rule) return undefined;
  const match = rule.exec(code);
  if (!match) return undefined;
  return { line: lineOf(code, match[0]) ?? 1, text: match[0].slice(0, 60) };
}

function importModules(code: string): string[] {
  const modules: string[] = [];
  for (const match of code.matchAll(/(?:from\s+|import\s*\()\s*["']([^"']+)["']/g)) {
    if (match[1]) modules.push(match[1]);
  }
  return modules;
}

function lineOf(code: string, needle: string): number | undefined {
  const index = code.indexOf(needle);
  if (index < 0) return undefined;
  return code.slice(0, index).split("\n").length;
}

function expandPaths(paths: string[], maxFiles: number): string[] {
  const found: string[] = [];
  const visit = (path: string): void => {
    if (found.length >= maxFiles) return;
    if (!existsSync(path)) return;
    const stats = statSync(path);
    if (stats.isDirectory()) {
      for (const entry of readdirSync(path).sort()) {
        if (entry === "node_modules" || entry === "dist" || entry.startsWith(".")) continue;
        visit(join(path, entry));
      }
      return;
    }
    if (SOURCE_EXTENSIONS.has(extname(path))) found.push(path);
  };
  for (const path of paths) visit(path);
  return found;
}
