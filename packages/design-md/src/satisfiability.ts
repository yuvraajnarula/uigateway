import type { ProjectProfile, SourceTier } from "@uigw/protocol";
import type { CompiledDesign, Contradiction, SatisfiabilityResult } from "./types";

export interface SatisfiabilityInput {
  design: CompiledDesign;
  profile?: ProjectProfile;
  /** Libraries the gateway has an adapter for. */
  supportedLibraries: string[];
  /** Libraries physically present in the project, from the profile. */
  installedLibraries?: string[];
  mode?: "greenfield" | "existing";
}

/**
 * Check the Design MD and project profile against each other before any
 * retrieval happens, so contradictions fail with a named pair instead of a
 * plausible-looking wrong mapping.
 */
export function checkSatisfiability(input: SatisfiabilityInput): SatisfiabilityResult {
  const { design } = input;
  const contradictions: Contradiction[] = [];
  const unsupported: SatisfiabilityResult["unsupported"] = [];
  const checks: SatisfiabilityResult["checks"] = [];

  const hard = design.hard.map((entry) => entry.constraint);
  const forbiddenLibraries = new Set(
    hard.filter((c): c is { kind: "forbid_library"; library: string } => c.kind === "forbid_library").map((c) => c.library),
  );
  const requiredTokens = hard.filter(
    (c): c is { kind: "require_token"; token: string } => c.kind === "require_token",
  );
  const maxDeps = hard.find((c): c is { kind: "max_new_dependencies"; value: number } => c.kind === "max_new_dependencies");

  checks.push({
    name: "constraints_parsed",
    passed: design.errors.length === 0,
    detail: design.errors.length === 0 ? "design MD compiled without errors" : design.errors.map((e) => e.message).join("; "),
  });

  for (const library of design.preferred_libraries) {
    if (forbiddenLibraries.has(library)) {
      contradictions.push({
        code: "FORBIDDEN_PREFERRED_LIBRARY",
        detail: `preferred library "${library}" is also forbidden`,
        a: `preferred_library:${library}`,
        b: `forbid_library:${library}`,
      });
    }
  }

  for (const requirement of requiredTokens) {
    const token = design.tokens[requirement.token];
    if (!token) {
      contradictions.push({
        code: "MISSING_REQUIRED_TOKEN",
        detail: `hard constraint requires token "${requirement.token}" but the Design MD does not define it`,
        a: `require_token:${requirement.token}`,
        b: "tokens",
      });
    }
  }

  const byName = new Map<string, string>();
  for (const token of design.token_definitions) {
    const previous = byName.get(token.name);
    if (previous !== undefined && previous !== token.value) {
      contradictions.push({
        code: "CONFLICTING_TOKEN",
        detail: `token "${token.name}" is defined as both "${previous}" and "${token.value}"`,
        a: `${token.name}:${previous}`,
        b: `${token.name}:${token.value}`,
      });
    } else if (previous === undefined) {
      byName.set(token.name, token.value);
    }
  }

  for (const library of design.preferred_libraries) {
    if (!input.supportedLibraries.includes(library)) {
      unsupported.push({
        library,
        detail: `no adapter supports library "${library}"`,
      });
    }
  }

  const mode = input.mode ?? input.profile?.mode;
  const installed = new Set(input.installedLibraries ?? input.profile?.libraries.value.map((lib) => lib.id) ?? []);
  if (
    maxDeps?.value === 0 &&
    mode === "existing" &&
    design.preferred_libraries.length > 0 &&
    !design.preferred_libraries.some((library) => installed.has(library))
  ) {
    contradictions.push({
      code: "NO_INSTALLED_PROVIDER",
      detail:
        "max_new_dependencies is 0 and no preferred library is installed in the project; the Design MD cannot be satisfied with reuse only",
      a: "max_new_dependencies:0",
      b: `preferred_libraries:${design.preferred_libraries.join(",")}`,
    });
  }

  const softPreferred = new Set(
    design.soft
      .filter((entry) => entry.constraint.kind === "preferred_library")
      .map((entry) => (entry.constraint as { kind: "preferred_library"; library: string }).library),
  );
  for (const library of forbiddenLibraries) {
    if (softPreferred.has(library)) {
      contradictions.push({
        code: "FORBIDDEN_PREFERRED_LIBRARY",
        detail: `soft preference for "${library}" contradicts its hard prohibition`,
        a: `soft preferred_library:${library}`,
        b: `forbid_library:${library}`,
      });
    }
  }

  checks.push({
    name: "no_contradictions",
    passed: contradictions.length === 0,
    detail: contradictions.length === 0 ? "no contradictions" : contradictions.map((c) => c.detail).join("; "),
  });
  checks.push({
    name: "supported_libraries",
    passed: unsupported.length === 0,
    detail: unsupported.length === 0 ? "all preferred libraries are supported" : unsupported.map((u) => u.detail).join("; "),
  });

  return {
    satisfiable: contradictions.length === 0,
    contradictions,
    unsupported,
    checks,
  };
}

export function describeDesign(design: CompiledDesign): string {
  const parts: string[] = [];
  const tokenEntries = Object.values(design.tokens);
  if (tokenEntries.length > 0) {
    parts.push(`tokens: ${tokenEntries.map((t) => `${t.name}=${t.value}`).join(", ")}`);
  }
  if (design.preferred_libraries.length > 0) parts.push(`preferred libraries: ${design.preferred_libraries.join(", ")}`);
  for (const entry of design.hard) parts.push(`hard ${entry.raw}`);
  for (const entry of design.soft) parts.push(`soft ${entry.raw}`);
  parts.push(`policy: reuse_order=${design.policy.reuse_order.join(">")}, new_dependencies=${design.policy.new_dependencies}, on_conflict=${design.policy.on_conflict}`);
  return parts.join("; ");
}

export function tierForLibrary(tiers: Record<string, SourceTier>, library: string): SourceTier {
  return tiers[library] ?? "B";
}
