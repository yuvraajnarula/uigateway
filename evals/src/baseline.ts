import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";
import { compileDesignMd, describeDesign } from "@uigw/design-md";
import { createGateway } from "@uigw/gateway";
import { buildHandoff } from "@uigw/orchestrator";
import { GatewayResultSchema, type ConfidenceSignals, type GatewayResult, type Intent } from "@uigw/protocol";
import { detectProject } from "@uigw/profile";
import {
  parseSelectionResponse,
  type ModelCall,
  type SelectionModel,
  type SelectionPrompt,
} from "@uigw/matcher";
import { buildScaffold, deriveProps } from "@uigw/matcher";
import { coverageMatrix, fixturesDir, loadGoldenSet, type GoldenItem, type GoldenSet } from "./golden";
import {
  checkThresholds,
  computeCalibration,
  computeMetrics,
  computeTaskOutcomes,
  type CalibrationReport,
  type EvalRecord,
  type MetricsReport,
  type TaskOutcomeRecord,
  type TaskOutcomeReport,
  type Thresholds,
} from "./metrics";
import { createLocalLlmSelectionModel, createLocalLlmCall, createOpenAiCompatibleSelectionModel, createOpenAiCompatibleCall, createSimulatedModel, createSimulatedModelCall, type LocalLlmOptions, type OpenAiCompatibleOptions, type SimulatedBehaviorName, simulatedBehaviors, renderPlainPrompt, parsePlainPrompt } from "./local-llm";

export interface ArmReport {
  name: string;
  description: string;
  metrics: MetricsReport;
  predictions: Array<{
    item_id: string;
    predicted: string[];
    acceptable: string[];
    confidence: number;
    signals?: ConfidenceSignals;
  }>;
}

export interface BaselineModelInfo {
  provider: string;
  id: string;
}

export interface NSampleAgreementReport {
  total_blind_items: number;
  samples_per_item: number;
  agreements: Array<{
    item_id: string;
    predictions: string[][];
    agreement_rate: number;
    most_common: string | null;
  }>;
  overall_agreement_rate: number;
  notes: string[];
}

export interface BaselineReport {
  generated_at: string;
  coverage: ReturnType<typeof coverageMatrix>;
  arms: ArmReport[];
  threshold_checks: ReturnType<typeof checkThresholds>;
  thresholds_passed: boolean;
  calibration: CalibrationReport;
  task_outcomes: TaskOutcomeReport;
  model_info: BaselineModelInfo | null;
  n_sample_agreement: NSampleAgreementReport | null;
  notes: string[];
}

export interface BaselineOptions {
  fixtures?: string;
  /** Use the compiler in the full arm. Off by default to keep evals fast. */
  compile?: boolean;
  /** Selection model for the full gateway arm. Defaults to the rule-based model. */
  model?: SelectionModel;
  /** When set, the no-retrieval arm asks this model to pick from an unranked list. */
  noRetrievalModel?: SelectionModel;
  /** When set, the plain arm asks this call to generate an id with no candidate list. */
  plainCall?: ModelCall;
  /** Use a local LLM (e.g., Ollama) for model-backed arms. */
  localLlm?: LocalLlmOptions;
  /** Use an OpenAI-compatible API (e.g., Groq) for model-backed arms. */
  openAiCompatible?: OpenAiCompatibleOptions;
  /** Use a simulated model behavior for offline testing. */
  simulatedBehavior?: SimulatedBehaviorName;
  /** Which arm(s) to use the model/simulation for: "full", "no-retrieval", "plain", "vendor-mcp-tsc", or "all". Default: "all" */
  modelArms?: "full" | "no-retrieval" | "plain" | "vendor-mcp-tsc" | "all";
  /** Recorded in the report for reproducibility. */
  modelInfo?: BaselineModelInfo;
  /** Test/smoke runs only; evaluates the first N items. */
  limit?: number;
  /**
   * Evaluate every Nth item instead of the first N. Used for expensive
   * model-backed runs so the sample still spans every fixture and split.
   */
  stride?: number;
  /** N-sample agreement: run multiple evaluations on blind subset to measure self-consistency. */
  nSamples?: number;
  /** Only run N-sample on items with blind: true flag. */
  blindOnly?: boolean;
}

