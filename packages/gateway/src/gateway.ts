import { readFileSync } from "node:fs";
import { join } from "node:path";
import { adapterFor, buildKnowledgeBase, createDefaultAdapters, libraryAdapters, projectDesignTokens, type LibraryAdapter } from "@uigw/adapters";
import { checkSatisfiability, compileDesignMd } from "@uigw/design-md";
import { analyzeDesignConflicts, detectProject, profileNeedsInput } from "@uigw/profile";
import { matchIntent, toAlternatives, type MatchResult, type SelectionModel } from "@uigw/matcher";
import { compileScaffolds, verifyPage, verifyScaffold, withCompilation, type RenderAxeOptions } from "@uigw/verifier";
import { KnowledgeBase } from "@uigw/kb";
import { processLayers, type LayerOperation, type LayerProcessingResult, type LayerTree, type ComponentInstance, resolveComponentRefs } from "./layers";
import { createSkillLayerContext, executeSkillLayerOperations, type SkillLayerContext } from "@uigw/profile";
import {
  GatewayError,
  HandoffSchema,
  PolicySchema,
  SCHEMA_VERSION,
  SUPPORTED_SCHEMA_VERSIONS,
  attachResultHash,
  blockingIssues,
  createLease,
  hashDesignMd,
  hashHandoff,
  hashProfile,
  InMemoryEventLog,
  iso,
  issuesForIntent,
  leaseIsExpired,
  missingInformationFor,
  newId,
  systemClock,
  toErrorPayload,
  validateSemantics,
  type Blocking,
  type Clock,
  type DependencyChange,
  type ErrorPayload,
  type EventLog,
  type GatewayResult,
  type Handoff,
  type Intent,
  type IntentResult,
  type Policy,
  type ProfileConflict,
  type ProjectProfile,
  type SubmitResponse,
  type VerificationReport,
} from "@uigw/protocol";
import { evaluateAcceptance } from "./acceptance";
import { composePage, type PageResponsiveMode } from "./composition";
import { computeConfidence, toConfidenceSignals } from "./confidence";

export interface GatewayOptions {
  adapters?: LibraryAdapter[];
  eventLog?: EventLog;
  clock?: Clock;
  owner?: string;
  leaseTtlMs?: number;
  model?: SelectionModel;
  /** Optional model used only when retrieval is ambiguous. */
  escalationModel?: SelectionModel;
  /** Top-two margin below which escalationModel runs. Default 0.08. */
  escalationThreshold?: number;
  sampleCount?: number;
  compile?: "auto" | "off" | "on";
  /** Used when a handoff carries no project_context. */
  projectDir?: string;
  detector?: (dir: string, options?: { clock?: Clock }) => ProjectProfile;
  maxRetries?: number;
  kbVersion?: string;
  /** Fixed KB (tests, tools). Default builds a fresh three-layer KB per handoff. */
  kb?: KnowledgeBase;
  /**
   * @deprecated Ignored since 0.2.0; bundle sizes were removed from ranking.
   * Accepted for one minor so callers do not break; removed in 0.3.0.
   */
  bundleSizeScoring?: boolean;
  /** Enable render + axe accessibility check (Phase 8). Optional; requires axe-core and jsdom. */
  renderAxe?: RenderAxeOptions;
}

type IntentOutcomeKind = "mapped" | "ambiguous" | "needs_input" | "error" | "quarantined";

interface IntentOutcome {
  intentId: string;
  kind: IntentOutcomeKind;
}

/**
 * In-process gateway. Protocol code owns every state transition; the matcher
 * and verifier only return data.
 */
export class Gateway {
  readonly owner: string;
  private readonly adapters: LibraryAdapter[];
  private readonly eventLog: EventLog;
  private readonly clock: Clock;
  private readonly leaseTtlMs: number;
  private readonly model?: SelectionModel;
  private readonly escalationModel?: SelectionModel;
  private readonly escalationThreshold: number;
  private readonly sampleCount: number;
  private readonly compileMode: "auto" | "off" | "on";
  private readonly projectDir?: string;
  private readonly detector: (dir: string, options?: { clock?: Clock }) => ProjectProfile;
  private readonly maxRetries: number;
  private readonly kbVersion: string;
  private readonly staticKb?: KnowledgeBase;
  private readonly renderAxe?: RenderAxeOptions;

  constructor(options: GatewayOptions) {
    this.adapters = options.adapters ?? createDefaultAdapters();
    this.clock = options.clock ?? systemClock;
    this.owner = options.owner ?? newId("gateway");
    this.eventLog = options.eventLog ?? new InMemoryEventLog(this.clock);
    this.leaseTtlMs = options.leaseTtlMs ?? 60_000;
    this.model = options.model;
    this.escalationModel = options.escalationModel;
    this.escalationThreshold = options.escalationThreshold ?? 0.08;
    this.sampleCount = options.sampleCount ?? 1;
    this.compileMode = options.compile ?? "auto";
    this.projectDir = options.projectDir;
    this.detector = options.detector ?? detectProject;
    this.maxRetries = Math.min(2, Math.max(0, options.maxRetries ?? 2));
    this.kbVersion = options.kbVersion ?? buildKnowledgeBase({ adapters: this.adapters }).version;
    this.staticKb = options.kb;
    this.renderAxe = options.renderAxe;
    if (options.projectDir) {
      // Ensure the directory exists at construction time; failures surface early.
      this.detector(options.projectDir, { clock: this.clock });
    }
  }

  get log(): EventLog {
    return this.eventLog;
  }

  get adaptersList(): LibraryAdapter[] {
    return [...this.adapters];
  }

