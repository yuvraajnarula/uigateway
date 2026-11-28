import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";
import { compileDesignMd, describeDesign } from "@uigw/design-md";
import { detectProject } from "@uigw/profile";
import { verifyPage } from "@uigw/verifier";
import type { ModelCall } from "@uigw/matcher";
import { fixturesDir, loadGoldenSet, type GoldenItem } from "./golden";
import { computeTaskOutcomes, type TaskOutcomeRecord, type TaskOutcomeReport } from "./metrics";

export interface PlainAgentReport {
  arm: string;
  description: string;
  generated_at: string;
  n: number;
  outcomes: TaskOutcomeReport;
  records: Array<TaskOutcomeRecord & { code: string; issues: string[] }>;
  model_info: { provider: string; id: string } | null;
  notes: string[];
}

const KNOWN_MODULES: Record<string, string> = {
  mui: "@mui/material",
  chakra: "@chakra-ui/react",
  mantine: "@mantine/core",
  antd: "antd",
  bootstrap: "bootstrap",
  shadcn: "@/components/ui",
};

/**
 * The real competitor arm: the same model, the same project and a normal
 * read/write/tsc toolset, but no gateway. It writes one component file per
 * intent; the project's verifier then records task outcomes rather than just a
 * component id, so the benchmark answers "does the code work?".
 */
export async function runPlainAgentArm(
  callModel: ModelCall,
  options: {
    fixtures?: string;
    limit?: number;
    stride?: number;
    modelInfo?: { provider: string; id: string };
  } = {},
): Promise<PlainAgentReport> {
  const fixtures = options.fixtures ?? fixturesDir();
  const set = loadGoldenSet(fixtures);
  const items = options.limit
    ? set.items.slice(0, options.limit)
    : options.stride && options.stride > 1
      ? set.items.filter((_, index) => index % options.stride! === 0)
      : set.items;

  const designs = new Map<string, string>();
  const designFor = (item: GoldenItem): string => {
    const file = item.design_md_file ?? set.design_md_file;
    const cached = designs.get(file);
    if (cached !== undefined) return cached;
    const text = file === set.design_md_file ? set.design_md : readFileSync(join(fixtures, file), "utf8");
    designs.set(file, text);
    return text;
  };

  const records: PlainAgentReport["records"] = [];
  for (const item of items) {
    const project = item.project ?? "greenfield-react";
    const dir = join(fixtures, "projects", project);
    const profile = detectProject(dir);
    const kb = buildKnowledgeBase({ adapters: createDefaultAdapters(), profile });
    const designMd = designFor(item);
    const design = compileDesignMd(designMd);
    const allowed = allowedModules(profile.libraries.value.map((library) => library.id), design.preferred_libraries);

    const prompt = renderPlainAgentPrompt({
      designMd,
      designSummary: describeDesign(design),
      intent: item.intent,
      project,
      libraries: profile.libraries.value.map((library) => library.id),
      allowed,
    });
    const started = Date.now();
    const response = await callModel(prompt);
    const code = extractCode(response);
    const issues = verifyPage({ code, filename: "Component.tsx", compile: true }).issues;
    const wallMs = Date.now() - started;

    const modules = importModules(code);
    const predicted = predictedIds(kb, modules);
    const constrained = constraintFindings(code, design, modules);
    const librariesAllowed = modules.every(
      (module) => module.startsWith(".") || module.startsWith("@/") || module === "react" || allowed.has(module),
    );
    const a11y = issues.filter((issue) => issue.code === "MISSING_ALT" || issue.code === "UNLABELED_CONTROL" || issue.code === "MISSING_MAIN");
    const errors = issues.filter((issue) => issue.code !== "UNUSED_IMPORT" && issue.code !== "DUPLICATE_DISPLAY_UTILITY");
    const compileIssue = issues.find((issue) => issue.code === "COMPILE_ERROR");

    records.push({
      item_id: item.item_id,
      compiles: compileIssue ? false : issues.every((issue) => issue.code !== "SYNTAX_ERROR") ? true : false,
      lint_clean: errors.length === 0,
      a11y_clean: a11y.length === 0 && !errors.some((issue) => issue.code === "SYNTAX_ERROR"),
      constraints_ok: constrained.length === 0,
      libraries_allowed: librariesAllowed,
      tokens_matched: tokenMatch(code, designMd),
      tool_calls: 1,
      tokens: null,
      wall_ms: wallMs,
      predicted,
      acceptable: item.acceptable,
      code,
      issues: [...issues.map((issue) => `${issue.code}: ${issue.message}`), ...constrained],
    });
  }

  return {
    arm: "plain_agent_no_gateway",
    description:
      "Same model, same project and normal read/write/tsc toolset, no gateway; outcome measured by the project verifier",
    generated_at: new Date().toISOString(),
    n: records.length,
    outcomes: computeTaskOutcomes(records),
    records,
    model_info: options.modelInfo ?? null,
    notes: [
      "This arm is the competitor: it may import any installed library and write any code.",
      "compiles is the project verifier's TypeScript sandbox result; lint/a11y/constraints come from the same verifier.",
      "token_match means at least half of the Design MD token values sampled appear in the generated code.",
    ],
  };
}

