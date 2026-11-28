# UI Gateway: Final Project Roadmap

Prepared 24 November 2026. Consolidates the protocol, safeguard, and project-compatibility decisions into one plan.

## 1. Purpose and scope

The UI Gateway receives a structured handoff (a Design MD plus wireframe intents, optionally with a project profile) and returns verified UI component mappings from any supported library. It enforces constraints in code, fails closed when it cannot answer safely, and returns ownership of every handoff to its caller.

**Library-agnostic.** shadcn/ui is the first adapter, not the only one. v1 commits to two adapters passing one conformance suite; the second is chosen by the Day-1 source-discovery spike.

**Project-aware.** When a project already has UI libraries, local components, or UI skills, the gateway detects them and stays compatible. Mode is `greenfield` or `existing`, auto-detected and overridable by flag.

**Assumptions.** One developer, about 10 to 15 hours a week, TypeScript monorepo, Zod as the single schema source. You build both the gateway and the orchestrator.

## 2. Success metrics

Thresholds are written down before the first eval run so they cannot be tuned to the result.

| Metric | Target |
| --- | --- |
| Schema validity of outputs (after validation) | 100% |
| Hallucinated component, import, or prop (after verifier) | 0% by construction |
| Hard-constraint violations | 0% |
| Verifier recall (mutation-tested) | Measured and tracked |
| Acceptable-set hit rate vs plain-Claude baseline | Target set after the baseline run |
| Silent-wrong rate (wrong and high confidence) | Minimized; the headline number |

Statistical caution: with about 100 labeled items and roughly 80% accuracy, the 95% interval is about plus or minus 8 points. Report intervals and trust only large gaps.

## 3. Locked design decisions

- Fail closed. Deterministic normalizations are recorded; meaning is never guessed.
- The LLM only selects from candidate IDs that code has vetted. Code writes imports, variants, and state transitions.
- Per-intent isolation. One corrupted intent never sinks the rest. Default is partial results with typed per-intent errors; `strict` is opt-in.
- Outcomes: `COMPLETED`, `PARTIAL`, `NEEDS_INPUT`, `AMBIGUOUS`, `FAILED`, `EXPIRED`.
- Confidence is computed from signals (retrieval score, margin, first-pass verification, sample agreement), never self-reported.
- All free text (wireframe notes, descriptions, project skills) is untrusted data and never sits in an instruction position.
- Only protocol code transitions state. The LLM stage returns a result object and nothing more.

## 4. Architecture

```
packages/
  protocol/      schemas, state machine, lease, idempotency, event log (SQLite)
  design-md/     parser, normalizer, constraint compiler, satisfiability check
  profile/       project detector, provenance and confidence, conflict detection
  kb/            adapter interface, ingestion, entries, staleness, import verifier
  adapters/      shadcn, second library, local-components adapter
  matcher/       filter, rank, LLM closed-ID selection, scaffold
  verifier/      schema, KB existence, tsc sandbox, prop AST check, coverage, lint
  gateway/       wires the above; in-process API
  orchestrator/  your caller: builds handoffs, tracks ownership, re-verifies results
  transports/    mcp and cli
evals/           fixtures, mutation harness, golden set, baseline runner
```

Dependencies point one way. `protocol` and `design-md` know nothing about the LLM, so they stay exhaustively testable.

## 5. Protocol layer

**State machine.** `CREATED, VALIDATED, ACCEPTED, IN_PROGRESS`, then a terminal state (`COMPLETED`, `PARTIAL`, `NEEDS_INPUT`, `AMBIGUOUS`, `FAILED`, `EXPIRED`, `REJECTED`, `CANCELLED`), then `RETURNED`. Illegal transitions throw.

**Invariants.** One owner at a time. `RETURNED` is the only exit. Terminal states are immutable. Same `handoff_id` with the same content hash is idempotent; with a different hash it is a conflict.

**Lease.** Ownership is a lease with a TTL and an injectable clock. If the gateway dies mid-task the lease expires and ownership returns with `EXPIRED`.

**Persistence.** Append-only SQLite event log with a hash chain. State is derived by replay. A result and its ownership-return transition are written in one transaction.