  async submit(raw: unknown): Promise<SubmitResponse> {
    const parsed = HandoffSchema.safeParse(raw);
    if (!parsed.success) {
      return failure(
        "REJECTED",
        new GatewayError("INVALID_HANDOFF", "handoff failed schema validation", {
          details: {
            issues: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
          },
        }),
      );
    }
    const handoff = parsed.data;

    if (!SUPPORTED_SCHEMA_VERSIONS.includes(handoff.schema_version)) {
      return failure(
        "REJECTED",
        new GatewayError(
          "UNSUPPORTED",
          `schema_version "${handoff.schema_version}" is not supported; this gateway speaks ${SUPPORTED_SCHEMA_VERSIONS.join(", ")}`,
        ),
      );
    }

    const actualDesignHash = hashDesignMd(handoff.design_md);
    if (actualDesignHash !== handoff.design_md_hash) {
      return failure(
        "REJECTED",
        new GatewayError("INTEGRITY_MISMATCH", "design_md does not match the pinned design_md_hash", {
          details: { expected: handoff.design_md_hash, actual: actualDesignHash },
        }),
      );
    }

    const contentHash = hashHandoff(handoff);
    const existing = this.eventLog.project(handoff.handoff_id);
    if (existing) {
      if (existing.content_hash !== contentHash) {
        return failure(
          "REJECTED",
          new GatewayError("CONFLICT", `handoff_id "${handoff.handoff_id}" was already used with different content`, {
            details: { handoff_id: handoff.handoff_id, existing_content_hash: existing.content_hash },
          }),
        );
      }
      if (existing.state === "RETURNED" && existing.result) {
        return toSubmitResponse(existing.result);
      }
      if (existing.state === "IN_PROGRESS") {
        await this.expireIfNeeded(handoff.handoff_id);
        const recovered = this.eventLog.project(handoff.handoff_id);
        if (recovered?.result) return toSubmitResponse(recovered.result);
      }
      return failure(
        "FAILED",
        new GatewayError("LEASE_EXPIRED", `handoff "${handoff.handoff_id}" is already ${existing.state}`, {
          retryable: existing.state === "IN_PROGRESS",
          details: { state: existing.state },
        }),
      );
    }

    try {
      return await this.process(handoff, contentHash);
    } catch (error) {
      return this.handleUnexpected(handoff, error);
    }
  }

  async recoverExpired(): Promise<GatewayResult[]> {
    const results: GatewayResult[] = [];
    for (const handoffId of this.eventLog.listHandoffIds()) {
      const result = await this.expireIfNeeded(handoffId);
      if (result) results.push(result);
    }
    return results;
  }

  resultFor(handoffId: string): GatewayResult | undefined {
    return this.eventLog.project(handoffId)?.result;
  }

