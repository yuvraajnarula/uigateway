import type { CompiledDesign } from "@uigw/design-md";
import type { ComponentEntry, KnowledgeBase } from "@uigw/kb";
import type { Intent, Policy, ProjectProfile, Source } from "@uigw/protocol";

export interface RankedCandidate {
  entry: ComponentEntry;
  source: Source;
  score: number;
  reasons: string[];
  /** Element tokens that match a declared prop name or value. */
  matched_props?: string[];
}

export interface RankInput {
  intent: Intent;
  kb: KnowledgeBase;
  design: CompiledDesign;
  policy: Policy;
  profile?: ProjectProfile;
  adapterLibraries: string[];
  /** Framework compatibility per catalog library, from adapter capabilities. */
  adapterFrameworks?: Record<string, string[]>;
  exclude?: string[];
  minScore?: number;
  /**
   * @deprecated Ignored since 0.1.2; bundle sizes were removed from ranking.
   * Accepted for one minor so callers do not break; removed in 0.3.0.
   */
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
    const frameworks = input.adapterFrameworks?.[library];
    if (frameworks && input.profile && !frameworks.includes(input.profile.framework.value)) continue;
    if (catalogLibraries.includes(library)) allowedLibraries.add(library);
  }

  const tokens = tokenize(`${intent.description ?? ""} ${(intent.elements ?? []).join(" ")}`);
  const tokenSet = new Set(tokens);
  const elementTokens = tokenize((intent.elements ?? []).join(" "));
  const candidates: RankedCandidate[] = [];
  // A prop match can lower the prose score below the cutoff even though the
  // component is the right control. Keep those candidates for the selector's
  // near-tie rule; they are not promoted over the cutoff on their own.
  const propBacked: RankedCandidate[] = [];

  const eligible = kb.query({ libraries: [...allowedLibraries] }).filter((entry) => {
    if (excluded.has(entry.component_id)) return false;
    if (forbidden.has(entry.library)) return false;
    // A component that does not declare this intent type is not a candidate,
    // even when its role words happen to overlap.
    if (!entry.intent_types.includes(intent.intent_type)) return false;
    const source = sourceOf(entry.availability);
    return !(source === "new" && policy.new_dependencies === "forbid");
  });

  // BM25 over description + roles + name. This replaces the old bidirectional
  // substring test, which matched "label" against "badge"-style near misses.
  const lexical = bm25(
    eligible.map((entry) => `${entry.description} ${entry.roles.join(" ")} ${entry.name}`),
    tokens,
  );

  for (let index = 0; index < eligible.length; index += 1) {
    const entry = eligible[index]!;
    const source = sourceOf(entry.availability);

    const reasons: string[] = [];
    const roleWords = new Set(entry.roles.flatMap((role) => tokenize(role)));
    const roleHits = tokens.filter((token) => roleWords.has(token));
    const roleScore = Math.min(1, roleHits.length / 2);
    if (roleHits.length > 0) reasons.push(`roles ${[...new Set(roleHits)].join(", ")}`);

    // Saturating absolute BM25, not max-normalized: normalizing by the best
    // candidate in the corpus inflates an irrelevant best-of-a-bad-set match
    // to 1.0 (which is how a chart intent chose an avatar).
    const rawLexical = lexical[index] ?? 0;
    const lexicalScore = rawLexical > 0 ? rawLexical / (rawLexical + 1.5) : 0;
    if (lexicalScore >= 0.55) reasons.push(`strong lexical match (${lexicalScore.toFixed(2)})`);

    // Element tokens are the wireframe's own names for the control; matching a
    // declared prop name or value is evidence of purpose, not appearance, so it
    // is kept as a tie-break signal rather than folded into the score.
    const propWords = new Set(
      entry.props.flatMap((prop) => [prop.name, ...(prop.values ?? [])]).flatMap(tokenize),
    );
    const matchedProps = [...new Set(elementTokens.filter((token) => propWords.has(token)))];
    if (matchedProps.length > 0) reasons.push(`props ${matchedProps.join(", ")}`);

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

    // Lexical relevance carries the old role weight; the explicit role
    // overlap stays as a small feature so exact vocabulary still matters.
    const score =
      0.22 * lexicalScore +
      0.08 * roleScore +
      0.2 * typeScore +
      0.15 * nameScore +
      0.15 * sourceScore +
      0.1 * libraryScore +
      0.1 * preferredComponent;

    if (score < minScore) {
      if (matchedProps.length > 0 && score >= minScore - 0.1) {
        propBacked.push({
          entry,
          source,
          score: round(score),
          reasons,
          matched_props: matchedProps,
        });
      }
      continue;
    }
    candidates.push({
      entry,
      source,
      score: round(score),
      reasons,
      ...(matchedProps.length > 0 ? { matched_props: matchedProps } : {}),
    });
  }

  candidates.push(...propBacked);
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

function bm25(documents: string[], query: string[]): number[] {
  const k1 = 1.2;
  const b = 0.75;
  const tokenized = documents.map((document) => tokenize(document));
  const averageLength =
    tokenized.reduce((sum, tokens) => sum + tokens.length, 0) / Math.max(1, tokenized.length);
  const documentFrequency = new Map<string, number>();
  for (const tokens of tokenized) {
    for (const token of new Set(tokens)) {
      documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    }
  }
  const terms = [...new Set(query)];
  return tokenized.map((tokens) => {
    const frequencies = new Map<string, number>();
    for (const token of tokens) frequencies.set(token, (frequencies.get(token) ?? 0) + 1);
    let score = 0;
    for (const term of terms) {
      const tf = frequencies.get(term) ?? 0;
      if (tf === 0) continue;
      const df = documentFrequency.get(term) ?? 0;
      const idf = Math.log(1 + (tokenized.length - df + 0.5) / (df + 0.5));
      const denominator = tf + k1 * (1 - b + (b * tokens.length) / Math.max(1, averageLength));
      score += idf * ((tf * (k1 + 1)) / denominator);
    }
    return score;
  });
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
