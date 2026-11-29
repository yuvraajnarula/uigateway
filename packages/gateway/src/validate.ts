import {
  adapterFor,
  buildKnowledgeBase,
  createDefaultAdapters,
  libraryAdapters,
  type LibraryAdapter,
} from "@uigw/adapters";
import { checkSatisfiability, compileDesignMd, type CompiledDesign } from "@uigw/design-md";
import type { KnowledgeBase } from "@uigw/kb";
import { detectProject, profileNeedsInput } from "@uigw/profile";
import {
  GatewayError,
  HandoffSchema,
  SUPPORTED_SCHEMA_VERSIONS,
  hashDesignMd,
  hashProfile,
  validateSemantics,
  type Clock,
  type ErrorCode,
  type ErrorPayload,
  type Policy,
  type ProjectProfile,
  type SemanticIssue,
} from "@uigw/protocol";

export interface ValidateDesignMdOptions {
  adapters?: LibraryAdapter[];
  projectDir?: string;
  mode?: "greenfield" | "existing";
  detector?: (dir: string, options?: { clock?: Clock }) => ProjectProfile;
  clock?: Clock;
}

export interface DesignMdValidationReport {
  ok: boolean;
  hash: string;
  design_errors: Array<{ line: number; message: string; code: ErrorCode; retryable: boolean }>;
  normalizations: string[];
  warnings: string[];
  policy: Policy;
  preferred_libraries: string[];
  token_count: number;
  satisfiable: boolean;
  contradictions: Array<{ code: string; detail: string; a: string; b: string }>;
  unsupported: Array<{ detail: string; library?: string }>;
  checks: Array<{ name: string; passed: boolean; detail: string }>;
  project_error?: string;
}

export interface ValidateHandoffOptions extends ValidateDesignMdOptions {
  kb?: KnowledgeBase;
}

export interface HandoffValidationReport extends DesignMdValidationReport {
  schema_ok: boolean;
  schema_version_supported: boolean;
  design_md_hash_matches: boolean;
  expected_design_md_hash: string;
  semantic_issues: SemanticIssue[];
  profile_hash_matches: boolean | null;
  profile?: ProjectProfile;
  profile_needs_input: string[];
  kb_version: string;
  kb_fresh: boolean;
  supported_libraries: string[];
  framework: string;
  deadline_expired: boolean;
  /** Typed pre-flight errors: every one carries a code and a retryable flag. */
  errors: ErrorPayload[];
}

/**
 * Validate a Design MD without building a handoff. This is the quickest way for
 * a caller to learn the exact grammar and satisfiability errors before paying
 * for a full handoff.
 */
export function validateDesignMd(
  designMd: string,
  options: ValidateDesignMdOptions = {},
): DesignMdValidationReport {
  const adapters = options.adapters ?? createDefaultAdapters();
  const supported = supportedLibraries(adapters);
  const design = compileDesignMd(designMd);
  let profile: ProjectProfile | undefined;
  let projectError: string | undefined;
  try {
    profile = resolveProfileForDesign(options);
  } catch (error) {
    projectError = `could not detect project profile: ${(error as Error).message}`;
  }
  const satisfiability = checkSatisfiability({
    design,
    ...(profile ? { profile } : {}),
    supportedLibraries: supported,
    ...(profile ? { installedLibraries: profile.libraries.value.map((library) => library.id) } : {}),
    mode: options.mode ?? profile?.mode ?? "greenfield",
  });

  const errors = design.errors.map((error) => ({
    line: error.line,
    message: error.message,
    code: "INVALID_HANDOFF" as const,
    retryable: false,
  }));
  return {
    ok:
      errors.length === 0 &&
      !projectError &&
      satisfiability.satisfiable &&
      satisfiability.unsupported.length === 0,
    hash: hashDesignMd(designMd),
    design_errors: errors,
    normalizations: design.normalizations,
    warnings: design.warnings,
    policy: design.policy,
    preferred_libraries: design.preferred_libraries,
    token_count: design.token_definitions.length,
    satisfiable: satisfiability.satisfiable,
    contradictions: satisfiability.contradictions.map((contradiction) => ({
      code: contradiction.code,
      detail: contradiction.detail,
      a: contradiction.a,
      b: contradiction.b,
    })),
    unsupported: satisfiability.unsupported,
    checks: satisfiability.checks,
    ...(projectError ? { project_error: projectError } : {}),
  };
}

/**
 * The gateway's pre-flight checks plus a strict semantic gate, exposed as data.
 * MCP and HTTP validation use this so a handoff is clean before submission;
 * intent-level semantic errors are stricter than gateway processing.
 */