  private async process(handoff: Handoff, contentHash: string): Promise<SubmitResponse> {
    const startedAt = iso(this.clock.now());
    this.eventLog.append(handoff.handoff_id, [
      {
        type: "RECEIVED",
        actor: this.owner,
        payload: {
          content_hash: contentHash,
          correlation_id: handoff.correlation_id,
          design_md_hash: handoff.design_md_hash,
          kb_version: handoff.kb_version,
          started_at: startedAt,
        },
      },
    ]);

    const issues = validateSemantics(handoff);
    const fatal = issues.filter((issue) => issue.disposition === "reject_handoff");
    if (fatal.length > 0) {
      return this.reject(
        handoff,
        new GatewayError("INVALID_HANDOFF", "handoff is structurally valid but semantically impossible", {
          details: { issues: fatal.map((issue) => issue.message) },
        }),
      );
    }

    this.eventLog.append(handoff.handoff_id, [{ type: "VALIDATED", actor: this.owner }]);

    if (handoff.deadline && Date.parse(handoff.deadline) <= this.clock.now()) {
      this.eventLog.append(handoff.handoff_id, [
        { type: "ACCEPTED", actor: this.owner },
      ]);
      const project = this.resolveProfile(handoff);
      if (!project.ok) return this.reject(handoff, project.error);
      return this.recordResult(
        handoff,
        this.failureResult({
          handoff,
          outcome: "EXPIRED",
          startedAt,
          owner: this.owner,
          errors: [
            new GatewayError("LEASE_EXPIRED", `handoff deadline ${handoff.deadline} has already passed`, {
              details: { deadline: handoff.deadline },
            }).toPayload(),
          ],
          profile: project.profile,
        }),
        "deadline exceeded",
      );
    }

    const resolved = this.resolveProfile(handoff);
    if (!resolved.ok) return this.reject(handoff, resolved.error);
    const profile = resolved.profile;

    const design = compileDesignMd(handoff.design_md);
    const policy = mergePolicy(design, resolved.policy);
    if (design.errors.length > 0) {
      return this.reject(
        handoff,
        new GatewayError("INVALID_HANDOFF", "the Design MD could not be compiled", {
          details: { errors: design.errors.map((error) => `line ${error.line}: ${error.message}`) },
        }),
      );
    }

    const supportedLibraries = libraryAdapters(this.adapters).map((adapter) => adapter.capabilities.library);
    const satisfiability = checkSatisfiability({
      design,
      ...(profile ? { profile } : {}),
      supportedLibraries,
      ...(profile ? { installedLibraries: profile.libraries.value.map((library) => library.id) } : {}),
      mode: resolved.mode,
    });
    if (satisfiability.unsupported.length > 0) {
      return this.reject(
        handoff,
        new GatewayError("UNSUPPORTED", satisfiability.unsupported.map((entry) => entry.detail).join("; "), {
          details: { unsupported: satisfiability.unsupported },
        }),
      );
    }
    if (!satisfiability.satisfiable) {
      return this.reject(
        handoff,
        new GatewayError(
          "UNSATISFIABLE_CONSTRAINTS",
          satisfiability.contradictions.map((contradiction) => contradiction.detail).join("; "),
          {
            details: {
              contradictions: satisfiability.contradictions.map((contradiction) => ({
                code: contradiction.code,
                a: contradiction.a,
                b: contradiction.b,
              })),
            },
          },
        ),
      );
    }

    const targetAdapters = this.targetAdapters(profile, design.preferred_libraries, supportedLibraries);
    const framework = profile?.framework.value ?? "react";
    const unsupportedAdapter = targetAdapters.find((adapter) => !adapter.capabilities.frameworks.includes(framework));
    if (unsupportedAdapter) {
      return this.reject(
        handoff,
        new GatewayError(
          "UNSUPPORTED",
          `adapter "${unsupportedAdapter.capabilities.id}" does not support framework "${framework}"`,
          { details: { framework, adapter: unsupportedAdapter.capabilities.id } },
        ),
      );
    }

    const profileConflicts: ProfileConflict[] = [
      ...(profile?.conflicts ?? []),
      ...(profile ? analyzeDesignConflicts(profile, design) : []),
    ];
    const tokenProjection = projectDesignTokens(design, targetAdapters);

    this.eventLog.append(handoff.handoff_id, [{ type: "ACCEPTED", actor: this.owner }]);

    let kb: KnowledgeBase;
    try {
      kb = this.staticKb ?? buildKnowledgeBase({ adapters: this.adapters, ...(profile ? { profile } : {}), version: this.kbVersion });
      kb.assertFresh(handoff.kb_version);
    } catch (error) {
      return this.failWithLease(handoff, profile, profileConflicts, resolved.mode, error);
    }

    // Process layers (Figma-like layer operations)
    let layerResult: LayerProcessingResult | undefined;
    const layerOperations = (handoff.metadata?.layers as LayerOperation[]) ?? [];
    if (layerOperations.length > 0) {
      layerResult = await processLayers(handoff.wireframe, layerOperations, kb);
      // Use the enriched wireframe for downstream processing
      handoff.wireframe = layerResult.wireframe;
    }

    if (profile) {
      const missing = profileNeedsInput(profile);
      if (missing.length > 0) {
        return this.failWithLease(handoff, profile, profileConflicts, resolved.mode, undefined, {
          outcome: "NEEDS_INPUT",
          missingInformation: missing,
        });
      }
    }

    const lease = createLease(this.owner, this.leaseTtlMs, this.clock);
    // Atomically acquire lease to prevent race conditions in multi-process scenarios
    const acquired = this.eventLog.tryAcquireLease(handoff.handoff_id, lease);
    if (!acquired) {
      const existingLease = this.eventLog.getLease(handoff.handoff_id);
      return failure(
        "FAILED",
        new GatewayError(
          "LEASE_CONFLICT",
          `handoff "${handoff.handoff_id}" is locked by another process (owner: ${existingLease?.owner ?? "unknown"})`,
          { retryable: true, details: { existing_owner: existingLease?.owner, handoff_id: handoff.handoff_id } },
        ),
      );
    }
    this.eventLog.append(handoff.handoff_id, [
      { type: "STARTED", actor: this.owner, payload: { lease } },
    ]);

    const outcomes: IntentOutcome[] = [];
    const intentResults: IntentResult[] = [];
    const dependencyChanges = new Map<string, DependencyChange>();

    for (const intent of handoff.intents) {
      const intentIssues = issuesForIntent(issues, intent.id);
      const quarantine = intentIssues.filter((issue) => issue.disposition === "quarantine_intent");
      if (quarantine.length > 0) {
        outcomes.push({ intentId: intent.id, kind: "quarantined" });
        intentResults.push(
          this.errorIntentResult(intent, intentIssues, new GatewayError(
            "INVALID_HANDOFF",
            quarantine.map((issue) => issue.message).join("; "),
            { intentId: intent.id, details: { issues: quarantine.map((issue) => issue.code) } },
          )),
        );
        continue;
      }

      const missing = missingInformationFor(issues, intent.id);
      if (missing.length > 0) {
        outcomes.push({ intentId: intent.id, kind: "needs_input" });
        intentResults.push(this.unmappedIntentResult(intent, intentIssues, [], missing));
        continue;
      }

      const { result, kind, dependencies } = await this.runIntent({
        intent,
        handoff,
        design,
        kb,
        policy,
        ...(profile ? { profile } : {}),
        ...(profileConflicts.length > 0 ? { profileConflicts } : {}),
        ...(layerResult ? { layerTree: layerResult.layerTree, componentInstances: layerResult.componentInstances } : {}),
      });
      for (const dependency of dependencies) dependencyChanges.set(dependency.package, dependency);
      outcomes.push({ intentId: intent.id, kind });
      intentResults.push(result);
    }

    const wantsCompile =
      this.compileMode === "on" ||
      (this.compileMode === "auto" && handoff.acceptance_criteria.some((criterion) => criterion.type === "scaffolds_compile"));
    if (wantsCompile) {
      const mapped = intentResults.filter((intent) => intent.status === "mapped" && intent.scaffold);
      const libraries = mapped
        .map((intent) => intent.mappings[0]?.library)
        .filter((library): library is string => Boolean(library));
      const installPackages = this.collectInstallPackages(libraries);
      const compilation = compileScaffolds(
        mapped.map((intent) => ({ name: `intent_${intent.intent_id.replace(/[^a-zA-Z0-9]/g, "_")}`, code: intent.scaffold! })),
        Object.keys(installPackages).length > 0 ? { installPackages } : {},
      );
      const detail =
        compilation.diagnostics.length > 0
          ? `${compilation.detail}: ${compilation.diagnostics.slice(0, 5).join(" | ")}`
          : compilation.detail;
      for (const intent of intentResults) {
        if (intent.status === "mapped" && intent.verification) {
          intent.verification = withCompilation(intent.verification, compilation.compiled, detail);
        }
      }
    }

    const page = composePage(handoff, intentResults, {
      responsiveModeFor: (libraries) => pageResponsiveModeForLibraries(libraries, targetAdapters),
    });
    // A composed page is only as good as its checks: dead anchors, missing region
    // ids and unlabeled controls are caught here, before the caller sees it.
    if (page) {
      const checked = verifyPage({
        code: page.code,
        files: page.files.map((file) => ({ filename: file.filename, code: file.code })),
        ...(handoff.page_plan ? { page_plan: handoff.page_plan } : {}),
      });
      page.verification = {
        passed: checked.passed,
        checks: checked.checks,
        issues: checked.issues.map((issue) => ({
          code: issue.code,
          message: issue.message,
          ...(issue.file ? { file: issue.file } : {}),
          ...(issue.line !== undefined ? { line: issue.line } : {}),
        })),
      };
    }
    const pageFailed = page !== undefined && !page.verification?.passed;
    const warnings = intentResults.flatMap((intent) => intent.warnings ?? []);
    const completedAt = iso(this.clock.now());
    const outcome = this.aggregateOutcome(handoff, outcomes, intentResults);
    const summary = summarize(intentResults);
    const errors = intentResults
      .map((intent) => intent.error)
      .filter((error): error is ErrorPayload => Boolean(error));
    const missingInformation = intentResults.flatMap((intent) => intent.interpretation.missing_information);

    let result = attachResultHash({
      schema_version: SCHEMA_VERSION,
      handoff_id: handoff.handoff_id,
      correlation_id: handoff.correlation_id,
      outcome,
      started_at: startedAt,
      completed_at: completedAt,
      design_md_hash: handoff.design_md_hash,
      ...(profile?.hash ? { profile_hash: profile.hash } : {}),
      kb_version: kb.version,
      owner: this.owner,
      intents: intentResults,
      dependency_changes: [...dependencyChanges.values()],
      profile_conflicts: profileConflicts,
      acceptance: { checks: [], passed: false },
      errors,
      missing_information: missingInformation,
      summary,
      ...(layerResult ? { layerTree: layerResult.layerTree, componentInstances: layerResult.componentInstances } : {}),
      ...(handoff.page_plan ? { page_plan: handoff.page_plan } : {}),
      ...(page ? { page } : {}),
      ...(tokenProjection.length > 0 ? { token_projection: tokenProjection } : {}),
      ...(warnings.length > 0 ? { warnings } : {}),
    });

    const acceptance = evaluateAcceptance(result, handoff.acceptance_criteria);
    const finalOutcome =
      (!acceptance.passed || pageFailed) && outcome === "COMPLETED" ? "PARTIAL" : outcome;
    const blocking = blockingFor({
      outcome: finalOutcome,
      errors,
      missingInformation,
      acceptance,
      ...(page ? { page } : {}),
    });
    const { result_hash: _previousHash, ...resultBody } = result;
    result = attachResultHash({
      ...resultBody,
      outcome: finalOutcome,
      acceptance,
      ...(blocking ? { blocking } : {}),
    });

    return this.writeResult(handoff, result);
  }

