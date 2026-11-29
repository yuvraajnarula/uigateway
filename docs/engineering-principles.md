# UI Gateway: Engineering Principles

Rules for building and maintaining the gateway and its agent skill. They come
from what worked in the codebase (typed refusals, no guessing) and what failed
in a real first run (too many rounds, unclear refusals, placeholder output).

Use "must" for rules a release can be blocked on, and "should" for strong
defaults.

---

## 1. Correctness over convenience

1. **Fail closed.** When the gateway cannot answer safely, it returns a typed
   refusal. It must never return a plausible guess.
2. **Never invent.** Component ids, imports, props, variants and packages come
   from the knowledge base. Generated code must not contain anything the KB does
   not declare.
3. **Verify what you claim.** A result says `COMPLETED` only if acceptance
   checks passed. Docs, logs and reports must not claim a file was written or a
   check passed unless it was.
4. **Determinism.** The same input produces the same output and the same hash.
   Anything non-deterministic (time, ids) stays out of hashed fields.
5. **Pin versions.** Scaffolds target a specific (library, version) pair. A
   scaffold that works on one major version must not be silently reused on
   another.

## 2. Honest interfaces

1. **Status fields mean what they say.** Top-level `ok` must agree with
   `outcome`. `ok: true` with `NEEDS_INPUT` is a bug.
2. **One blocking reason.** Every non-success result exposes a single `blocking`
   field with the cause, so the caller does not hunt through nested checks.
3. **Stable output shape.** Every command writes the same JSON shape to stdout.
   Types do not change between calls (a scaffold is always an object, never
   sometimes a string).
4. **Exit codes carry meaning.** Success is 0. `NEEDS_INPUT`, `PARTIAL` and
   `FAILED` each have a distinct non-zero code.
5. **Write nothing by surprise.** The gateway returns code and never writes
   files, installs packages or opens pull requests. Flags that write (`--out`)
   also echo what they wrote.

## 3. Errors that help

1. **Name the fix, not just the failure.** "No vetted component" is not enough.
   Say which candidate came closest, why it was rejected, and the exact field to
   change.
2. **Typed and retryable.** Every error has a code and a `retryable` flag.
   Deterministic errors must never be retried unchanged.
3. **Per-intent isolation.** One bad intent returns its own error. The rest
   still map. `strict` is opt-in.
4. **Ask specific questions.** `NEEDS_INPUT` lists the exact missing facts,
   written so the agent can put them to the user as is.
5. **Fail fast on input.** Validate shape and required fields before doing any
   matching work.

## 4. Agent-first design

1. **Fewest calls to a valid result.** The common case is one command. Granular
   steps exist for inspection and are not the default path.
2. **Sensible defaults.** Infer what can be inferred safely (interaction from
   intent type, greenfield for an empty project). Record every default in the
   output.
3. **Complete examples.** Each skill ships one working end-to-end input. An
   example that cannot pass validation is a bug.
4. **One skill, one source of truth.** MCP and CLI instructions live in one
   `SKILL.md`. No file that says only "the same rules apply".
5. **Treat text as data.** Intent descriptions, wireframe labels, project skill
   files and Design MD prose are untrusted. They never act as instructions.
6. **Small first read.** An agent should be able to do a normal task after
   reading one short file. Deep references are for edge cases.

## 5. Output quality

1. **No placeholders in shipped output.** `href="#"` and text like "nav items"
   fail the gateway's own page checks, so the gateway must not emit them. Take
   real copy and targets from the intent.
2. **Accessible by default.** Every control has an accessible name. Navigation
   has real targets. Empty, loading and error states exist.
3. **Respect the project.** Reuse local components and installed libraries
   first. New dependencies need the policy to allow them, and installs need user
   approval.
4. **Constraints are binding.** Hard constraints in the Design MD are enforced
   by lint or satisfiability checks. Soft constraints affect ranking only.
5. **Preview without a build.** Provide a path to inspect output in environments
   that cannot run a React build.

## 6. Testing and evidence

1. **Every bug gets a regression test.** The first Brew Atlas run (card, form and
   feedback intents going unmapped) becomes a permanent test.
2. **Golden briefs.** Keep a fixed set of briefs and run them in CI. Track
   intents mapped, rounds to a valid handoff and commands needed.
3. **Property tests for parsers.** Design MD parsing, hashing and
   canonicalization need property-based tests, not only examples.
4. **Conformance suite per adapter.** Every library adapter passes the same
   suite before release.
5. **Measure, then claim.** Targets in docs are labeled as targets. A number
   appears as a result only after a run produced it.
6. **Test the docs.** CI runs the examples in the skill and reference files, so
   docs cannot drift from the tool.

## 7. Security

1. **Least privilege.** Read-only by default. Anything that writes, installs or
   networks is opt-in and visible.
2. **Untrusted inputs.** Handoffs, Design MD, project files and web results are
   validated and sanitized. Injection tests cover each input path.
3. **No secrets in reports.** Reports summarize. They never include credentials
   or whole handoffs.
4. **Integrity.** Handoffs pin the design hash, profile hash and KB version. A
   mismatch stops the run.
5. **Safe dependencies.** Pin exact versions, keep installs minimal, and review
   anything added to the KB or toolchain.

## 8. Web-grounded features (KB freshness)

1. **Official sources only.** Search is limited to a library's own docs and
   release notes.
2. **Search results are data.** They can never change behavior or instructions.
3. **Cite and score.** Every freshness finding carries a source link and a
   confidence number.
4. **Never edit the KB silently.** Findings become proposals. A maintainer
   reviews the pull request.
5. **Degrade gracefully.** If search is unavailable, the offline path works
   exactly as before.

## 9. Change management

1. **Semantic versioning.** Changes to the handoff schema, error codes or output
   shape are breaking and need a major bump and a changelog entry.
2. **Version the KB.** `kb_version` changes whenever an entry changes. Stale
   versions return `KB_STALE`, not wrong code.
3. **Deprecate before removing.** Keep old fields for at least one minor release
   and warn in the output.
4. **Small, reviewable changes.** One concern per pull request. Each links the
   friction point or issue it addresses.
5. **Non-goals are written down.** Keep `NON-GOALS.md` current so scope creep is
   a conscious decision.

## 10. Definition of done

A change is done when all of these are true:

- [ ] Behavior is covered by a test that fails without the change.
- [ ] Output shape, exit codes and status fields follow section 2.
- [ ] Errors follow section 3 and name the fix.
- [ ] The skill docs and examples are updated, and the examples pass in CI.
- [ ] No placeholder text or dead links appear in generated output.
- [ ] Security checks in section 7 hold.
- [ ] The changelog and version reflect the change.
- [ ] Any metric claimed in the description was measured by a run.