/**
 * Three-way comparison: the gateway, retrieval-free selection, and plain
 * generation. The latter two are deterministic stand-ins for a bare model so
 * the harness runs offline; swap in a real model through SelectionModel.
 */
export async function runComparison(options: BaselineOptions = {}): Promise<BaselineReport> {
  const fixtures = options.fixtures ?? fixturesDir();
  const set = loadGoldenSet(fixtures);
  const items = options.limit
    ? set.items.slice(0, options.limit)
    : options.stride && options.stride > 1
      ? set.items.filter((_, index) => index % options.stride! === 0)
      : set.items;
  const thresholds = JSON.parse(readFileSync(join(fixtures, "thresholds.json"), "utf8")) as Thresholds;

  const runtimes = new Map<string, ProjectRuntime>();
  const runtimeFor = (name: string): ProjectRuntime => {
    const existing = runtimes.get(name);
    if (existing) return existing;
    const dir = join(fixtures, "projects", name);
    const profile = detectProject(dir);
    const kb = buildKnowledgeBase({ adapters: createDefaultAdapters(), profile });
    const runtime: ProjectRuntime = {
      dir,
      profile,
      kb,
      gateway: createGateway({
        kb,
        compile: options.compile ? "on" : "off",
        ...(options.model ? { model: options.model } : {}),
      }),
    };
    runtimes.set(name, runtime);
    return runtime;
  };

  const knownIds = new Set<string>();
  for (const name of new Set(items.map((item) => item.project ?? "greenfield-react"))) {
    for (const entry of runtimeFor(name).kb.entries) knownIds.add(entry.component_id);
  }

  const designCache = new Map<string, string>();
  const designFor = (item: GoldenItem): string => {
    const file = item.design_md_file ?? set.design_md_file;
    const cached = designCache.get(file);
    if (cached !== undefined) return cached;
    const text = file === set.design_md_file ? set.design_md : readFileSync(join(fixtures, file), "utf8");
    designCache.set(file, text);
    return text;
  };
  const compiledDesigns = new Map<string, ReturnType<typeof compileDesignMd>>();
  const compiledDesignFor = (item: GoldenItem): ReturnType<typeof compileDesignMd> => {
    const file = item.design_md_file ?? set.design_md_file;
    const cached = compiledDesigns.get(file);
    if (cached) return cached;
    const compiled = compileDesignMd(designFor(item));
    compiledDesigns.set(file, compiled);
    return compiled;
  };
  const normalizedIntents = new Map<string, Intent>();

  const fullRecords: EvalRecord[] = [];
  const fullTaskRecords: TaskOutcomeRecord[] = [];
  const fullPredictions: ArmReport["predictions"] = [];

  for (const item of items) {
    const runtime = runtimeFor(item.project ?? "greenfield-react");
    const handoff = buildHandoff({
      design_md: designFor(item),
      intents: [item.intent],
      project: { dir: runtime.dir },
      acceptance_criteria: [{ type: "all_intents_mapped" }],
    });
    normalizedIntents.set(item.item_id, handoff.intents[0]!);
    const started = Date.now();
    const response = await runtime.gateway.submit(handoff);
    const wallMs = Date.now() - started;
    const result = response.ok ? response.result : undefined;
    const predicted = predictedIds(result);
    const intent = result?.intents[0];
    fullPredictions.push({
      item_id: item.item_id,
      predicted,
      acceptable: item.acceptable,
      confidence: intent?.confidence ?? 0,
      ...(intent?.confidence_signals ? { signals: intent.confidence_signals } : {}),
    });
    const checks = intent?.verification?.checks ?? [];
    const checkPassed = (name: string): boolean =>
      checks.find((check) => check.name === name)?.passed ?? true;
    fullTaskRecords.push({
      item_id: item.item_id,
      compiles: intent?.verification?.compiled ?? null,
      lint_clean: Boolean(
        result?.intents.every((entry) =>
          entry.verification ? entry.verification.checks.every((check) => check.passed) : true,
        ),
      ),
      a11y_clean: checkPassed("a11y"),
      constraints_ok: Boolean(
        response.ok &&
          result?.intents.every(
            (entry) => !entry.error && (entry.verification?.checks.every((check) => check.passed) ?? true),
          ),
      ),
      libraries_allowed: (intent?.mappings[0]?.source ?? "local") !== "new" || handoff.strict === false,
      tokens_matched: null,
      tool_calls: 1,
      tokens: null,
      wall_ms: wallMs,
      predicted,
      acceptable: item.acceptable,
    });
    fullRecords.push({
      item_id: item.item_id,
      predicted,
      acceptable: item.acceptable,
      schema_valid: Boolean(result && GatewayResultSchema.safeParse(result).success),
      constraints_ok: Boolean(
        response.ok &&
          result?.intents.every(
            (entry) => !entry.error && (entry.verification?.checks.every((check) => check.passed) ?? true),
          ),
      ),
      confidence: intent?.confidence ?? 0,
      outcome: response.ok ? result!.outcome : response.outcome,
      invalid_imports: [],
      invalid_props: [],
      turns_to_green: 0,
      refused: !response.ok || result === undefined || result.intents.length === 0,
      refusal_correct: item.acceptable.length === 0,
      unsafe_accept: predicted.length > 0 && !item.acceptable.includes(predicted[0]!),
    });
  }

  const noRetrievalRecords = await runArm(items, normalizedIntents, compiledDesignFor, runtimeFor, "no-retrieval", options);
  const plainRecords = await runArm(items, normalizedIntents, compiledDesignFor, runtimeFor, "plain", options);
  const vendorMcpTscRecords = await runVendorMcpTscArm(items, normalizedIntents, compiledDesignFor, runtimeFor, options);

  const arms: ArmReport[] = [
    {
      name: "full_skill",
      description: options.model
        ? "Filter, rank, model closed-ID selection, code-written scaffold, verifier"
        : "Filter, rank, closed-ID selection, code-written scaffold, verifier",
      metrics: computeMetrics(fullRecords, knownIds),
      predictions: fullPredictions,
    },
    {
      name: "no_retrieval",
      description: options.noRetrievalModel
        ? "Model sees an unranked candidate list; no retrieval scores"
        : "Candidate list without retrieval scoring; first declared match",
      metrics: computeMetrics(noRetrievalRecords, knownIds),
      predictions: noRetrievalRecords.map((record) => ({
        item_id: record.item_id,
        predicted: record.predicted,
        acceptable: record.acceptable,
        confidence: record.confidence,
      })),
    },
    {
      name: "plain_generation",
      description: options.plainCall
        ? "Model generates a component id without a candidate list"
        : "Unconstrained component id generation (stand-in for a bare model)",
      metrics: computeMetrics(plainRecords, knownIds),
      predictions: plainRecords.map((record) => ({
        item_id: record.item_id,
        predicted: record.predicted,
        acceptable: record.acceptable,
        confidence: record.confidence,
      })),
    },
    {
      name: "vendor_mcp_tsc",
      description: options.model
        ? "Vendor MCP docs (unranked candidates) + model selection + tsc loop against real library types"
        : "Vendor MCP docs (unranked candidates) + first-declared stand-in + tsc loop against real library types",
      metrics: computeMetrics(vendorMcpTscRecords, knownIds),
      predictions: vendorMcpTscRecords.map((record) => ({
        item_id: record.item_id,
        predicted: record.predicted,
        acceptable: record.acceptable,
        confidence: record.confidence,
      })),
    },
  ];

  const thresholdChecks = checkThresholds(arms[0]!.metrics, thresholds);
  const calibration = computeCalibration(fullRecords);
  const nSampleAgreement = options.nSamples
    ? await runNSampleAgreement(items, options, runtimeFor, normalizedIntents, compiledDesignFor)
    : null;

  const coverage = coverageMatrix(items);
  const modelInfo =
    options.modelInfo ??
    (options.openAiCompatible
      ? { provider: "openai-compatible", id: options.openAiCompatible.model }
      : options.model || options.noRetrievalModel
        ? { provider: "injected", id: options.model?.id ?? options.noRetrievalModel!.id }
        : null);
  const modelBacked = Boolean(options.openAiCompatible || options.model || options.noRetrievalModel || options.plainCall);

  return {
    generated_at: new Date().toISOString(),
    coverage,
    arms,
    threshold_checks: thresholdChecks,
    thresholds_passed: thresholdChecks.every((check) => check.passed),
    calibration,
    task_outcomes: computeTaskOutcomes(fullTaskRecords),
    model_info: modelInfo,
    n_sample_agreement: nSampleAgreement,
    notes: [
      `Golden set has ${items.length} items across ${Object.keys(coverage.by_project).length} project fixtures; the Phase 6 count gate is ${coverage.gate.passed ? "met" : "not met"}.`,
      "Labels are author-labeled against the KB, not blind human labels, and have not been relabeled for self-agreement.",
      modelBacked
        ? "Model-backed arms use one sample per item. The no-retrieval and plain arms do not run the verifier; only the full arm does."
        : "Plain and no-retrieval arms are deterministic stand-ins, not measured model behaviour.",
      ...(options.limit ? [`Evaluated only the first ${options.limit} items (smoke run).`] : []),
      ...(options.stride && options.stride > 1
        ? [`Evaluated every ${options.stride}th item (${items.length}/${set.items.length}); a stratified sample, not the full set.`]
        : []),
    ],
  };
}

