import type { CompiledDesign } from "@uigw/design-md";
import type { ComponentEntry, KnowledgeBase } from "@uigw/kb";
import type { Intent, Policy, ProjectProfile, Source } from "@uigw/protocol";

export interface RankedCandidate {
  entry: ComponentEntry;
  source: Source;
  score: number;
  reasons: string[];
}

export interface RankInput {
  intent: Intent;
  kb: KnowledgeBase;
  design: CompiledDesign;
  policy: Policy;
  profile?: ProjectProfile;
  adapterLibraries: string[];
  exclude?: string[];
  minScore?: number;
  /** If true, penalize larger bundle sizes (smaller is better). Default: false. */
  bundleSizeScoring?: boolean;
}

export const MIN_SCORE = 0.35;
export const MIN_MARGIN = 0.05;

/**
 * Filter and rank vetted candidates. The LLM stage never sees anything that has
 * not passed these filters.
 */
export function rankCandidates(input: RankInput): RankedCandidate[] {
  const { intent, kb, design, policy } = input;
  const minScore = input.minScore ?? MIN_SCORE;
  const excluded = new Set(input.exclude ?? []);
  const forbidden = new Set(
    design.hard
      .filter((entry) => entry.constraint.kind === "forbid_library")
      .map((entry) => (entry.constraint as { kind: "forbid_library"; library: string }).library),
  );
  const installed = new Set(input.profile?.libraries.value.map((library) => library.id) ?? []);
  const hasLocal = (input.profile?.local_components.value.length ?? 0) > 0;
  const preferred = design.preferred_libraries;
  const catalogLibraries = preferred.length > 0 ? preferred : input.adapterLibraries;

  const allowedLibraries = new Set<string>();
  if (hasLocal && !forbidden.has("local")) allowedLibraries.add("local");
  for (const library of input.adapterLibraries) {
    if (forbidden.has(library)) continue;
    if (installed.has(library)) {
      allowedLibraries.add(library);
      continue;
    }
    if (policy.new_dependencies === "forbid") continue;
    if (catalogLibraries.includes(library)) allowedLibraries.add(library);
  }

  const tokens = tokenize(`${intent.description ?? ""} ${(intent.elements ?? []).join(" ")}`);
  const tokenSet = new Set(tokens);
  const candidates: RankedCandidate[] = [];

  // Hard constraint: when preferred_components is specified, only those are candidates
  const preferredComponents = new Set(intent.preferred_components ?? []);

  for (const entry of kb.query({ libraries: [...allowedLibraries] })) {
    if (excluded.has(entry.component_id)) continue;
    if (forbidden.has(entry.library)) continue;
    // A component that does not declare this intent type is not a candidate,
    // even when its role words happen to overlap.
    if (!entry.intent_types.includes(intent.intent_type)) continue;

    // Hard constraint: preferred_components filters candidates
    if (preferredComponents.size > 0 && !preferredComponents.has(entry.component_id)) continue;

    const source = sourceOf(entry.availability);
    if (source === "new" && policy.new_dependencies === "forbid") continue;

    const reasons: string[] = [];
    const roleHits = entry.roles.filter((role) =>
      tokens.some((token) => role.toLowerCase().includes(token) || token.includes(role.toLowerCase())),
    );
    const roleScore = Math.min(1, roleHits.length / 2);
    if (roleHits.length > 0) reasons.push(`roles ${roleHits.join(", ")}`);

    const typeScore = entry.intent_types.includes(intent.intent_type) ? 1 : 0.15;
    if (typeScore === 1) reasons.push(`declared for ${intent.intent_type}`);

    const nameScore = entry.name
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((part) => part.length > 2)
      .some((part) => tokenSet.has(part))
      ? 1
      : 0;
    if (nameScore === 1) reasons.push("name mentioned in the intent");

    const preferredComponent = intent.preferred_components?.includes(entry.component_id) ? 1 : 0;
    if (preferredComponent === 1) reasons.push("explicitly preferred by the caller");

    const sourceIndex = policy.reuse_order.indexOf(source);
    const sourceScore = sourceIndex === -1 ? 0 : 1 - sourceIndex / Math.max(1, policy.reuse_order.length - 1);

    // Local components are available by definition; the reuse order already
    // prefers them over installed libraries, so they must not lose the
    // library tiebreak to an installed catalog entry they wrap.
    const installedScore = installed.has(entry.library) || entry.library === "local" ? 1 : 0.3;
    const preferredScore = preferred.includes(entry.library) ? 1 : 0.4;
    const designFirst = policy.on_conflict === "design_md";
    const libraryScore = designFirst
      ? preferredScore * 0.7 + installedScore * 0.3
      : installedScore * 0.7 + preferredScore * 0.3;
    if (installed.has(entry.library)) reasons.push("already installed");
    else if (preferred.includes(entry.library)) reasons.push("preferred by the Design MD");

    // Bundle size scoring (Phase 8): smaller bundles are preferred
    let bundleSizeScore = 0.5; // neutral default
    if (input.bundleSizeScoring && entry.bundle_size_kb !== undefined && entry.bundle_size_kb > 0) {
      // Inverse relationship: smaller bundle = higher score
      // Use a sigmoid-like curve: 10KB -> ~0.9, 50KB -> ~0.5, 200KB -> ~0.1
      const kb = entry.bundle_size_kb;
      bundleSizeScore = 1 / (1 + Math.exp((kb - 50) / 25));
      if (bundleSizeScore > 0.7) reasons.push(`small bundle (${kb}KB)`);
      else if (bundleSizeScore < 0.3) reasons.push(`large bundle (${kb}KB)`);
    }

    const score =
      0.3 * roleScore +
      0.2 * typeScore +
      0.15 * nameScore +
      0.15 * sourceScore +
      0.1 * libraryScore +
      0.1 * preferredComponent +
      (input.bundleSizeScoring ? 0.05 * bundleSizeScore : 0);

    if (score < minScore) continue;
    candidates.push({ entry, source, score: round(score), reasons });
  }

  const adapterOrder = new Map(input.adapterLibraries.map((library, index) => [library, index]));
  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    const aLibrary = adapterOrder.get(a.entry.library) ?? 99;
    const bLibrary = adapterOrder.get(b.entry.library) ?? 99;
    if (aLibrary !== bLibrary) return aLibrary - bLibrary;
    return a.entry.component_id.localeCompare(b.entry.component_id);
  });

  return candidates;
}

export function marginBetween(candidates: RankedCandidate[]): number {
  const top = candidates[0];
  if (!top) return 0;
  const second = candidates[1];
  return round(second ? Math.max(0, top.score - second.score) : top.score);
}

export function sourceOf(availability: ComponentEntry["availability"]): Source {
  if (availability === "local") return "local";
  if (availability === "installed") return "installed";
  return "new";
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 2);
}

function round(value: number): number {
  return Math.round(Math.max(0, Math.min(1, value)) * 1000) / 1000;
}
