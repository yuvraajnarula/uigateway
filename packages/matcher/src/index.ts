import { describeDesign, type CompiledDesign } from "@uigw/design-md";
import type { ComponentEntry, KnowledgeBase } from "@uigw/kb";
import type {
  Coverage,
  DependencyChange,
  Intent,
  Mapping,
  Policy,
  ProjectProfile,
  Source,
  VerificationCheck,
  LayerTree,
  LayerNode,
  ComponentInstance,
  WarningPayload,
} from "@uigw/protocol";
import type { LibraryAdapter } from "@uigw/adapters";
import { buildScaffold, deriveProps } from "./scaffold";
import { marginBetween, rankCandidates, type RankedCandidate } from "./score";
import {
  candidatesForPrompt,
  ruleBasedSelectionModel,
  selectWithAgreement,
  selectWithEscalation,
  type SelectionModel,
} from "./select";

export * from "./anthropic";
export * from "./scaffold";
export * from "./score";
export * from "./select";

export interface MatchOptions {
  intent: Intent;
  kb: KnowledgeBase;
  design: CompiledDesign;
  policy: Policy;
  adapters: LibraryAdapter[];
  profile?: ProjectProfile;
  model?: SelectionModel;
  /** Optional model used only when the rules are ambiguous. */
  escalationModel?: SelectionModel;
  /** Top-two margin below which escalation happens. Default 0.08. */
  escalationThreshold?: number;
  sampleCount?: number;
  exclude?: string[];
  minScore?: number;
  /** Verifier failures from a previous attempt, fed back to the selector. */
  feedback?: string[];
  /**
   * @deprecated Ignored since 0.1.2; bundle sizes were removed from ranking.
   * Accepted for one minor so callers do not break; removed in 0.3.0.
   */
  bundleSizeScoring?: boolean;
  /** Layer tree from Figma-like layer processing. */
  layerTree?: LayerTree;
  /** Resolved component instances from layer processing. */
  componentInstances?: ComponentInstance[];
}

export interface MatchSignals {
  retrieval_score: number;
  margin: number;
  sample_agreement: number | null;
}

export interface MatchResult {
  status: "selected" | "ambiguous" | "unmapped" | "needs_approval";
  candidate?: RankedCandidate;
  candidates: RankedCandidate[];
  source?: Source;
  scaffold?: string;
  mapping?: Mapping;
  coverage?: Coverage;
  adapter_checks?: VerificationCheck[];
  signals: MatchSignals;
  dependency_changes: DependencyChange[];
  missing_information: string[];
  notes?: string;
  /** Suggested filename for the scaffold. */
  suggested_filename?: string;
  /** Component name for the scaffold. */
  component_name?: string;
  /** Typed, non-fatal contract warnings (for example a missed preference). */
  warnings?: WarningPayload[];
}

export function toAlternatives(
  candidates: RankedCandidate[],
  selectedId?: string,
  limit = 3,
): Array<{ component_id: string; library: string; score: number; reason: string }> {
  return candidates
    .filter((candidate) => candidate.entry.component_id !== selectedId)
    .slice(0, limit)
    .map((candidate) => ({
      component_id: candidate.entry.component_id,
      library: candidate.entry.library,
      score: candidate.score,
      reason: candidate.reasons.join("; ") || "ranked below the selected candidate",
    }));
}

/**
 * One intent, isolated: filter, rank, closed-ID selection, scaffold. The
 * gateway owns verification and retries; this function never mutates state.
 */