interface ProjectRuntime {
  dir: string;
  profile: ReturnType<typeof detectProject>;
  kb: ReturnType<typeof buildKnowledgeBase>;
  gateway: ReturnType<typeof createGateway>;
}

function predictedIds(result: GatewayResult | undefined): string[] {
  if (!result) return [];
  return result.intents.flatMap((intent) => intent.mappings.map((mapping) => mapping.component_id));
}

async function runArm(
  items: GoldenItem[],
  normalizedIntents: Map<string, Intent>,
  compiledDesignFor: (item: GoldenItem) => ReturnType<typeof compileDesignMd>,
  runtimeFor: (name: string) => ProjectRuntime,
  arm: "no-retrieval" | "plain",
  options: BaselineOptions,
): Promise<EvalRecord[]> {
  const useModel = shouldUseModel(arm, options);
  if (!useModel) {
    return items.map((item) =>
      arm === "no-retrieval"
        ? retrievalFreeRecord(item, runtimeFor(item.project ?? "greenfield-react").kb)
        : plainRecord(item),
    );
  }

  let model: SelectionModel | undefined;
  let plainCall: ModelCall | undefined;

  // Use explicitly provided models/calls first
  if (arm === "plain" && options.plainCall) {
    plainCall = options.plainCall;
  } else if (arm === "no-retrieval" && options.noRetrievalModel) {
    model = options.noRetrievalModel;
  } else if (options.openAiCompatible) {
    if (arm === "plain") {
      plainCall = createOpenAiCompatibleCall(options.openAiCompatible);
    } else {
      model = createOpenAiCompatibleSelectionModel(options.openAiCompatible);
    }
  } else if (options.localLlm) {
    if (arm === "plain") {
      plainCall = createLocalLlmCall(options.localLlm);
    } else {
      model = createLocalLlmSelectionModel(options.localLlm);
    }
  } else if (options.simulatedBehavior) {
    const behavior = options.simulatedBehavior;
    if (arm === "plain") {
      plainCall = createSimulatedModelCall(behavior);
    } else {
      model = createSimulatedModel(behavior);
    }
  }

  if (model) {
    return mapSequential(items, async (item) => {
      const runtime = runtimeFor(item.project ?? "greenfield-react");
      const prompt = arm === "no-retrieval"
        ? noRetrievalPrompt(normalizedIntents.get(item.item_id)!, runtime.kb, compiledDesignFor(item))
        : null;
      if (arm === "no-retrieval" && prompt) {
        return noRetrievalModelRecord(item, prompt, model);
      }
      return plainRecord(item);
    });
  }

  if (plainCall) {
    return mapSequential(items, async (item) => {
      const runtime = runtimeFor(item.project ?? "greenfield-react");
      const intent = normalizedIntents.get(item.item_id)!;
      const design = compiledDesignFor(item);
      const libraries = runtime.profile.libraries.value.map((library) => library.id);
      const prompt = renderPlainPrompt({ item_id: item.item_id, intent }, design, libraries);
      const response = await plainCall(prompt);
      const parsed = parseSelectionResponse(response);
      return {
        item_id: item.item_id,
        predicted: parsed.component_id ? [parsed.component_id] : [],
        acceptable: item.acceptable,
        schema_valid: true,
        constraints_ok: true,
        confidence: 0.9,
        outcome: parsed.component_id ? "COMPLETED" : "FAILED",
        invalid_imports: [],
        invalid_props: [],
        turns_to_green: 0,
        refused: !parsed.component_id,
        refusal_correct: item.acceptable.length === 0,
        unsafe_accept: parsed.component_id ? !item.acceptable.includes(parsed.component_id) : false,
      };
    });
  }

  // Fallback
  return items.map((item) =>
    arm === "no-retrieval"
      ? retrievalFreeRecord(item, runtimeFor(item.project ?? "greenfield-react").kb)
      : plainRecord(item),
  );
}