**Envelope.** `schema_version`, `correlation_id`, `parent_handoff_id`, `deadline`, `design_md_hash`, `profile_hash`. Acceptance criteria are typed predicates (for example `all_intents_mapped`, `scaffolds_compile`, `max_new_dependencies`, `no_forbidden_patterns`), checked by the gateway before returning and re-checked by the caller on receipt.

**Error taxonomy** (each with a `retryable` flag): `INVALID_HANDOFF`, `INTEGRITY_MISMATCH`, `UNSATISFIABLE_CONSTRAINTS`, `NO_MATCH`, `KB_STALE`, `LEASE_EXPIRED`, `UNSUPPORTED`, `INTERNAL`.

**Versioning.** Additive changes are minor; anything else is major. The gateway rejects versions it does not speak.

## 6. Library-agnostic and project-aware design

### Adapter interface

```
LibraryAdapter {
  detect(project)      installed? version? how is it used?
  ingest(source)       KB entries with provenance tier
  tokenMap(designMd)   Design MD tokens to the library's theme config
  scaffoldRules()      import style, composition patterns
  verify(scaffold)     tsc and AST checks specific to the library
  capabilities         frameworks, styling systems, tier, verification level
}
```

Unsupported framework or styling combinations return a typed `UNSUPPORTED` instead of a guess. Non-React frameworks need their own compilers (vue-tsc, svelte-check) and are post-v1.

### Source-quality ladder

| Tier | Source | Verifier trust |
| --- | --- | --- |
| A | Published TypeScript types / `.d.ts` | Authoritative |
| B | Library registry or manifest | Authoritative for what it covers |
| C | Source parsing (ts-morph, `cva`) | Authoritative if it compiles |
| D | Docs scraping | Advisory only; never used by the verifier |

Every mapping carries `verification_level` (`derived`, `partial`, `advisory`). Licenses are recorded per library, and the KB stores metadata rather than copied source. What shadcn and other libraries publish is unverified, which is why Phase 0 includes a source-discovery spike with a pre-decided fallback.

### Existing-project mode

A detector scans `package.json`, the lockfile, `components.json`, Tailwind or theme config, local component directories, and any project-level skill or convention files. It produces a profile where every field has provenance and confidence, and the handoff pins its hash. Low confidence returns `NEEDS_INPUT`.

**Three KB layers, default reuse order:**

