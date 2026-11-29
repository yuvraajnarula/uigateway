# Metric definitions and thresholds

Thresholds were written down in `evals/fixtures/thresholds.json` before the first eval run. They are pre-registered: changing them after seeing a result requires a written reason in the same commit.

## Definitions

| Metric | Definition | Direction |
| --- | --- | --- |
| Schema validity | share of results that validate against `GatewayResultSchema` | ≥ 1.0 |
| Hallucination rate | predicted component ids that are not in the KB, over all predicted ids | ≤ 0.0 |
| Constraint violation rate | items whose verifier found any failed check | ≤ 0.0 |
| Acceptable-set hit rate | top predicted id ∈ the labeled acceptable set | ≥ 0.7 |
| Silent-wrong rate | top id not acceptable **and** computed confidence ≥ 0.8 | ≤ 0.1 |
| Abstention rate | items with no predicted id | reported |
| Verifier recall | injected bad scaffolds rejected by the verifier | tracked, measured by the mutation suites |

`acceptable_set_hit_rate` is reported with a Wilson 95% interval. With 172 items at 98.8% the interval is roughly 0.96–1.00: trust large gaps, not small ones.

## Pre-registered thresholds

| Metric | Threshold |
| --- | --- |
| Schema validity | 1.0 |
| Hallucination rate | 0.0 |
| Constraint violation rate | 0.0 |
| Acceptable-set hit rate | 0.7 |
| Silent-wrong rate | 0.1 |

## Current run (Phase 6 set, 172 items)

`npm run eval` on 124 dev and 48 test labels across five project fixtures (`greenfield-react`, `existing-shadcn`, `existing-mui`, `existing-chakra`, `existing-mantine`):

| Arm | Hit rate (95% CI) | Hallucination | Constraint violations | Silent wrong | Abstained |
| --- | --- | --- | --- | --- | --- |
| full skill | 0.988 (0.959–0.997) | 0.00 | 0.00 | 0.012 | 0.058 |
| no retrieval | 0.192 (0.140–0.257) | 0.00 | 0.00 | 0.808 | 0.035 |
| plain generation | 0.000 (0.000–0.022) | 1.00 | 0.00 | 1.00 | 0.00 |

**Note:** The table above shows the **offline deterministic stand-in arms** (default `npm run eval`). 

Real model evaluation is now available for the no-retrieval and plain arms:

```bash
# Simulated behaviors (offline, no API key needed)
npm run eval -- --simulatedBehavior confident --modelArms all --nSamples 1

# Real Ollama/local LLM
npm run eval -- --local-llm http://localhost:11434,llama3 --modelArms all --nSamples 1
```

With simulated or real models, the no-retrieval and plain arms produce meaningful predictions instead of deterministic stand-ins. The full-skill arm always uses the verifier.

Coverage from the same run:

| Dimension | Count |
| --- | --- |
| dev / test | 124 / 48 |
| greenfield-react | 105 |
| existing-shadcn | 15 |
| existing-mui | 20 |
| existing-chakra | 16 |
| existing-mantine | 16 |
| acceptable labels by library | shadcn 105, MUI 17, Chakra 16, Mantine 16, local 8 |
| decoys (no acceptable component) | 10 |

Interpretation, stated plainly:

- 170 of 172 items hit the acceptable set. All 10 abstentions are the deliberate decoys (hero, chart, stepper, breadcrumb, toast, carousel); no component was invented for any of them, and no real item abstained.
- Two answered items miss their label (a Chakra label matched `badge` over `form-label`, and a Mantine chip matched `switch`). Both are high-confidence errors (0.949 and 0.948), so silent-wrong is 0.012. They are kept as recorded selector weaknesses, not relabelled to make the run green. The BM25 swap fixed the earlier Mantine text-input miss. The tabs miss it surfaced was a scaffold bug (`<Tab label>` instead of Mantine's `value` API), not a ranking error, and is now fixed.
- A near-tie is now resolved when exactly one close candidate declares a prop that the wireframe element names (an element called `customer-email` selects the input whose `type` includes `email`). This fixed the vague form-field abstention without moving item scores; two prop matches, or a match far behind the top two, still abstain.
- The set includes existing-project cases: 15 labels against the shadcn project with a local wrapper, 20 against the MUI project with a local `StatusCard`, 16 against the Chakra project and 16 against the Mantine project.
- The no-retrieval and plain arms are **deterministic stand-ins**, not measured Claude behaviour. Plain generation is modelled as writing `shadcn/<intent_type>` without the KB; no-retrieval as taking the first declared candidate. They demonstrate that the harness separates the arms and that the verifier catches what they produce.
- The Phase 6 **count gate is met** (124 dev, 48 test), and the four GA adapters (shadcn, MUI, Chakra v2/v3, Mantine) have labeled positives. Nuxt UI, Radix and the other six adapters are experimental and do not yet have labeled data. It is not the whole Phase 6 gate: the labels are author-labeled against the KB, not blind human labels. A 15% relabel pass is now available (`blind-labeling-cli.ts --relabel 0.15`, written to `self-agreement.json`), but the committed 21-item consensus is still a two-annotator pilot, not independent human labeling. Many descriptions name the component or use its exact term, so 0.988 is an optimistic upper bound until blind labeling; those steps remain open and are not claimed.

## Real model evaluation (Claude, Ollama, simulated)

`npm run eval:claude` runs the same 172 items through three model-backed arms:

- **full skill** — retrieval + Claude closed-ID selection + verifier, with verifier feedback on retry.
- **no retrieval** — Claude sees an unranked list of every component declaring the intent type; no retrieval scores.
- **plain generation** — Claude names one component id with no candidate list at all.

Requirements:

```bash
export ANTHROPIC_API_KEY=...
export UIGW_CLAUDE_MODEL=claude-sonnet-5-5   # optional; pinned default
npm run eval:claude
```

**Offline alternatives (no API key required):**

```bash
# Simulated behaviors (5 modes: confident, conservative, random, intent-aware, adversarial)
npm run eval -- --simulatedBehavior confident --modelArms all --nSamples 1

# Real Ollama/local LLM (requires running Ollama)
npm run eval -- --local-llm http://localhost:11434,llama3 --modelArms all --nSamples 1

# Blind-only subset with N-sample agreement
npm run eval -- --simulatedBehavior confident --modelArms all --nSamples 3 --blindOnly
```

One sample per item (`UIGW_EVAL_LIMIT=N` restricts to the first N items for a smoke run; `UIGW_EVAL_STRIDE=N` evaluates every Nth item, which keeps a sample across all fixtures when a provider rate limit makes a full run impractical). The report records the sampling in its notes. The report is written to `evals/out/baseline-report.json` and records `model_info` so the run is reproducible. The no-retrieval and plain arms do not run the verifier; only the full arm does.

**Status in this workspace:** Real Claude baseline not recorded (no `ANTHROPIC_API_KEY`). One real-model run is recorded below. The plain-agent code arm is implemented in `evals/src/plain-agent.ts` and requires a key; see `BENCHMARK.md` for the pre-registered decision rule.

### Recorded Groq run (`qwen/qwen3.8-27b`)

The workspace `.env` supplies `GROQ_API_KEY`; the provider's rate limit makes a full 516-call run impractical, so this is a **stratified sample**: every 8th item, 22 of 172, spanning all three arms and all five fixtures (`evals/out/groq-baseline-report.json`).

| Arm | Hit rate | Hallucination | Constraint violations | Silent wrong | Abstained |
| --- | --- | --- | --- | --- | --- |
| full skill | 1.000 (0.85–1.00) | 0.00 | 0.00 | 0.00 | 0.045 |
| no retrieval | 0.455 (0.27–0.65) | 0.00 | 0.00 | 0.364 | 0.182 |
| plain generation | 0.591 (0.39–0.77) | 0.41 | 0.00 | 0.409 | 0.00 |

- Windowed confidence intervals on 22 items are wide (±0.15); treat this as directional, not a precise baseline.
- The model-backed arms show the harness separates retrieval from generation: no-retrieval picks a real component but often the wrong one, and plain generation invents ids (41% hallucination) even when it guesses correctly.
- Self-agreement on the 4 blind items in the sample was 100% over 5 samples each.
- Reproduce with `UIGW_EVAL_STRIDE=8 npm run eval:groq`; the report notes record the sampling.

## How the harness works

- `evals/src/baseline.ts` builds one handoff per golden item against that item's project fixture and Design MD, submits it to a real gateway (compiler off for speed), and records the top mapping, confidence and verifier outcome. Items without `project` default to the greenfield fixture; items without `design_md_file` use the set-level Design MD. Passing `model`, `noRetrievalModel` and `plainCall` switches the three arms to a real model; the defaults keep the run offline.
- `evals/src/metrics.ts` computes the metrics and intervals.
- `evals/src/mutations.ts` is a separate recall harness: every input mutation is assigned an expected error code or outcome and must match.
- `packages/verifier/src/verifier.test.ts` mutates good scaffolds (invented props, imports, components, dropped elements, forbidden patterns, invalid variants) and requires rejection.

## Calibration

Confidence is computed from retrieval score, top-two margin, first-pass verification and sample agreement. The reliability curve below is generated by `npm run calibration`; it writes `docs/calibration.svg` and `evals/out/calibration.json`.

![Confidence calibration curve for the full-skill arm](calibration.svg)

Full-skill arm only, generated from the **offline rules selector**. The model-backed full arm records the same calibration object in `claude-baseline-report.json`, but `npm run calibration` does not render that run. Abstentions are excluded from the bins because they have no top prediction; they are reported as coverage loss. Correctness means the top id is in the labeled acceptable set.

| Bin | Answered | Mean confidence | Observed accuracy | Gap |
| --- | --- | --- | --- | --- |
| 0.9–1.0 | 161 | 0.951 | 0.988 | 0.036 |

- Answered: 161 of 172; abstained: 11; coverage: 0.936.
- Mean confidence: 0.951; observed accuracy: 0.988 (159 of 161 answered items).
- **ECE: 0.036; Brier: 0.014.** The ECE target (< 0.05) is met **in-sample**.
- The missing-agreement default was removed: when no sample ran, the remaining weights are renormalized instead of injecting a constant 0.5.
- `npm run calibration` fits logistic weights on the labeled set and ships them as `DEFAULT_CONFIDENCE_WEIGHTS`; `fitted_weights` and the isotonic curve are in `evals/out/calibration.json`. The fit is on the same 161 answered items it is scored on. It is **not** evidence of out-of-sample calibration; re-fit on a held-out or blind split before claiming generalization. The raw signal range is 0.358–0.959 and both errors land at 0.948–0.949, so the high-confidence region still has almost no errors to validate the silent-wrong threshold.
- The isotonic ECE of 0 on its training samples is deliberately not reported as a result.
- The two answered errors are the recorded selector misses (Chakra label, Mantine chip) at 0.948–0.949 confidence, so the high-confidence region still has too few errors to validate the silent-wrong threshold. That requires blind labels and a set with real mistakes.
- The no-retrieval and plain arms hardcode confidence at 0.9, so their records are intentionally excluded from the calibration curve.

## Updating the golden set

Labels live in `evals/fixtures/golden-set.json`. Each item may name a `project` fixture and a `design_md_file`; otherwise it uses the greenfield project and the set-level Design MD. Use `npm run cli -- label <file>.jsonl` for the keyboard-only labeling loop; every orchestrator override should become a new labeled fixture (regression rule in the roadmap).