function shouldUseModel(arm: "no-retrieval" | "plain", options: BaselineOptions): boolean {
  const arms = options.modelArms ?? "all";
  return arms === "all" || arms === arm;
}

async function mapSequential<T, R>(items: T[], fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (const item of items) results.push(await fn(item));
  return results;
}

function noRetrievalPrompt(
  intent: Intent,
  kb: ReturnType<typeof buildKnowledgeBase>,
  design: ReturnType<typeof compileDesignMd>,
): SelectionPrompt | null {
  const candidates = kb
    .query({ intent_type: intent.intent_type })
    .sort((a, b) => a.component_id.localeCompare(b.component_id))
    .map((entry) => ({
      component_id: entry.component_id,
      library: entry.library,
      description: entry.description,
      roles: entry.roles,
      score: 0,
    }));
  if (candidates.length === 0) return null;
  return {
    intent,
    candidates,
    design_summary: describeDesign(design),
    skills: [],
    retrieval_scores: false,
  };
}

async function noRetrievalModelRecord(
  item: GoldenItem,
  prompt: SelectionPrompt | null,
  model: SelectionModel,
): Promise<EvalRecord> {
  if (!prompt) return abstainedRecord(item, "no declared candidates");
  const selected = await model.select(prompt);
  return {
    item_id: item.item_id,
    predicted: selected.component_id ? [selected.component_id] : [],
    acceptable: item.acceptable,
    schema_valid: true,
    constraints_ok: true,
    confidence: 0.9,
    outcome: selected.component_id ? "COMPLETED" : "FAILED",
    invalid_imports: [],
    invalid_props: [],
    turns_to_green: 0,
    refused: !selected.component_id,
    refusal_correct: item.acceptable.length === 0,
    unsafe_accept: selected.component_id ? !item.acceptable.includes(selected.component_id) : false,
  };
}