  private async runIntent(input: {
    intent: Intent;
    handoff: Handoff;
    design: ReturnType<typeof compileDesignMd>;
    kb: KnowledgeBase;
    policy: Policy;
    profile?: ProjectProfile;
    profileConflicts?: ProfileConflict[];
    layerTree?: import("./layers").LayerTree;
    componentInstances?: import("./layers").ComponentInstance[];
  }): Promise<{ result: IntentResult; kind: IntentOutcomeKind; dependencies: DependencyChange[] }> {
    const { intent, design, kb, policy, profile, layerTree, componentInstances } = input;
    const excluded: string[] = [];
    let lastFailures: string[] = [];
    let dependencies: DependencyChange[] = [];
    let attempts = 0;
    let lastMatch: MatchResult | undefined;

    // Execute skill layer operations if profile has layer-aware skills
    let currentLayerTree = layerTree;
    let currentComponentInstances = componentInstances;
    if (profile && layerTree && componentInstances) {
      const skillContext = createSkillLayerContext(layerTree, componentInstances);
      const allLayerOps: LayerOperation[] = [];
      for (const skill of profile.skills.value ?? []) {
        if (skill.layerOperations && skill.layerOperations.length > 0) {
          allLayerOps.push(...skill.layerOperations);
        }
      }
      if (allLayerOps.length > 0) {
        currentLayerTree = executeSkillLayerOperations(skillContext, allLayerOps);
        // Re-resolve component instances after layer operations
        currentComponentInstances = resolveComponentRefs(currentLayerTree, kb);
      }
    }

    while (attempts <= this.maxRetries) {
      attempts += 1;
      const match: MatchResult = await matchIntent({
        intent,
        kb,
        design,
        policy,
        adapters: this.adapters,
        ...(profile ? { profile } : {}),
        ...(this.model ? { model: this.model } : {}),
        ...(this.escalationModel ? { escalationModel: this.escalationModel } : {}),
        escalationThreshold: this.escalationThreshold,
        sampleCount: this.sampleCount,
        ...(excluded.length > 0 ? { exclude: excluded } : {}),
        ...(lastFailures.length > 0 ? { feedback: lastFailures } : {}),
        ...(currentLayerTree ? { layerTree: currentLayerTree } : {}),
        ...(currentComponentInstances ? { componentInstances: currentComponentInstances } : {}),
      });

      lastMatch = match;
      dependencies = match.dependency_changes;

      if (match.status === "selected" && match.candidate && match.mapping && match.scaffold) {
        const verification = verifyScaffold({
          code: match.scaffold,
          entry: match.candidate.entry,
          mapping: match.mapping,
          intent,
          design,
          kb,
          ...(match.adapter_checks ? { adapter_checks: match.adapter_checks } : {}),
          ...(this.renderAxe ? { renderAxeOptions: this.renderAxe } : {}),
        });
        if (verification.passed) {
          const confidence = computeConfidence(match.signals, attempts === 1);
          const interpretation = {
            intent_id: intent.id,
            summary: `${intent.intent_type} intent mapped to ${match.mapping.component_id}`,
            assumed: match.notes ? [match.notes] : [],
            missing_information: [] as string[],
            elements: intent.elements,
          };
          return {
            kind: "mapped",
            dependencies,
            result: {
              intent_id: intent.id,
              status: "mapped",
              interpretation,
              mappings: [match.mapping],
              alternatives: toAlternatives(match.candidates, match.mapping.component_id),
              scaffold: match.scaffold,
              coverage: verification.coverage,
              confidence,
              confidence_signals: toConfidenceSignals(match.signals, attempts === 1),
              verification: verification.report,
              ...(match.warnings && match.warnings.length > 0 ? { warnings: match.warnings } : {}),
            },
          };
        }
        lastFailures = verification.failures;
        excluded.push(match.candidate.entry.component_id);
        continue;
      }

      if (match.status === "needs_approval") {
        return {
          kind: "needs_input",
          dependencies,
          result: this.unmappedIntentResult(
            intent,
            [],
            match.candidates.map((candidate) => ({
              component_id: candidate.entry.component_id,
              library: candidate.entry.library,
              score: candidate.score,
              reason: candidate.reasons.join("; "),
            })),
            match.missing_information,
            match,
          ),
        };
      }

      if (match.status === "ambiguous") {
        return {
          kind: "ambiguous",
          dependencies: [],
          result: this.unmappedIntentResult(
            intent,
            [],
            match.candidates.map((candidate) => ({
              component_id: candidate.entry.component_id,
              library: candidate.entry.library,
              score: candidate.score,
              reason: candidate.reasons.join("; "),
            })),
            [],
            match,
          ),
        };
      }

      return {
        kind: match.status === "unmapped" && match.missing_information.length > 0 ? "needs_input" : "error",
        dependencies,
        result: this.unmappedIntentResult(
          intent,
          [],
          match.candidates.map((candidate) => ({
            component_id: candidate.entry.component_id,
            library: candidate.entry.library,
            score: candidate.score,
            reason: candidate.reasons.join("; "),
          })),
          match.missing_information,
          match,
        ),
      };
    }

    const closest = lastMatch?.candidates[0];
    const closestLabel = closest
      ? `${closest.entry.component_id} (${closest.reasons.slice(0, 2).join("; ")})`
      : "no candidate was close enough to try";
    const firstFailure = lastFailures[0];
    const suggestedFix = closest
      ? `Make ${closest.entry.component_id} pass verification: ${firstFailure ?? "see failures"}`
      : "Add a local component for this intent, or relax the Design MD constraint that excluded the library";
    const failure = new GatewayError(
      "NO_MATCH",
      `no candidate satisfied verification after ${attempts} attempt(s); closest was ${closestLabel}` +
        (firstFailure ? `, rejected because: ${firstFailure}` : ""),
      {
        intentId: intent.id,
        details: {
          closest_candidate: closest?.entry.component_id ?? null,
          tried: [...excluded],
          failures: lastFailures.slice(0, 6),
          suggested_fix: [suggestedFix],
        },
      },
    );
    return {
      kind: "error",
      dependencies,
      result: {
        ...this.unmappedIntentResult(intent, [], [], [], undefined, lastFailures),
        status: "error",
        error: failure.toPayload(),
      },
    };
  }