function renderPlainAgentPrompt(input: {
  designMd: string;
  designSummary: string;
  intent: GoldenItem["intent"];
  project: string;
  libraries: string[];
  allowed: Set<string>;
}): string {
  return [
    "You are a coding agent working directly in a TypeScript UI project. You do NOT have UI Gateway.",
    `Project: ${input.project}`,
    `Installed UI libraries: ${input.libraries.join(", ") || "none"}`,
    `Allowed import modules: ${[...input.allowed].join(", ") || "the project's relative modules"}`,
    "",
    "Implement exactly one intent as a single React component file.",
    "Return only a fenced tsx code block, no commentary.",
    "Use real imports and props for the installed library; do not invent packages.",
    "",
    "DESIGN MD:",
    input.designMd,
    "",
    "DESIGN SUMMARY:",
    input.designSummary,
    "",
    "INTENT:",
    JSON.stringify(input.intent, null, 2),
  ].join("\n");
}

function allowedModules(libraries: string[], preferred: string[]): Set<string> {
  const out = new Set<string>(["react"]);
  for (const library of [...libraries, ...preferred]) {
    const module = KNOWN_MODULES[library];
    if (module) out.add(module);
  }
  return out;
}

export function extractCode(response: string): string {
  // Models label fences as typescript/javascript as often as tsx/ts. The label
  // is metadata; compiling the fence markers themselves is not a model error.
  const fenced = /```(?:tsx|ts|jsx|js|typescript|javascript)?\s*\n([\s\S]*?)```/i.exec(response);
  return (fenced?.[1] ?? response).trim();
}

function importModules(code: string): string[] {
  const modules: string[] = [];
  for (const match of code.matchAll(/(?:from\s+|import\s*\()\s*["']([^"']+)["']/g)) {
    if (match[1]) modules.push(match[1]);
  }
  return [...new Set(modules)];
}

function predictedIds(
  kb: ReturnType<typeof buildKnowledgeBase>,
  modules: string[],
): string[] {
  const details: string[] = [];
  for (const match of modules) details.push(match);
  const ids: string[] = [];
  for (const entry of kb.entries) {
    for (const spec of entry.imports) {
      if (details.includes(spec.module)) {
        ids.push(entry.component_id);
        break;
      }
    }
  }
  return [...new Set(ids)];
}

function constraintFindings(
  code: string,
  design: ReturnType<typeof compileDesignMd>,
  modules: string[],
): string[] {
  const findings: string[] = [];
  for (const entry of design.hard) {
    if (entry.constraint.kind === "forbid_library") {
      const library = entry.constraint.library;
      const module = KNOWN_MODULES[library];
      if (module && modules.includes(module)) findings.push(`FORBIDDEN_LIBRARY: ${library}`);
    }
    if (entry.constraint.kind === "forbid_pattern") {
      const patterns: Record<string, RegExp> = {
        gradient: /gradient\(/,
        "inline-style": /style=\{\{/,
        "arbitrary-tailwind": /\[[^\]]+\]/,
        important: /![a-z-]/,
        animation: /animate-(spin|ping|pulse|bounce)/,
        shadow: /shadow-(sm|md|lg|xl)/,
      };
      const rule = patterns[entry.constraint.pattern];
      if (rule?.test(code)) findings.push(`FORBIDDEN_PATTERN: ${entry.constraint.pattern}`);
    }
  }
  return findings;
}

function tokenMatch(code: string, designMd: string): boolean | null {
  const tokens = [...designMd.matchAll(/^-\s+([a-z]+[.\w-]*):\s+(.+)$/gm)]
    .map((match) => match[2]?.trim())
    .filter((value): value is string => Boolean(value) && !/^(light|dark)$/.test(value!));
  if (tokens.length === 0) return null;
  const sample = tokens.slice(0, 5);
  const used = sample.filter((value) => code.includes(value));
  return used.length >= Math.ceil(sample.length / 2);
}
