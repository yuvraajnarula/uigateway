import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";
import { createGateway } from "@uigw/gateway";
import { detectProject } from "@uigw/profile";
import { callTool, type ToolOptions } from "@uigw/transports";
import { fixturesDir, loadGoldenSet, type GoldenItem, type GoldenSet } from "./golden";

export interface AgentEvalOptions {
  fixtures?: string;
  limit?: number;
}

export interface AgentEvalRecord {
  item_id: string;
  project: string;
  acceptable: string[];
  built: boolean;
  validation_ok: boolean;
  submitted: boolean;
  outcome: string | null;
  mapped_ids: string[];
  matched: boolean;
  /** Tool calls this item needed (build, then submit). Efficiency, not pass/fail. */
  tool_calls: number;
  errors: string[];
}

export interface AgentEvalReport {
  generated_at: string;
  total: number;
  positives: number;
  built: number;
  validated: number;
  submitted: number;
  mapped: number;
  mapped_rate: number;
  /** Rounds: total agent tool calls across the run, and the mean/max per item. */
  tool_calls_total: number;
  tool_calls_per_item: number;
  max_tool_calls: number;
  failures: string[];
  passed: boolean;
  records: AgentEvalRecord[];
}

interface BuildResult {
  ok: boolean;
  handoff?: Record<string, unknown>;
  validation?: {
    ok?: boolean;
    errors?: Array<{ code: string; message: string }>;
    design_errors?: Array<{ line: number; message: string }>;
    contradictions?: Array<{ detail: string }>;
  };
  error?: { code?: string; message?: string };
}

interface SubmitResult {
  ok: boolean;
  outcome?: string;
  error?: { code?: string; message?: string };
  state?: string;
  ownership_returned?: boolean;
  result?: {
    outcome: string;
    intents: Array<{
      status: string;
      mappings: Array<{ component_id: string }>;
      interpretation?: { missing_information?: string[] };
    }>;
    summary: { mapped: number; unmapped: number };
  };
}

/**
 * Exercise the same tool path an agent uses: build_handoff ->
 * validate_handoff -> submit_handoff. This is a contract/smoke eval, not a
 * matcher-quality eval; it fails when the agent-facing surface cannot produce a
 * valid, submittable handoff for the golden items.
 */