  private unmappedIntentResult(
    intent: Intent,
    issues: ReturnType<typeof validateSemantics>,
    alternatives: IntentResult["alternatives"],
    missingInformation: string[],
    match?: MatchResult,
    failures: string[] = [],
  ): IntentResult {
    const signals = match?.signals ?? { retrieval_score: 0, margin: 0, sample_agreement: null };
    return {
      intent_id: intent.id,
      status: "unmapped",
      interpretation: {
        intent_id: intent.id,
        summary: `${intent.intent_type} intent could not be mapped`,
        assumed: [
          ...(failures.length > 0 ? [`verifier rejected every candidate: ${failures.slice(0, 3).join(" | ")}`] : []),
        ],
        missing_information: missingInformation,
        elements: intent.elements,
      },
      mappings: [],
      alternatives,
      scaffold: null,
      coverage: null,
      confidence: computeConfidence(signals, false),
      confidence_signals: toConfidenceSignals(signals, false),
      verification: null,
      ...(match?.warnings && match.warnings.length > 0 ? { warnings: match.warnings } : {}),
      ...(issues.length > 0
        ? {
            error: new GatewayError("INVALID_HANDOFF", issues.map((issue) => issue.message).join("; "), {
              intentId: intent.id,
            }).toPayload(),
          }
        : {}),
    };
  }

  private errorIntentResult(
    intent: Intent,
    _issues: ReturnType<typeof validateSemantics>,
    error: GatewayError,
  ): IntentResult {
    return {
      intent_id: intent.id,
      status: "error",
      interpretation: {
        intent_id: intent.id,
        summary: `${intent.intent_type} intent was quarantined`,
        assumed: [],
        missing_information: [],
        elements: intent.elements,
      },
      mappings: [],
      alternatives: [],
      scaffold: null,
      coverage: null,
      confidence: 0,
      confidence_signals: {
        retrieval_score: 0,
        margin: 0,
        first_pass_verified: false,
        sample_agreement: null,
      },
      verification: null,
      error: error.toPayload(),
    };
  }

