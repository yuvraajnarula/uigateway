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
} from "@uigw/protocol";
import type { LibraryAdapter } from "@uigw/adapters";
import { buildScaffold, deriveProps } from "./scaffold";
import { marginBetween, rankCandidates, type RankedCandidate } from "./score";
import {
  candidatesForPrompt,
  ruleBasedSelectionModel,
  selectWithAgreement,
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
  sampleCount?: number;
  exclude?: string[];
  minScore?: number;
  /** Verifier failures from a previous attempt, fed back to the selector. */
  feedback?: string[];
  /** Enable bundle-size scoring in ranking (Phase 8). */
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
    ...(options.exclude ? { exclude: options.exclude } : {}),
    ...(options.minScore !== undefined ? { minScore: options.minScore } : {}),
    ...(options.bundleSizeScoring ? { bundleSizeScoring: options.bundleSizeScoring } : {}),
  });

  const signals: MatchSignals = {
    retrieval_score: ranked[0]?.score ?? 0,
    margin: marginBetween(ranked),
    sample_agreement: null,
  };

  if (ranked.length === 0) {
    return {
      status: "unmapped",
      candidates: [],
      signals,
      dependency_changes: [],
      missing_information: [
        `no vetted "${intent.intent_type}" component is available under the current policy (` +
          `new_dependencies=${policy.new_dependencies}, reuse_order=${policy.reuse_order.join(">")})`,
      ],
    };
  }

  const model = options.model ?? ruleBasedSelectionModel;
  const selected = await selectWithAgreement(
    model,
    {
      intent,
      candidates: candidatesForPrompt(ranked),
      design_summary: describeDesign(design),
      skills: (options.profile?.skills.value ?? [])
        .flatMap((skill) => skill.rules)
        .slice(0, 10),
      ...(options.feedback && options.feedback.length > 0 ? { feedback: options.feedback } : {}),
    },
    options.sampleCount ?? 1,
  );
  signals.sample_agreement = selected.agreement;

  if (!selected.component_id) {
    return {
      status: "ambiguous",
      candidates: ranked.slice(0, 3),
      signals,
      dependency_changes: [],
      missing_information: [],
      notes: selected.notes ?? "selection abstained",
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
    };
  }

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
    suggested_filename: scaffold.suggested_filename,
    component_name: scaffold.component_name,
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