export async function runAgentEval(options: AgentEvalOptions = {}): Promise<AgentEvalReport> {
  const fixtures = options.fixtures ?? fixturesDir();
  const set = loadGoldenSet(fixtures);
  const items = options.limit ? set.items.slice(0, options.limit) : set.items;
  const runtimes = new Map<string, ToolOptions & { projectDir: string }>();
  const designs = new Map<string, string>();

  const runtimeFor = (name: string): ToolOptions & { projectDir: string } => {
    const existing = runtimes.get(name);
    if (existing) return existing;
    const projectDir = join(fixtures, "projects", name);
    const profile = detectProject(projectDir);
    const kb = buildKnowledgeBase({ adapters: createDefaultAdapters(), profile });
    const runtime = {
      gateway: createGateway({ kb, compile: "off" }),
      kb,
      kbVersion: kb.version,
      projectDir,
    };
    runtimes.set(name, runtime);
    return runtime;
  };

  const designFor = (item: GoldenItem): string => {
    const file = item.design_md_file ?? set.design_md_file;
    const cached = designs.get(file);
    if (cached !== undefined) return cached;
    const text = file === set.design_md_file ? set.design_md : readFileSync(join(fixtures, file), "utf8");
    designs.set(file, text);
    return text;
  };

  const records: AgentEvalRecord[] = [];
  const failures: string[] = [];

  for (const item of items) {
    const project = item.project ?? "greenfield-react";
    const runtime = runtimeFor(project);
    const errors: string[] = [];
    let built = false;
    let validationOk = false;
    let submitted = false;
    let outcome: string | null = null;
    let mappedIds: string[] = [];
    let handoff: Record<string, unknown> | undefined;
    let toolCalls = 0;

    try {
      toolCalls += 1;
      const builtResult = (await callTool(
        "build_handoff",
        {
          design_md: designFor(item),
          intents: [item.intent],
          project: { dir: runtime.projectDir },
          acceptance_criteria: [{ type: "all_intents_mapped" }],
        },
        runtime,
      )) as BuildResult;
      if (!builtResult.ok || !builtResult.handoff) {
        errors.push(
          `build_handoff: ${builtResult.error?.code ?? "ERROR"} ${builtResult.error?.message ?? "failed"}`,
        );
      } else {
        built = true;
        handoff = builtResult.handoff;
        const validation = builtResult.validation;
        validationOk = Boolean(validation?.ok);
        if (!validationOk) {
          const details = [
            ...(validation?.errors ?? []).map((error) => error.message),
            ...(validation?.design_errors ?? []).map(
              (error) => `Design MD line ${error.line}: ${error.message}`,
            ),
            ...(validation?.contradictions ?? []).map((contradiction) => contradiction.detail),
          ];
          errors.push(`validate_handoff: ${details.join("; ") || "not ok"}`);
        }
      }

      if (validationOk && handoff) {
        toolCalls += 1;
        const submittedResult = (await callTool(
          "submit_handoff",
          { handoff },
          runtime,
        )) as SubmitResult;
        // "Submitted" means the gateway processed the handoff and returned a
        // result; the outcome itself is recorded separately.
        submitted = Boolean(submittedResult.result);
        if (submittedResult.result) {
          outcome = submittedResult.result.outcome;
          mappedIds = submittedResult.result.intents.flatMap((intent) =>
            intent.mappings.map((mapping) => mapping.component_id),
          );
        } else {
          outcome = submittedResult.outcome ?? null;
          errors.push(
            `submit_handoff: ${submittedResult.error?.code ?? "ERROR"} ${submittedResult.error?.message ?? "failed"}`,
          );
        }
      }
    } catch (error) {
      errors.push(`tool error: ${(error as Error).message}`);
    }

    const matched =
      item.acceptable.length === 0
        ? mappedIds.length === 0
        : mappedIds.some((id) => item.acceptable.includes(id));

    records.push({
      item_id: item.item_id,
      project,
      acceptable: item.acceptable,
      built,
      validation_ok: validationOk,
      submitted,
      outcome,
      mapped_ids: mappedIds,
      matched,
      tool_calls: toolCalls,
      errors,
    });

    if (!built) failures.push(`${item.item_id} was not built`);
    else if (!validationOk) failures.push(`${item.item_id} did not validate`);
    else if (!submitted) failures.push(`${item.item_id} was not submitted`);
  }

  const positives = records.filter((record) => record.acceptable.length > 0);
  const mapped = positives.filter((record) => record.matched).length;
  const mappedRate = positives.length === 0 ? 1 : mapped / positives.length;
  if (mappedRate < 0.7) {
    failures.push(`mapped rate ${(mappedRate * 100).toFixed(1)}% is below 70%`);
  }

  return {
    generated_at: new Date().toISOString(),
    total: records.length,
    positives: positives.length,
    built: records.filter((record) => record.built).length,
    validated: records.filter((record) => record.validation_ok).length,
    submitted: records.filter((record) => record.submitted).length,
    mapped,
    mapped_rate: mappedRate,
    tool_calls_total: records.reduce((sum, record) => sum + record.tool_calls, 0),
    tool_calls_per_item:
      records.length === 0
        ? 0
        : Number(
            (
              records.reduce((sum, record) => sum + record.tool_calls, 0) / records.length
            ).toFixed(2),
          ),
    max_tool_calls: records.reduce((max, record) => Math.max(max, record.tool_calls), 0),
    failures,
    passed: failures.length === 0,
    records,
  };
}

export type { GoldenSet };