export async function matchIntent(options: MatchOptions): Promise<MatchResult> {
  const { intent, kb, design, policy } = options;
  const ranked = rankCandidates({
    intent,
    kb,
    design,
    policy,
    ...(options.profile ? { profile: options.profile } : {}),
    adapterLibraries: options.adapters
      .map((adapter) => adapter.capabilities.library)
      .filter((library) => library !== "local"),
    adapterFrameworks: Object.fromEntries(
      options.adapters.map((adapter) => [adapter.capabilities.library, adapter.capabilities.frameworks]),
    ),
    ...(options.exclude ? { exclude: options.exclude } : {}),
    ...(options.minScore !== undefined ? { minScore: options.minScore } : {}),
  });

  const signals: MatchSignals = {
    retrieval_score: ranked[0]?.score ?? 0,
    margin: marginBetween(ranked),
    sample_agreement: null,
  };

  if (ranked.length === 0) {
    const warning = preferredComponentWarning(intent, kb, ranked, undefined, options.exclude);
    return {
      status: "unmapped",
      candidates: [],
      signals,
      dependency_changes: [],
      missing_information: [
        `no vetted "${intent.intent_type}" component is available under the current policy (` +
          `new_dependencies=${policy.new_dependencies}, reuse_order=${policy.reuse_order.join(">")})`,
      ],
      ...(warning ? { warnings: [warning] } : {}),
    };
  }

  const model = options.model ?? ruleBasedSelectionModel;
  const prompt = {
    intent,
    candidates: candidatesForPrompt(ranked, 5, design.preferred_libraries),
    design_summary: describeDesign(design),
    skills: (options.profile?.skills.value ?? [])
      .flatMap((skill) => skill.rules)
      .slice(0, 10),
    ...(options.feedback && options.feedback.length > 0 ? { feedback: options.feedback } : {}),
  };
  const selected = options.escalationModel
    ? await selectWithEscalation(model, options.escalationModel, prompt, {
        ...(options.escalationThreshold !== undefined
          ? { threshold: options.escalationThreshold }
          : {}),
      })
    : await selectWithAgreement(model, prompt, options.sampleCount ?? 1);
  signals.sample_agreement = selected.agreement;

  const noSelectionWarning = preferredComponentWarning(
    intent,
    kb,
    ranked,
    undefined,
    options.exclude,
  );

  if (!selected.component_id) {
    return {
      status: "ambiguous",
      candidates: ranked.slice(0, 3),
      signals,
      dependency_changes: [],
      missing_information: [],
      notes: selected.notes ?? "selection abstained",
      ...(noSelectionWarning ? { warnings: [noSelectionWarning] } : {}),
    };
  }

  const candidate = ranked.find((entry) => entry.entry.component_id === selected.component_id);
  if (!candidate) {
    return {
      status: "ambiguous",
      candidates: ranked.slice(0, 3),
      signals,
      dependency_changes: [],
      missing_information: [],
      notes: `selector returned "${selected.component_id}", which is not a vetted candidate`,
      ...(noSelectionWarning ? { warnings: [noSelectionWarning] } : {}),
    };
  }

  const preferenceWarning = preferredComponentWarning(
    intent,
    kb,
    ranked,
    candidate.entry.component_id,
    options.exclude,
  );

  const adapter = options.adapters.find(
    (entry) => entry.capabilities.library === candidate.entry.library,
  );
  if (!adapter) {
    return {
      status: "unmapped",
      candidate,
      candidates: ranked.slice(0, 3),
      signals,
      dependency_changes: [],
      missing_information: [`no adapter is registered for library "${candidate.entry.library}"`],
    };
  }

  const dependency = dependencyChangeFor(candidate, policy);
  if (dependency && dependency.requires_approval) {
    return {
      status: "needs_approval",
      candidate,
      candidates: ranked.slice(0, 3),
      signals,
      dependency_changes: [dependency],
      missing_information: [`approval required to add dependency "${dependency.package}"`],
      ...(selected.notes ? { notes: selected.notes } : {}),
      ...(preferenceWarning ? { warnings: [preferenceWarning] } : {}),
    };
  }

  const derived = deriveProps(candidate.entry, intent, design);
  const scaffold = buildScaffold({
    intent,
    entry: candidate.entry,
    props: derived.props,
    variants: derived.variants,
    ...(options.layerTree ? { layerTree: options.layerTree } : {}),
    ...(options.componentInstances ? { componentInstances: options.componentInstances } : {}),
  });

  const mapping: Mapping = {
    component_id: candidate.entry.component_id,
    library: candidate.entry.library,
    ...(candidate.entry.library_version
      ? { library_version: candidate.entry.library_version }
      : {}),
    source: candidate.source,
    imports: scaffold.imports,
    props: derived.props,
    variants: derived.variants,
    verification_level: candidate.entry.verification_level,
    source_tier: candidate.entry.source_tier,
    rationale: {
      authoritative: candidate.entry.verification_level !== "advisory",
      text: `${candidate.entry.name} from ${candidate.entry.library} (${candidate.entry.component_id}); ${candidate.reasons.join("; ") || "highest ranked candidate"}`,
    },
  };

  const adapterChecks = adapter.verify({
    code: scaffold.code,
    entries: kb.libraryEntries(candidate.entry.library),
    allowed_modules: kb.allowedModules(candidate.entry.library),
    design,
  }).checks;

  return {
    status: "selected",
    candidate,
    candidates: ranked.slice(0, 3),
    source: candidate.source,
    scaffold: scaffold.code,
    mapping,
    coverage: scaffold.coverage,
    adapter_checks: adapterChecks,
    signals,
    dependency_changes: dependency ? [dependency] : [],
    missing_information: [],
    ...(selected.notes ? { notes: selected.notes } : {}),
    ...(preferenceWarning ? { warnings: [preferenceWarning] } : {}),
    suggested_filename: scaffold.suggested_filename,
    component_name: scaffold.component_name,
  };
}

