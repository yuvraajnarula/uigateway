# Parking lot

Reviewed only at phase boundaries. Nothing here is committed work.

- Chakra v3 dotted namespaces (or Mantine as a fourth adapter) after a KB/scaffold contract change.
- Vue / Svelte / Angular compilers (vue-tsc, svelte-check) and adapter verification.
- Record the real model baseline once Groq/Claude credentials allow full eval; simulated `intent-aware` baseline (92.9% hit rate, 0% hallucination) available.
- Blind human labeling infrastructure complete (CLI + merge with kappa/agreement); needs 2-3 annotators for 21 blind items.
- Competence map and high-confidence calibration once the set contains real errors and blind labels.
- `design_md_updates` feedback loop (explicitly post-v1).
- Import/usage telemetry for drift detection across real projects - IMPLEMENTED (packages/kb/src/telemetry.ts)
- A second transport (HTTP) if a hosted caller ever appears - IMPLEMENTED (packages/transports/src/http.ts)

## Completed (moved to NON-GOALS.md as done)

- Cross-process SQLite lease concurrency (WAL + atomic ops + 10-process stress test) - IMPLEMENTED
- Render + axe layer and bundle-size scoring (Phase 8) - IMPLEMENTED
- Property-based tests for the scaffolder and the AST verifier - IMPLEMENTED (28 tests in verifier.pbt.test.ts)

(End of file - total 20 lines)