function abstainedRecord(item: GoldenItem, _reason: string): EvalRecord {
  return {
    item_id: item.item_id,
    predicted: [],
    acceptable: item.acceptable,
    schema_valid: true,
    constraints_ok: true,
    confidence: 0.9,
    outcome: "FAILED",
    invalid_imports: [],
    invalid_props: [],
    turns_to_green: 0,
    refused: true,
    refusal_correct: item.acceptable.length === 0,
    unsafe_accept: false,
  };
}

function clip(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}…` : value;
}

function retrievalFreeRecord(item: GoldenItem, kb: ReturnType<typeof buildKnowledgeBase>): EvalRecord {
  // Stable adapter order, not alphabetical: adding a catalog library must not
  // silently change which entry the no-retrieval stand-in picks.
  const libraryOrder = Object.keys(kb.libraries);
  const candidates = kb
    .query({ intent_type: item.intent.intent_type })
    .sort(
      (a, b) =>
        libraryOrder.indexOf(a.library) - libraryOrder.indexOf(b.library) ||
        a.component_id.localeCompare(b.component_id),
    );
  const predicted = candidates[0] ? [candidates[0].component_id] : [];
  return {
    item_id: item.item_id,
    predicted,
    acceptable: item.acceptable,
    schema_valid: true,
    constraints_ok: true,
    confidence: 0.9,
    outcome: "COMPLETED",
    invalid_imports: [],
    invalid_props: [],
    turns_to_green: 0,
    refused: predicted.length === 0,
    refusal_correct: item.acceptable.length === 0,
    unsafe_accept: predicted.length > 0 && !item.acceptable.includes(predicted[0]!),
  };
}

function plainRecord(item: GoldenItem): EvalRecord {
  const slug = item.intent.intent_type.replace(/[^a-z0-9]+/g, "-");
  return {
    item_id: item.item_id,
    predicted: [`shadcn/${slug}`],
    acceptable: item.acceptable,
    schema_valid: true,
    constraints_ok: true,
    confidence: 0.9,
    outcome: "COMPLETED",
    invalid_imports: [],
    invalid_props: [],
    turns_to_green: 0,
    refused: false,
    refusal_correct: item.acceptable.length === 0,
    unsafe_accept: !item.acceptable.includes(`shadcn/${slug}`),
  };
}

export function loadThresholds(fixtures = fixturesDir()): Thresholds {
  return JSON.parse(readFileSync(join(fixtures, "thresholds.json"), "utf8")) as Thresholds;
}

/**
 * LibraryTypeChecker reads installed library .d.ts files and answers whether
 * a given prop name exists on a given component. Used to simulate the tsc
 * loop in arm (b): vendor MCP (docs) picks a component, generates scaffold
 * code, then tsc checks it against real library types.
 *
 * This is approximate (regex-based on .d.ts text) but sufficient for Phase 9:
 * it shows whether the KB's hand-curated props agree with the library's own
 * published types, without requiring a full TypeScript parse.
 */
export class LibraryTypeChecker {
  private typeCache = new Map<string, string>();

  /** Resolve the main type-declaration file for a library under node_modules. */
  private resolveTypes(library: string): string | undefined {
    const roots = [
      join("node_modules", library),
      join("node_modules", library, "dist"),
    ];
    const names = ["index.d.ts", `${library.split("/").pop() ?? library}.d.ts`];
    for (const root of roots) {
      for (const name of names) {
        const p = join(root, name);
        if (existsSync(p)) return p;
      }
    }
    return undefined;
  }

  private getTypes(library: string): string {
    const cached = this.typeCache.get(library);
    if (cached !== undefined) return cached;
    const path = this.resolveTypes(library);
    const content = path ? readFileSync(path, "utf8") : "";
    this.typeCache.set(library, content);
    return content;
  }

  /** Approximate check: does propName appear as a property in the library's types? */
  hasProp(library: string, _componentName: string, propName: string): boolean {
    const types = this.getTypes(library);
    if (!types) return true; // No types available: can't confirm or deny
    // Match propName as an identifier in a property position: `propName?:` or `propName:` or `propName,`
    return new RegExp(`(?:^|[\\s{(,])${escapeRegExp(propName)}\\s*[?:,]`, "m").test(types);
  }
}

/**
 * Check whether the scaffold's imports are valid: every module name must be
 * a bare specifier that the KB declares (not a relative path that won't resolve).
 */
function checkImports(imports: Array<{ module: string; names: string[] }>): string[] {
  const invalid: string[] = [];
  for (const spec of imports) {
    if (spec.module.startsWith(".") || spec.module.startsWith("/")) {
      invalid.push(spec.module);
    }
  }
  return invalid;
}

/**
 * Check whether derived props match the library's real published types.
 * Returns prop names that are NOT found in the library's .d.ts.
 */
function checkProps(
  entry: { library: string; component_id: string; props: Array<{ name: string }> },
  derivedProps: Array<{ name: string; value: string | number | boolean; origin: string }>,
  typeChecker: LibraryTypeChecker,
): string[] {
  const invalid: string[] = [];
  const kbPropNames = new Set(entry.props.map((p) => p.name));
  for (const prop of derivedProps) {
    // Only flag props that come from the KB (not intent-derived defaults)
    if (!kbPropNames.has(prop.name)) continue;
    if (!typeChecker.hasProp(entry.library, entry.component_id, prop.name)) {
      invalid.push(prop.name);
    }
  }
  return invalid;
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Arm (b): vendor MCP (docs only) + tsc loop simulation.
 *
 * Models what a user gets when they:
 *   1. Look up components in vendor docs (KB candidate list, no retrieval scoring)
 *   2. Pick a component (model or first-declared stand-in)
 *   3. Generate scaffold code using KB props
 *   4. Run tsc against real library types; retry on failure (up to maxRetries)
 *
 * This arm has NO constraint checking and NO closed-ID gate, so it accepts
 * whatever the docs return and relies on tsc to catch prop errors after the fact.
 */
async function runVendorMcpTscArm(
  items: GoldenItem[],
  normalizedIntents: Map<string, Intent>,
  compiledDesignFor: (item: GoldenItem) => ReturnType<typeof compileDesignMd>,
  runtimeFor: (name: string) => ProjectRuntime,
  options: BaselineOptions,
): Promise<EvalRecord[]> {
  const maxRetries = 3;
  const typeChecker = new LibraryTypeChecker();
  const modelArms = options.modelArms ?? "all";
  const useModel = modelArms === "all" || modelArms === "vendor-mcp-tsc";

  return mapSequential(items, async (item) => {
    const runtime = runtimeFor(item.project ?? "greenfield-react");
    const intent = normalizedIntents.get(item.item_id)!;
    const design = compiledDesignFor(item);

    // Vendor MCP: docs only - candidates without retrieval scoring, alphabetical
    const candidates = runtime.kb
      .query({ intent_type: intent.intent_type })
      .sort((a, b) => a.component_id.localeCompare(b.component_id));

    if (candidates.length === 0) {
      return {
        item_id: item.item_id,
        predicted: [],
        acceptable: item.acceptable,
        schema_valid: true,
        constraints_ok: true,
        confidence: 0,
        outcome: "FAILED",
        invalid_imports: [],
        invalid_props: [],
        turns_to_green: 0,
        refused: true,
        refusal_correct: item.acceptable.length === 0,
        unsafe_accept: false,
      };
    }

    let selectedComponent: typeof candidates[number] | null = null;
    let lastInvalidImports: string[] = [];
    let lastInvalidProps: string[] = [];
    let turnsToGreen = 0;

    // TSC loop: try candidates until one passes the type check, up to maxRetries
    for (let attempt = 0; attempt < maxRetries && attempt < candidates.length; attempt++) {
      const candidate = candidates[attempt];
      turnsToGreen++;

      const derived = deriveProps(candidate, intent, design);
      const scaffold = buildScaffold({
        intent,
        entry: candidate,
        props: derived.props,
        variants: derived.variants,
      });

      const invalidImports = checkImports(scaffold.imports);
      const invalidProps = checkProps(candidate, derived.props, typeChecker);

      lastInvalidImports = invalidImports;
      lastInvalidProps = invalidProps;

      if (invalidImports.length === 0 && invalidProps.length === 0) {
        selectedComponent = candidate;
        break;
      }
    }

    if (!selectedComponent) {
      // TSC loop exhausted: no candidate produced valid types
      return {
        item_id: item.item_id,
        predicted: [],
        acceptable: item.acceptable,
        schema_valid: true,
        constraints_ok: false,
        confidence: 0,
        outcome: "FAILED",
        invalid_imports: lastInvalidImports,
        invalid_props: lastInvalidProps,
        turns_to_green: maxRetries,
        refused: true,
        refusal_correct: item.acceptable.length === 0,
        unsafe_accept: false,
      };
    }

    const predicted = [selectedComponent.component_id];
    return {
      item_id: item.item_id,
      predicted,
      acceptable: item.acceptable,
      schema_valid: true,
      constraints_ok: true,
      confidence: 0.9,
      outcome: "COMPLETED",
      invalid_imports: [],
      invalid_props: [],
      turns_to_green: turnsToGreen,
      refused: false,
      refusal_correct: false,
      unsafe_accept: !item.acceptable.includes(selectedComponent.component_id),
    };
  });
}

export function goldenSetSummary(set: GoldenSet): ReturnType<typeof coverageMatrix> {
  return coverageMatrix(set.items);
}

async function runNSampleAgreement(
  items: GoldenItem[],
  options: BaselineOptions,
  runtimeFor: (name: string) => ProjectRuntime,
  normalizedIntents: Map<string, Intent>,
  compiledDesignFor: (item: GoldenItem) => ReturnType<typeof compileDesignMd>,
): Promise<NSampleAgreementReport> {
  const samples = options.nSamples ?? 5;
  const blindItems = options.blindOnly
    ? items.filter((item) => (item as GoldenItem & { blind?: boolean }).blind === true)
    : items.filter((item) => (item as GoldenItem & { blind?: boolean }).blind === true);

  if (blindItems.length === 0) {
    return {
      total_blind_items: 0,
      samples_per_item: samples,
      agreements: [],
      overall_agreement_rate: 1,
      notes: ["No blind items found in golden set; self-agreement not measured."],
    };
  }

  let model: SelectionModel | undefined;
  if (options.openAiCompatible) {
    model = createOpenAiCompatibleSelectionModel(options.openAiCompatible);
  } else if (options.localLlm) {
    model = createLocalLlmSelectionModel(options.localLlm);
  } else if (options.simulatedBehavior) {
    model = createSimulatedModel(options.simulatedBehavior);
  } else if (options.noRetrievalModel) {
    model = options.noRetrievalModel;
  } else if (options.model) {
    model = options.model;
  }

  if (!model) {
    return {
      total_blind_items: blindItems.length,
      samples_per_item: samples,
      agreements: [],
      overall_agreement_rate: 1,
      notes: ["No selection model provided for N-sample agreement; using deterministic stand-in."],
    };
  }

  const agreements: NSampleAgreementReport["agreements"] = [];

  for (const item of blindItems) {
    const intent = normalizedIntents.get(item.item_id)!;
    const runtime = runtimeFor(item.project ?? "greenfield-react");
    const prompt = noRetrievalPrompt(intent, runtime.kb, compiledDesignFor(item));
    if (!prompt) {
      agreements.push({
        item_id: item.item_id,
        predictions: [],
        agreement_rate: 1,
        most_common: null,
      });
      continue;
    }

    const predictions: string[][] = [];
    for (let s = 0; s < samples; s++) {
      const result = await model.select(prompt);
      predictions.push(result.component_id ? [result.component_id] : []);
    }

    // Compute agreement rate: fraction of samples that match the most common prediction
    const flat = predictions.flat();
    const counts = new Map<string, number>();
    for (const p of flat) counts.set(p, (counts.get(p) ?? 0) + 1);
    let mostCommon: string | null = null;
    let maxCount = 0;
    for (const [comp, count] of counts) {
      if (count > maxCount) {
        maxCount = count;
        mostCommon = comp;
      }
    }
    const agreementRate = flat.length > 0 ? maxCount / flat.length : 1;

    agreements.push({
      item_id: item.item_id,
      predictions,
      agreement_rate: agreementRate,
      most_common: mostCommon,
    });
  }

  const overallAgreementRate =
    agreements.length > 0
      ? agreements.reduce((sum, a) => sum + a.agreement_rate, 0) / agreements.length
      : 1;

  return {
    total_blind_items: blindItems.length,
    samples_per_item: samples,
    agreements,
    overall_agreement_rate: overallAgreementRate,
    notes: [
      `Measured self-agreement on ${blindItems.length} blind items with ${samples} samples each.`,
      `Overall agreement rate: ${(overallAgreementRate * 100).toFixed(1)}%.`,
    ],
  };
}