  private aggregateOutcome(handoff: Handoff, outcomes: IntentOutcome[], intents: IntentResult[]): GatewayResult["outcome"] {
    const total = outcomes.length;
    const mapped = outcomes.filter((outcome) => outcome.kind === "mapped").length;
    const needsInput = outcomes.some((outcome) => outcome.kind === "needs_input");
    const ambiguous = outcomes.some((outcome) => outcome.kind === "ambiguous");

    if (total > 0 && mapped === total) return "COMPLETED";
    if (mapped > 0) return handoff.strict ? "FAILED" : "PARTIAL";
    if (needsInput) return "NEEDS_INPUT";
    if (ambiguous) return "AMBIGUOUS";
    if (intents.length > 0 && intents.every((intent) => intent.status === "unmapped" && intent.interpretation.missing_information.length > 0)) {
      return "NEEDS_INPUT";
    }
    return "FAILED";
  }

  private resolveProfile(
    handoff: Handoff,
  ):
    | { ok: true; profile?: ProjectProfile; policy: Policy; mode: "greenfield" | "existing" }
    | { ok: false; error: GatewayError } {
    const context = handoff.project_context;
    if (context) {
      const actual = hashProfile(context.profile);
      if (actual !== context.profile.hash) {
        return {
          ok: false,
          error: new GatewayError("INTEGRITY_MISMATCH", "project profile does not match profile_hash", {
            details: { expected: context.profile.hash, actual },
          }),
        };
      }
      return {
        ok: true,
        profile: context.profile,
        policy: PolicySchema.parse(context.policy ?? {}),
        mode: context.mode ?? context.profile.mode,
      };
    }

    if (this.projectDir) {
      try {
        const profile = this.detector(this.projectDir, { clock: this.clock });
        return { ok: true, profile, policy: PolicySchema.parse({}), mode: profile.mode };
      } catch (error) {
        return {
          ok: false,
          error: new GatewayError("INVALID_HANDOFF", `could not detect project profile: ${(error as Error).message}`),
        };
      }
    }

    return { ok: true, policy: PolicySchema.parse({}), mode: "greenfield" };
  }

  private targetAdapters(profile: ProjectProfile | undefined, preferred: string[], supportedLibraries: string[]): LibraryAdapter[] {
    const installed = profile?.libraries.value.map((library) => library.id) ?? [];
    const relevant = [...new Set([...installed, ...preferred])].filter((library) => supportedLibraries.includes(library));
    if (relevant.length > 0) {
      return relevant
        .map((library) => adapterFor(this.adapters, library))
        .filter((adapter): adapter is LibraryAdapter => Boolean(adapter));
    }
    return libraryAdapters(this.adapters);
  }

  /** Collect npm package names and installed versions for the libraries used by mapped intents. */
  private collectInstallPackages(libraries: string[]): Record<string, string> {
    if (!this.projectDir) return {};
    const packageJsonPath = join(this.projectDir, "package.json");
    let packageJson: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    try {
      packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
    } catch {
      return {};
    }
    const allDeps = { ...(packageJson.dependencies ?? {}), ...(packageJson.devDependencies ?? {}) };
    const installPackages: Record<string, string> = {};
    const uniqueLibraries = [...new Set(libraries)];
    for (const library of uniqueLibraries) {
      const adapter = adapterFor(this.adapters, library);
      if (!adapter?.capabilities.package_name) continue;
      const version = allDeps[adapter.capabilities.package_name];
      if (version) {
        installPackages[adapter.capabilities.package_name] = version;
      }
    }
    return installPackages;
  }

  private async failWithLease(
    handoff: Handoff,
    profile: ProjectProfile | undefined,
    profileConflicts: ProfileConflict[],
    mode: "greenfield" | "existing",
    error?: unknown,
    options: { outcome?: GatewayResult["outcome"]; missingInformation?: string[] } = {},
  ): Promise<SubmitResponse> {
    void mode;
    const startedAt = iso(this.clock.now());
    this.eventLog.append(handoff.handoff_id, [
      { type: "STARTED", actor: this.owner, payload: { lease: createLease(this.owner, this.leaseTtlMs, this.clock) } },
    ]);
    const errors = error ? [toErrorPayload(error)] : [];
    const result = this.failureResult({
      handoff,
      outcome: options.outcome ?? "FAILED",
      startedAt,
      owner: this.owner,
      errors,
      profile,
      profileConflicts,
      missingInformation: options.missingInformation ?? [],
    });
    return this.writeResult(handoff, result);
  }

  private failureResult(input: {
    handoff: Handoff;
    outcome: GatewayResult["outcome"];
    startedAt: string;
    owner: string;
    errors: ErrorPayload[];
    profile?: ProjectProfile;
    profileConflicts?: ProfileConflict[];
    missingInformation?: string[];
  }): GatewayResult {
    const { handoff } = input;
    const blocking = blockingFor({
      outcome: input.outcome,
      errors: input.errors,
      missingInformation: input.missingInformation ?? [],
      acceptance: { checks: [], passed: false },
    });
    return attachResultHash({
      schema_version: SCHEMA_VERSION,
      handoff_id: handoff.handoff_id,
      correlation_id: handoff.correlation_id,
      outcome: input.outcome,
      started_at: input.startedAt,
      completed_at: iso(this.clock.now()),
      design_md_hash: handoff.design_md_hash,
      ...(input.profile?.hash ? { profile_hash: input.profile.hash } : {}),
      kb_version: handoff.kb_version,
      owner: input.owner,
      intents: [],
      dependency_changes: [],
      profile_conflicts: input.profileConflicts ?? input.profile?.conflicts ?? [],
      acceptance: { checks: [], passed: false },
      errors: input.errors,
      missing_information: input.missingInformation ?? [],
      summary: { mapped: 0, unmapped: 0, errored: 0, high_confidence: 0, low_confidence: 0 },
      ...(blocking ? { blocking } : {}),
    });
  }