1. Local components (the project's own wrappers and design system, derived with ts-morph)
2. Installed libraries (from `node_modules` types)
3. Catalog libraries (not installed; candidates only)

**Policy fields:**

```
project_context.policy {
  reuse_order: ["local", "installed", "new"],
  new_dependencies: "forbid" | "ask" | "allow",   // default for existing: "ask"
  on_conflict: "project" | "design_md" | "ask"    // default: "ask"
}
```

**Conflicts handled explicitly.** If the Design MD prefers one library but the project uses another, `preferred_libraries` becomes soft and the conflict is reported; tokens map through the project library's `tokenMap`. Two styling systems in one project are flagged, never mixed silently. A required new dependency appears in `dependency_changes` and respects the policy.

**Existing UI skills.** Prose skills cannot be machine-enforced, so they are advisory, untrusted context in a bounded slot of the LLM stage. They can influence selection among vetted candidates but never override hard constraints. Rules that must be enforced belong in the Design MD or project policy, and the gateway can suggest promoting recurring skill rules into constraints. Contradictions with the Design MD appear in `profile_conflicts`.

### Schema additions

Handoff: `project_context` and policy, `intent_type` enum with structured attributes (`blocking`, `content_size`, `interaction`), tree-shaped wireframe, `kb_version` pin. Output: `interpretation` receipt per intent, ranked `alternatives`, `source` per mapping (`local`, `installed`, `new`), `dependency_changes`, `profile_conflicts`, `verification_level`, computed `confidence`, `profile_hash`.

## 7. Edge cases and safeguards

### Corrupted or bad input

| Kind | Detection | Response |
| --- | --- | --- |
| Structural (truncated JSON, wrong types) | Zod parse | `INVALID_HANDOFF` |
| Integrity (altered or cut in transit) | Content hash, pinned `design_md_hash` | `INTEGRITY_MISMATCH`, retryable |
| Semantic (duplicate ids, empty elements, impossible nesting, cross-field contradiction) | Validators beyond the schema, shared with the producer | Per-intent error, quarantine that intent |
| Adversarial (instructions inside free text) | Free text never in an instruction position | Can only change which vetted candidate is chosen |
| Ambiguous but valid | Underspecification check | `NEEDS_INPUT` naming what is missing |

The gateway returns an interpretation receipt for each intent so the caller can diff the gateway's understanding against what it meant to send.

### Hallucinations

| Failure | Defense |
| --- | --- |
| Nonexistent component or import | Imports and variants filled from the KB, never written by the LLM |
| Real component, invented prop or variant | AST check against KB entries plus `tsc` against pinned types |
| Unlisted or lookalike package | Dependency allowlist from the chosen libraries |
| Violates constraints while compiling | Lint rules compiled from the Design MD |
| Silently dropped or invented element | Coverage check in both directions between intent elements and scaffold |
| Fabricated rationale | Verifiable parts generated by code; LLM prose labeled non-authoritative |
| Truncated model output | Schema-constrained output; length-limited stops are hard failures |

Retries feed structured verifier errors back, cap at two, and never relax a constraint. After the cap the result is `PARTIAL` or `FAILED`.

### Honest residual

"Compiles and satisfies constraints" is not the same as "is the best component." The mitigations are rule-based selection for common cases, abstention when the top-two margin is small, sample agreement, calibration against a golden set, and an optional render and axe layer. What remains is measured as the silent-wrong rate rather than assumed to be zero. Semantic errors inside an internally consistent wireframe are only catchable at the producer.

## 8. Risk register

| Risk | Safeguards | Gate |
| --- | --- | --- |
| Matcher is unproven | Baseline harness built first, pre-registered thresholds, dev/test split, capability ladder (rules, then LLM select, then sampling and render), published competence map, model pinning with automatic eval re-run | Phase 6 decision gate |
| Golden-set labeling is tedious | Keyboard-only labeling CLI, 10 intents a day tracked in CI, mined real-code pairs per library, coverage matrix, 15% relabel for self-agreement, blind-labeled subset to measure LLM anchoring | Phase 6 cannot start until 100 dev and 40 test items meet coverage minimums |
| Registry and source metadata uncertain | Day-1 spike per library, source-quality ladder, pre-decided fallback, `verification_level` in output, license check | Tier assigned before Phase 4 design |
| Scope creep | Written non-goals, phases cut scope at 1.5x estimate instead of moving dates, one adapter at a time behind a conformance suite, feature flags for gated layers, parking-lot file reviewed only at phase boundaries | Weekly check against gate list |
| Project profile detected wrongly | Evidence-based fields with confidence, hash pinning, `NEEDS_INPUT` on low confidence, fixtures for monorepo and mixed-library cases | Phase 3 fixtures |
| Wrapped components hide real props | Local KB derived from the wrapper's own types | Phase 4 conformance |
| Prose skills contradict each other or the Design MD | Advisory-only handling and conflict reporting | Phase 5 policy tests |

The compatibility requirement is itself scope growth. It is contained by limiting v1 to two adapters and brownfield support for those two.

## 9. Phase plan

Estimated total: about 12 to 14 weeks to a validated v1 (Phases 0 to 7) at 10 to 15 hours a week. Phase 8 adds 1 to 2 weeks and is gated. Phases 3 and 4 can overlap, and golden-set labeling runs throughout.

### Phase 0: Foundations and spikes (1 week)

- Monorepo, CI, canonical JSON hashing, injectable clock, metric definitions
- Source-discovery spike per candidate library; assign each a ladder tier
- Plain-Claude baseline harness using the same project profile, with pre-registered thresholds
- Labeling CLI and the first 20 labels
- Written non-goals file

**Exit:** every candidate library has a tier, the baseline runs, 20 labels exist.

### Phase 1: Protocol core (1 week)

- Zod schemas v1.0 with all additions in section 6
- State machine, hash-chained event log, idempotency

**Exit:** property-based tests show one owner at a time, immutable terminals, and correct idempotency and conflict handling.

### Phase 2: Leases, orchestrator, fault injection (1 to 1.5 weeks)

- TTL leases, your orchestrator with re-verification and `RESULT_REJECTED` handling
- Mutation harness for inputs

**Exit:** kill-mid-task, duplicate, and out-of-order tests always end in `RETURNED`; each mutation type yields its expected error code.

### Phase 3: Design MD compiler and project profile (2 weeks)

- Parser, normalizer with recorded defaults, hard and soft constraint compilation, satisfiability check
- Shared semantic validators (cross-field, tree plausibility)
- Profile detector with provenance, confidence, and conflict detection

**Exit:** fuzzed contradictions always return `UNSATISFIABLE_CONSTRAINTS` naming the pair; profile fixtures detect correctly or ask.

### Phase 4: Adapter interface and KB (2 to 2.5 weeks)

- Adapter interface and conformance suite
- Three-layer KB with provenance tiers, CI self-test, drift diff
- Adapters: shadcn plus the second library chosen by the spike

**Exit:** both adapters pass the same conformance suite; every entry compiles or is quarantined.

### Phase 5: Matcher and verifier (2 weeks)

- Capability ladder, closed-ID LLM selection, reuse-order and policy enforcement
- `tsc` and prop AST checks, coverage check, dependency allowlist, capped retries

**Exit:** the verifier mutation suite rejects injected bad scaffolds; decoy intents return `NO_MATCH`; forbid, ask, and allow policy tests pass.

### Phase 6: Eval and calibration (1.5 weeks)

- Golden set (100 dev, 40 test) with coverage matrix including existing-project cases
- Three-way comparison: full skill, no retrieval, plain Claude
- Calibration curve, competence map, abstention threshold

**Exit:** the decision gate below.

### Phase 7: Integration (1 week)

- MCP adapter, SKILL.md, README
- End-to-end demo in greenfield and existing modes

**Exit:** a fresh Claude client completes a handoff on both project types.

### Phase 8: Gated quality tier (1 to 2 weeks, optional)

- Render and axe checks, N-sample agreement, bundle-size scoring, additional adapters
- Built only for what Phase 6 error analysis justifies

## 10. Decision gates

- **After Phase 2:** if protocol invariants fail under fault injection, stop and fix. Nothing above is trustworthy otherwise.
- **After Phase 4:** if the second adapter forced changes to the interface, fix the interface now. This is the only real test of "agnostic."
- **After Phase 6:**
  - Skill clearly beats baseline on hallucination, constraint violations, and silent-wrong rate: proceed.
  - Only the verifier, compiler, and profile detector help: keep those and simplify retrieval.
  - Nothing beats baseline: ship the protocol, verifier, and profile detector as a library and skip Phase 8.

## 11. Testing strategy

| Layer | Method |
| --- | --- |
| Schemas | Contract tests with fixtures for every valid and invalid case |
| State machine | Property-based tests (fast-check) over random event sequences |
| Lease and idempotency | Fault injection: kill mid-task, duplicate delivery, out-of-order events |
| Input handling | Mutation harness: drop fields, truncate, duplicate ids, swap types, homoglyphs, embedded instructions |
| Design MD compiler | Table-driven tests plus contradiction fuzzing |
| Project profile | Fixtures: monorepo, mixed libraries, wrapped components, missing config |
| KB | CI self-test compiling and rendering a snippet per component and variant; nightly drift diff |
| Verifier | Mutation testing with injected bad scaffolds; recall is a tracked number |
| LLM stage | Golden-set eval with pre-registered thresholds and intervals; measure hallucination before and after the verifier |
| Regression | Replay audit-log handoffs; every orchestrator override becomes a new labeled fixture |

## 12. Definition of done and non-goals

**Done for v1.** Phases 0 to 7 complete. All invariant, mutation, conformance, and policy suites green in CI. The metrics table populated with real numbers and intervals. Two adapters passing conformance. One reproducible end-to-end demo in each mode.

**Post-v1.** Non-React frameworks, additional adapters, the `design_md_updates` feedback loop, multi-orchestrator concurrency, and Phase 8 layers not justified by the eval.

## 13. First two weeks

1. Create the monorepo with CI, canonical hashing, and the injectable clock.
2. Run the source-discovery spike for shadcn and two candidate second libraries; record tiers and licenses.
3. Write the baseline harness and the pre-registered thresholds.
4. Build the labeling CLI; label 10 intents a day from day one.
5. Write the Zod schemas v1.0 with `project_context`, `intent_type`, tree wireframe, and the extended output.
6. Implement the transition table and the property-test setup; begin the mutation fixtures alongside the error taxonomy.