function preferredComponentWarning(
  intent: Intent,
  kb: KnowledgeBase,
  ranked: RankedCandidate[],
  selectedId: string | undefined,
  excluded: string[] | undefined,
): WarningPayload | undefined {
  const preferred = (intent.preferred_components ?? []).filter((id) => id !== selectedId);
  if (preferred.length === 0) {
    return undefined;
  }

  const checks = preferred.map((id) => {
    const entry = kb.get(id);
    if (!entry) return { id, state: "not_in_pinned_kb" };
    if (!entry.intent_types.includes(intent.intent_type)) {
      return { id, state: "intent_type_mismatch", intent_types: entry.intent_types };
    }
    if (excluded?.includes(id)) {
      return { id, state: "excluded_after_verification" };
    }
    const candidate = ranked.find((item) => item.entry.component_id === id);
    if (!candidate) {
      return { id, state: "filtered_by_policy_or_score", library: entry.library };
    }
    return { id, state: "retrieved_but_ranked_below_selection", score: candidate.score };
  });
  const first = checks[0]!;
  const selectedText = selectedId ? `mapped to "${selectedId}" instead` : "not mapped";

  const reasons: Record<string, string> = {
    not_in_pinned_kb: `"${first.id}" is not in the pinned knowledge base (${kb.version}).`,
    intent_type_mismatch: `"${first.id}" is in the KB but is not declared for intent type "${intent.intent_type}"; it supports ${(first.intent_types ?? []).join(", ")}.`,
    excluded_after_verification: `"${first.id}" was retrieved but excluded after scaffold verification failed for this intent.`,
    filtered_by_policy_or_score: `"${first.id}" exists in the KB but was filtered out by policy, hard constraints or the minimum retrieval score.`,
    retrieved_but_ranked_below_selection: `"${first.id}" was retrieved but ranked below the selected component.`,
  };
  const fixes: Record<string, string> = {
    not_in_pinned_kb: `Call describe_kb and use a component id from the returned KB, or add "${first.id}" to the KB/project.`,
    intent_type_mismatch: `Choose a preferred component whose intent_types include "${intent.intent_type}", or change the intent type.`,
    excluded_after_verification: `Read the verifier failures for "${first.id}"; fix the scaffold contract or choose another preferred id.`,
    filtered_by_policy_or_score: `Relax the policy/Design MD constraint that filtered "${first.id}", or use one of the retrieved candidates.`,
    retrieved_but_ranked_below_selection: `Select "${first.id}" from the candidates, or remove the preference so the ranking is not overridden silently.`,
  };

  return {
    code: "PREFERRED_COMPONENT_NOT_RETRIEVED",
    intent_id: intent.id,
    message: `Preferred component ${preferred.map((id) => `"${id}"`).join(", ")} was not used; the intent was ${selectedText}.`,
    reason: reasons[first.state] ?? "The preferred component was not retrieved.",
    suggested_fix: fixes[first.state] ?? "Use a component id returned by describe_kb.",
    details: {
      preferred_components: preferred,
      selected_component_id: selectedId ?? null,
      checks,
    },
  };
}

function dependencyChangeFor(candidate: RankedCandidate, policy: Policy): DependencyChange | undefined {
  if (candidate.source !== "new") return undefined;
  const entry: ComponentEntry = candidate.entry;
  const packageName = entry.package_name || entry.library;
  return {
    package: packageName,
    action: "add",
    reason: `mapping ${entry.component_id} requires the ${entry.library} library`,
    requires_approval: policy.new_dependencies === "ask",
  };
}
