# Benchmark: gateway vs. plain agent

This file is the method and reproduction guide. It deliberately does not invent
numbers: run the commands below on the pinned data and publish the generated
JSON. The pre-registered thresholds live in `evals/fixtures/thresholds.json` and
are defined in `docs/metrics.md`.

## Arms

| Arm | Command | What it measures |
| --- | --- | --- |
| full skill | `npm run eval:claude` | detect → derive/validate Design MD → rank → closed-ID select → scaffold → verify |
| no retrieval | same run | model picks from an unranked candidate list |
| plain generation | same run | model names a component id with no candidate list |
| plain agent, no gateway | `npm run eval:plain-agent` | same model writes code in the same project with a normal toolset; outcomes measured by the project verifier |
| deterministic stand-ins | `npm run eval` | offline separation check, no model |
| real repos | `npm run eval:repos` | detection + Design MD derivation on pinned open-source projects |

`eval:plain-agent` and `eval:claude` require `ANTHROPIC_API_KEY`. `eval:repos`
needs network on the first run and caches clones under `.tmp/external-repos`.

## Unit of measurement

The plain-agent arm records task outcomes, not just a component id:

- `compiles` — the project verifier's TypeScript sandbox accepted the file;
- `lint_clean` — no error-severity page findings;
- `a11y_clean` — no missing alt, unlabeled control or missing main landmark;
- `constraints_ok` — no forbidden library/pattern from the Design MD;
- `libraries_allowed` — every external import is installed or allowed;
- `tokens_matched` — at least half of the sampled Design MD token values appear;
- `tool_calls`, `tokens`, `wall_ms` — cost and latency, where the provider exposes them.

`computeTaskOutcomes` in `evals/src/metrics.ts` reports rates and Wilson
intervals. The gateway arms keep the existing component-selection metrics plus
the verifier checks, so the two units coexist rather than replace each other.

## Reproduce

```bash
npm ci
npm run typecheck
npm test

# Offline separation (no key)
npm run eval
npm run eval:agent

# Real model arms (one command writes evals/out/claude-baseline-report.json)
export ANTHROPIC_API_KEY=...
npm run eval:claude
npm run eval:plain-agent

# Stratified sample when a provider rate-limits
UIGW_EVAL_STRIDE=8 npm run eval:claude
UIGW_EVAL_STRIDE=8 npm run eval:plain-agent

# Real repositories (pins resolved commits; --update-pins writes them back)
npm run eval:repos -- --update-pins
npm run eval:repos
```

Every report records `model_info`, sampling (`limit`/`stride`) and the golden set
coverage, so a reader can reproduce the table from the committed JSON.

## Local-model sample (real run)

This is the only model-backed table currently committed. It is a **6-item
stratified sample** on a small CPU model, not a frontier result. Treat the
intervals as wide and the conclusion as directional.

| Arm | Hit rate | Compiles | Constraints | Mean wall |
| --- | --- | --- | --- | --- |
| gateway full skill | 66.7% (30.0–90.3) | 100% (51.0–100) | 100% | 5.6 s |
| no-retrieval model | 0% | n/a | 100% | n/a |
| plain generation (id only) | 0% (100% hallucination) | n/a | 100% | n/a |
| plain agent, no gateway | 0% | 16.7% | 83.3% | 24.3 s |

- Model: `gemma3:1b` through Ollama on CPU.
- Sample: `UIGW_EVAL_STRIDE=32` (6 of 172), `UIGW_LOCAL_SAMPLES=1`.
- Gateway calibration on this sample: ECE 0.052, Brier 0.003; abstention 33.3%.
- The plain-agent arm's only compile success was a trivial file; the rest failed
  type-checking. This is the competitor the roadmap asked for, not a stand-in.
- This sample is too small to settle the pre-registered kill rule. A key-backed
  frontier run at a larger stride is still required.

Raw report: `docs/benchmarks/local-gemma3-1b-stride32.json`.
Reproduce with:

```bash
UIGW_LOCAL_MODEL=gemma3:1b UIGW_EVAL_STRIDE=32 UIGW_LOCAL_SAMPLES=1 npm run eval:local
```

## Frontier run (pending)

The key-backed frontier table is **not yet committed**. To publish it:

```bash
export ANTHROPIC_API_KEY=...
# Full 172-item run (or UIGW_EVAL_STRIDE=4 to save budget)
npm run eval:claude
npm run eval:plain-agent
# Copy the generated report into the repo
cp evals/out/claude-baseline-report.json docs/benchmarks/
```

Then fill the table below with the measured rates and Wilson intervals and
replace every `pending`:

| Arm | Hit rate | Compiles | Constraints | Mean wall |
| --- | --- | --- | --- | --- |
| gateway full skill | pending | pending | pending | pending |
| plain agent, no gateway | pending | pending | pending | pending |

An independent reviewer should be able to reproduce this table from the
committed JSON alone.

## Pre-registered decision rule

The gateway arm is worth keeping only if it beats the plain-agent arm on
compile pass rate **or** constraint-violation rate by more than the confidence
intervals overlap. If it does not, the standalone verifier (`ui-gateway check`
and the GitHub Action) becomes the product; the agent flow stays an optional
layer. This rule is written before the first plain-agent run and must not be
changed after seeing the result.

## Status in this workspace

| Piece | Status |
| --- | --- |
| Deterministic arms and thresholds | implemented (`npm run eval`) |
| Claude/Groq/Ollama arms | implemented; real numbers require a key |
| Plain-agent code arm | implemented (`evals/src/plain-agent.ts`) |
| Task-outcome metrics | implemented (`computeTaskOutcomes`) |
| Pinned external repos | 6/6 commits resolved with `git ls-remote`; Vite React template clone detected and derived a Design MD (`docs/benchmarks/external-repos.json`) |
| Local-model arm (Ollama) | implemented (`npm run eval:local`); a small stratified sample is recorded below |
| Blind labeling + 15% relabel | implemented (`--relabel 0.15`); annotators still a pilot |
| Published frontier benchmark table | pending a key-backed run; see "Frontier run (pending)" above |

The existing author-labeled offline result is documented in `docs/metrics.md`
and must stay labelled "author-labeled" until independent human labels exist.
