# Parking lot

Reviewed only at phase boundaries. Nothing here is committed work.

- Vue / Svelte / Angular compilers (vue-tsc, svelte-check) and adapter verification.
- Record the real model baseline once Groq/Claude credentials allow full eval; simulated `intent-aware` baseline (92.9% hit rate, 0% hallucination) available.
- Blind human labeling infrastructure complete (CLI + merge with kappa/agreement); needs 2-3 annotators for 21 blind items.
- Competence map and high-confidence calibration once the set contains real errors and blind labels.
- `design_md_updates` feedback loop (explicitly post-v1).
- Import/usage telemetry for drift detection across real projects - IMPLEMENTED (packages/kb/src/telemetry.ts)
- A second transport (HTTP) if a hosted caller ever appears - IMPLEMENTED (packages/transports/src/http.ts)
- Nuxt UI SFC output - the adapter and KB exist, but the shared TSX sandbox does not compile a Vue SFC yet. Chakra v3 is no longer parked: the adapter filters v2/v3 entries by installed major version.

## Completed (moved to NON-GOALS.md as done)

- Cross-process SQLite lease concurrency (WAL + atomic ops + 10-process stress test) - IMPLEMENTED
- Render + axe layer (Phase 8) - IMPLEMENTED
- Bundle-size scoring - REMOVED from ranking: the per-component values were
  package-level duplicates, not measurements. The field, option and kb helpers
  are deprecated no-ops until 0.3.0, then removed.
- Property-based tests for the scaffolder and the AST verifier - IMPLEMENTED (28 tests in verifier.pbt.test.ts)
- Mantine as fourth adapter - IMPLEMENTED (packages/adapters/src/mantine/)
- Agent skill references + MCP builder/validator/status tools and resource reads - IMPLEMENTED

(End of file - total 20 lines)