export function validateHandoff(
  raw: unknown,
  options: ValidateHandoffOptions = {},
): HandoffValidationReport {
  const adapters = options.adapters ?? createDefaultAdapters();
  const supported = supportedLibraries(adapters);
  const now = options.clock?.now() ?? Date.now();
  const parsed = HandoffSchema.safeParse(raw);
  if (!parsed.success) {
    const emptyDesign = emptyDesignReport("");
    return {
      ok: false,
      hash: "",
      design_errors: [],
      normalizations: [],
      warnings: [],
      policy: emptyDesign.policy,
      preferred_libraries: [],
      token_count: 0,
      satisfiable: false,
      contradictions: [],
      unsupported: [],
      checks: [],
      schema_ok: false,
      schema_version_supported: false,
      design_md_hash_matches: false,
      expected_design_md_hash: "",
      semantic_issues: [],
      profile_hash_matches: null,
      profile_needs_input: [],
      kb_version: options.kb?.version ?? buildKnowledgeBase({ adapters }).version,
      kb_fresh: false,
      supported_libraries: supported,
      framework: "unknown",
      deadline_expired: false,
      errors: parsed.error.issues.map((issue) =>
        new GatewayError("INVALID_HANDOFF", `${issue.path.join(".")}: ${issue.message}`, {
          details: { path: issue.path }, 
        }).toPayload(),
      ),
    };
  }

  const handoff = parsed.data;
  const expectedHash = hashDesignMd(handoff.design_md);
  const hashMatches = expectedHash === handoff.design_md_hash;
  const versionSupported = SUPPORTED_SCHEMA_VERSIONS.includes(handoff.schema_version);
  const design = compileDesignMd(handoff.design_md);
  const semanticIssues = validateSemantics(handoff);

  let profile: ProjectProfile | undefined;
  let profileHashMatches: boolean | null = null;
  let profileError: string | undefined;
  let mode: "greenfield" | "existing" = "greenfield";

  if (handoff.project_context) {
    profile = handoff.project_context.profile;
    profileHashMatches = hashProfile(profile) === profile.hash;
    mode = handoff.project_context.mode ?? profile.mode;
  } else if (options.projectDir) {
    try {
      profile = (options.detector ?? detectProject)(options.projectDir, {
        ...(options.clock ? { clock: options.clock } : {}),
      });
      mode = profile.mode;
    } catch (error) {
      profileError = `could not detect project profile: ${(error as Error).message}`;
    }
  } else if (options.mode) {
    mode = options.mode;
  }

  const satisfiability = checkSatisfiability({
    design,
    ...(profile ? { profile } : {}),
    supportedLibraries: supported,
    ...(profile ? { installedLibraries: profile.libraries.value.map((library) => library.id) } : {}),
    mode,
  });

  const kb = options.kb ?? buildKnowledgeBase({ adapters, ...(profile ? { profile } : {}) });
  const kbFresh = kb.isFresh(handoff.kb_version);
  const framework = profile?.framework.value ?? "react";
  const targets = targetAdapters(adapters, profile, design.preferred_libraries, supported);
  const unsupportedAdapter = targets.find(
    (adapter) => !adapter.capabilities.frameworks.includes(framework),
  );

  const errors: ErrorPayload[] = [];
  const add = (code: ErrorCode, message: string, extra: { intentId?: string; details?: Record<string, unknown> } = {}): void => {
    errors.push(
      new GatewayError(code, message, {
        ...(extra.intentId ? { intentId: extra.intentId } : {}),
        ...(extra.details ? { details: extra.details } : {}),
      }).toPayload(),
    );
  };

  if (!versionSupported) {
    add(
      "UNSUPPORTED",
      `schema_version "${handoff.schema_version}" is not supported; this gateway speaks ${SUPPORTED_SCHEMA_VERSIONS.join(", ")}`,
    );
  }
  if (!hashMatches) {
    add(
      "INTEGRITY_MISMATCH",
      `design_md_hash mismatch: the handoff pins ${handoff.design_md_hash} but the normalized text hashes to ${expectedHash}`,
      { details: { expected: handoff.design_md_hash, actual: expectedHash } },
    );
  }
  for (const error of design.errors) {
    add("INVALID_HANDOFF", `Design MD line ${error.line}: ${error.message}`, {
      details: { line: error.line },
    });
  }
  for (const issue of semanticIssues) {
    if (issue.severity !== "error") continue;
    add("INVALID_HANDOFF", issue.message, {
      ...(issue.intent_id ? { intentId: issue.intent_id } : {}),
      details: { issue: issue.code },
    });
  }
  if (profileHashMatches === false) {
    add("INTEGRITY_MISMATCH", "project_context.profile does not match its own profile.hash");
  }
  if (profileError) add("INVALID_HANDOFF", profileError);
  if (!satisfiability.satisfiable) {
    for (const contradiction of satisfiability.contradictions) {
      add("UNSATISFIABLE_CONSTRAINTS", contradiction.detail, { details: { a: contradiction.a, b: contradiction.b } });
    }
  }
  for (const entry of satisfiability.unsupported) {
    add("UNSUPPORTED", entry.detail, entry.library ? { details: { library: entry.library } } : {});
  }
  if (!kbFresh) {
    add("KB_STALE", `handoff pins kb_version "${handoff.kb_version}" but the gateway holds "${kb.version}"`, {
      details: { handoff_kb_version: handoff.kb_version, gateway_kb_version: kb.version },
    });
  }
  if (unsupportedAdapter) {
    add(
      "UNSUPPORTED",
      `adapter "${unsupportedAdapter.capabilities.id}" does not support framework "${framework}"`,
      { details: { adapter: unsupportedAdapter.capabilities.id, framework } },
    );
  }
  const deadlineExpired = Boolean(handoff.deadline && Date.parse(handoff.deadline) <= now);
  if (deadlineExpired) {
    add("LEASE_EXPIRED", `handoff deadline ${handoff.deadline} has already passed`);
  }

  return {
    ...designReport(design, satisfiability, hashDesignMd(handoff.design_md)),
    ok: errors.length === 0,
    schema_ok: true,
    schema_version_supported: versionSupported,
    design_md_hash_matches: hashMatches,
    expected_design_md_hash: expectedHash,
    semantic_issues: semanticIssues,
    profile_hash_matches: profileHashMatches,
    ...(profileError ? { project_error: profileError } : {}),
    ...(profile ? { profile } : {}),
    profile_needs_input: profile ? profileNeedsInput(profile) : [],
    kb_version: kb.version,
    kb_fresh: kbFresh,
    supported_libraries: supported,
    framework,
    deadline_expired: deadlineExpired,
    errors,
  };
}