  private async handleUnexpected(handoff: Handoff, error: unknown): Promise<SubmitResponse> {
    const projection = this.eventLog.project(handoff.handoff_id);
    const payload = toErrorPayload(error);
    if (projection?.state === "IN_PROGRESS") {
      const lease = this.eventLog.getLease(handoff.handoff_id);
      if (lease && !leaseIsExpired(lease, this.clock.now())) {
        const result = this.failureResult({
          handoff,
          outcome: "FAILED",
          startedAt: projection.created_at,
          owner: this.owner,
          errors: [payload],
        });
        return this.writeResult(handoff, result);
      }
    }
    if (projection && projection.state !== "RETURNED") {
      try {
        this.eventLog.append(handoff.handoff_id, [
          { type: "REJECTED", actor: this.owner, payload: { reason: payload.message, code: payload.code } },
          { type: "RETURNED", actor: this.owner, payload: {} },
        ]);
      } catch {
        // The protocol state could not be advanced; report the original failure.
      }
    }
    return failure("FAILED", new GatewayError("INTERNAL", payload.message, { retryable: false }));
  }

  private async expireIfNeeded(handoffId: string): Promise<GatewayResult | undefined> {
    const projection = this.eventLog.project(handoffId);
    if (!projection || projection.state !== "IN_PROGRESS") return undefined;

    // Check lease from the dedicated lease table (more reliable for cross-process)
    let lease = this.eventLog.getLease(handoffId);
    
    // Fallback to projection lease for in-memory logs or tests that don't use the lease table
    if (!lease && projection.lease) {
      lease = {
        lease_id: projection.lease.lease_id,
        owner: projection.lease.owner,
        acquired_at: projection.lease.acquired_at,
        expires_at: projection.lease.expires_at,
        ttl_ms: projection.lease.ttl_ms,
        version: 1,
      };
    }
    
    if (!lease) return undefined;
    if (!leaseIsExpired(lease, this.clock.now())) return undefined;

    // Lease is expired - we can now expire this handoff
    const received = this.eventLog.read(handoffId).find((event) => event.type === "RECEIVED");
    const payload = received?.payload ?? {};
    const result = attachResultHash({
      schema_version: SCHEMA_VERSION,
      handoff_id: handoffId,
      correlation_id: typeof payload.correlation_id === "string" ? payload.correlation_id : "unknown",
      outcome: "EXPIRED",
      started_at: typeof payload.started_at === "string" ? payload.started_at : projection.created_at,
      completed_at: iso(this.clock.now()),
      design_md_hash: typeof payload.design_md_hash === "string" ? payload.design_md_hash : "0".repeat(64),
      kb_version: typeof payload.kb_version === "string" ? payload.kb_version : this.kbVersion,
      owner: this.owner,
      intents: [],
      dependency_changes: [],
      profile_conflicts: [],
      acceptance: { checks: [], passed: false },
      errors: [
        new GatewayError(
          "LEASE_EXPIRED",
          `lease held by ${lease.owner} expired at ${lease.expires_at}; ownership returns with EXPIRED`,
          { details: { lease_id: lease.lease_id, owner: lease.owner } },
        ).toPayload(),
      ],
      missing_information: [],
      summary: { mapped: 0, unmapped: 0, errored: 0, high_confidence: 0, low_confidence: 0 },
    });

    this.eventLog.append(handoffId, [
      { type: "RESULT", actor: this.owner, payload: { outcome: "EXPIRED", result, result_hash: result.result_hash } },
      { type: "RETURNED", actor: this.owner, payload: { result_hash: result.result_hash } },
    ]);
    return result;
  }

  private reject(handoff: Handoff, error: GatewayError): SubmitResponse {
    try {
      this.eventLog.append(handoff.handoff_id, [
        { type: "REJECTED", actor: this.owner, payload: { reason: error.message, code: error.code } },
        { type: "RETURNED", actor: this.owner, payload: {} },
      ]);
    } catch {
      // Nothing else can be done if the log refuses the rejection.
    }
    return failure("REJECTED", error);
  }

  private recordResult(handoff: Handoff, result: GatewayResult, _reason: string): SubmitResponse {
    return this.writeResult(handoff, result);
  }

  private writeResult(handoff: Handoff, result: GatewayResult): SubmitResponse {
    this.eventLog.append(handoff.handoff_id, [
      { type: "RESULT", actor: this.owner, payload: { outcome: result.outcome, result, result_hash: result.result_hash } },
      { type: "RETURNED", actor: this.owner, payload: { result_hash: result.result_hash } },
    ]);
    return toSubmitResponse(result);
  }
}

export function createGateway(options: GatewayOptions = {}): Gateway {
  return new Gateway(options);
}

/** Design MD policy fields the design set explicitly win over project defaults. */
function mergePolicy(design: ReturnType<typeof compileDesignMd>, contextPolicy: Policy): Policy {
  return PolicySchema.parse({
    reuse_order:
      design.policy_sources.reuse_order === "design" ? design.policy.reuse_order : contextPolicy.reuse_order,
    new_dependencies:
      design.policy_sources.new_dependencies === "design"
        ? design.policy.new_dependencies
        : contextPolicy.new_dependencies,
    on_conflict:
      design.policy_sources.on_conflict === "design" ? design.policy.on_conflict : contextPolicy.on_conflict,
  });
}