function supportedLibraries(adapters: LibraryAdapter[]): string[] {
  return libraryAdapters(adapters).map((adapter) => adapter.capabilities.library);
}

function resolveProfileForDesign(options: ValidateDesignMdOptions): ProjectProfile | undefined {
  if (!options.projectDir) return undefined;
  return (options.detector ?? detectProject)(options.projectDir, {
    ...(options.clock ? { clock: options.clock } : {}),
  });
}

function designReport(
  design: CompiledDesign,
  satisfiability: ReturnType<typeof checkSatisfiability>,
  hash: string,
): DesignMdValidationReport {
  return {
    ok:
      design.errors.length === 0 &&
      satisfiability.satisfiable &&
      satisfiability.unsupported.length === 0,
    hash,
    design_errors: design.errors.map((error) => ({
      line: error.line,
      message: error.message,
      code: "INVALID_HANDOFF" as const,
      retryable: false,
    })),
    normalizations: design.normalizations,
    warnings: design.warnings,
    policy: design.policy,
    preferred_libraries: design.preferred_libraries,
    token_count: design.token_definitions.length,
    satisfiable: satisfiability.satisfiable,
    contradictions: satisfiability.contradictions.map((contradiction) => ({
      code: contradiction.code,
      detail: contradiction.detail,
      a: contradiction.a,
      b: contradiction.b,
    })),
    unsupported: satisfiability.unsupported,
    checks: satisfiability.checks,
  };
}

function emptyDesignReport(designMd: string): DesignMdValidationReport {
  const design = compileDesignMd(designMd);
  const satisfiability = checkSatisfiability({
    design,
    supportedLibraries: [],
  });
  return designReport(design, satisfiability, hashDesignMd(designMd));
}

function targetAdapters(
  adapters: LibraryAdapter[],
  profile: ProjectProfile | undefined,
  preferred: string[],
  supported: string[],
): LibraryAdapter[] {
  const installed = profile?.libraries.value.map((library) => library.id) ?? [];
  const relevant = [...new Set([...installed, ...preferred])].filter((library) =>
    supported.includes(library),
  );
  if (relevant.length > 0) {
    return relevant
      .map((library) => adapterFor(adapters, library))
      .filter((adapter): adapter is LibraryAdapter => Boolean(adapter));
  }
  return libraryAdapters(adapters);
}