function pageResponsiveModeForLibraries(
  libraries: string[],
  adapters: LibraryAdapter[],
): PageResponsiveMode {
  const counts = new Map<string, number>();
  for (const library of libraries) {
    counts.set(library, (counts.get(library) ?? 0) + 1);
  }
  const library = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  if (!library) return "html";
  const adapter =
    library === "local"
      ? adapters.find((entry) => entry.capabilities.library !== "local") ??
        adapters.find((entry) => entry.capabilities.library === library)
      : adapters.find((entry) => entry.capabilities.library === library);
  if (!adapter) return "html";
  if (adapter.capabilities.library === "mui") return "mui";
  if (adapter.capabilities.library === "chakra") return "chakra";
  if (adapter.capabilities.library === "mantine") return "mantine";
  if (adapter.capabilities.styling.includes("tailwind")) return "tailwind";
  return "html";
}

function summarize(intents: IntentResult[]): GatewayResult["summary"] {
  const mapped = intents.filter((intent) => intent.status === "mapped").length;
  const errored = intents.filter((intent) => intent.status === "error").length;
  return {
    mapped,
    unmapped: intents.length - mapped - errored,
    errored,
    high_confidence: intents.filter((intent) => intent.confidence >= 0.8).length,
    low_confidence: intents.filter((intent) => intent.confidence < 0.55).length,
  };
}

function failure(outcome: "REJECTED" | "FAILED" | "EXPIRED", error: GatewayError): SubmitResponse {
  const payload = error.toPayload();
  return {
    ok: false,
    outcome,
    result: null,
    error: payload,
    blocking: {
      kind: "error",
      code: payload.code,
      message: payload.message,
      retryable: payload.retryable,
      fix: fixForCode(payload.code),
    },
  };
}

/**
 * `ok` is true only for COMPLETED. Every other outcome carries its result so the
 * caller can still read mappings, alternatives and missing information, plus a
 * single `blocking` cause.
 */
function toSubmitResponse(result: GatewayResult): SubmitResponse {
  if (result.outcome === "COMPLETED") return { ok: true, outcome: "COMPLETED", result, error: null };
  const error = result.errors[0] ?? null;
  return {
    ok: false,
    outcome: result.outcome,
    result,
    error,
    blocking:
      result.blocking ??
      blockingFor({
        outcome: result.outcome,
        errors: result.errors,
        missingInformation: result.missing_information,
        acceptance: result.acceptance,
        ...(result.page ? { page: result.page } : {}),
      }) ?? {
        kind: "error",
        code: "INTERNAL",
        message: `handoff ended ${result.outcome}`,
        retryable: false,
        fix: [],
      },
  };
}

function blockingFor(input: {
  outcome: GatewayResult["outcome"];
  errors: ErrorPayload[];
  missingInformation: string[];
  acceptance: GatewayResult["acceptance"];
  page?: GatewayResult["page"];
}): Blocking | undefined {
  if (input.outcome === "COMPLETED") return undefined;

  if (input.outcome === "NEEDS_INPUT" || input.outcome === "AMBIGUOUS") {
    const questions = input.missingInformation;
    return {
      kind: "input",
      code: input.outcome,
      message: questions[0] ?? `the gateway needs input before it can finish (${input.outcome})`,
      retryable: false,
      fix:
        questions.length > 1
          ? questions.slice(1)
          : ["Answer `missing_information`, rebuild the handoff, and resubmit."],
    };
  }

  const failedPageIssue =
    input.page?.verification && !input.page.verification.passed
      ? input.page.verification.issues[0]
      : undefined;
  if (input.outcome === "PARTIAL" && failedPageIssue) {
    return {
      kind: "page_check",
      code: failedPageIssue.code,
      message: failedPageIssue.message,
      retryable: false,
      fix: ["Fix the page plan or nav targets so the composed page passes its checks, then resubmit."],
    };
  }

  const error = input.errors[0];
  if (error) {
    return {
      kind: "error",
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      fix: fixForCode(error.code),
      ...(error.intent_id ? { intent_id: error.intent_id } : {}),
    };
  }

  if (!input.acceptance.passed) {
    const failed = input.acceptance.checks.filter((check) => !check.passed).map((check) => check.criterion);
    return {
      kind: "acceptance",
      code: "ACCEPTANCE_FAILED",
      message:
        failed.length > 0
          ? `acceptance criteria failed: ${failed.join(", ")}`
          : "no acceptance criterion passed",
      retryable: false,
      fix: ["Satisfy the failed criteria, or change acceptance_criteria if the criteria are wrong."],
    };
  }

  return undefined;
}

/** Concrete next step per error code. Kept short enough to paste into a report. */
function fixForCode(code: ErrorPayload["code"]): string[] {
  switch (code) {
    case "KB_STALE":
      return ["Call describe_kb and rebuild with the returned kb_version."];
    case "INTEGRITY_MISMATCH":
      return ["Re-detect the project and rebuild the handoff; do not reuse the stale pins."];
    case "INVALID_HANDOFF":
      return ["Fix the handoff fields named in details.issues and resubmit."];
    case "UNSATISFIABLE_CONSTRAINTS":
      return ["Resolve the contradiction in the Design MD or ask the user which constraint wins."];
    case "UNSUPPORTED":
      return ["Use a supported library, schema_version or framework."];
    case "CONFLICT":
      return ["Reuse a new handoff_id; an existing id belongs to different content."];
    case "NO_MATCH":
      return ["Add a local component, relax the constraint that excluded the library, or pre-register a verified package."];
    case "LEASE_EXPIRED":
    case "LEASE_CONFLICT":
      return ["Call get_handoff, wait for ownership, then resubmit."];
    default:
      return [];
  }
}
