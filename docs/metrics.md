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

`acceptable_set_hit_rate` is reported with a Wilson 95% interval. With 140 items at 92.9% the interval is roughly 0.87–0.96: trust large gaps, not small ones.

## Pre-registered thresholds

| Metric | Threshold |
| --- | --- |
| Schema validity | 1.0 |
| Hallucination rate | 0.0 |
| Constraint violation rate | 0.0 |
| Acceptable-set hit rate | 0.7 |
| Silent-wrong rate | 0.1 |

## Current run (Phase 6 set, 140 items)

`npm run eval` on 100 dev and 40 test labels across three project fixtures (`greenfield-react`, `existing-shadcn`, `existing-mui`):

| Arm | Hit rate (95% CI) | Hallucination | Constraint violations | Silent wrong | Abstained |
| --- | --- | --- | --- | --- | --- |
| full skill | 0.929 (0.874–0.961) | 0.00 | 0.00 | 0.00 | 0.071 |
| no retrieval | 0.193 (0.136–0.266) | 0.00 | 0.00 | 0.764 | 0.043 |
| plain generation | 0.000 (0.000–0.027) | 1.00 | 0.00 | 1.00 | 0.00 |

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
| dev / test | 100 / 40 |
| greenfield-react | 105 |
| existing-shadcn | 15 |
| existing-mui | 20 |
| acceptable labels by library | shadcn 105, MUI 17, local 8 |
| decoys (no acceptable component) | 10 |

Interpretation, stated plainly:

- 130 of 140 items hit the acceptable set. All 10 abstentions are the deliberate decoys (hero, chart, stepper, breadcrumb, toast, carousel); no component was invented for any of them.
- The set includes existing-project cases: 15 labels against the shadcn project with a local wrapper, and 20 against the MUI project with a local `StatusCard`.
- The no-retrieval and plain arms are **deterministic stand-ins**, not measured Claude behaviour. Plain generation is modelled as writing `shadcn/<intent_type>` without the KB; no-retrieval as taking the first declared candidate. They demonstrate that the harness separates the arms and that the verifier catches what they produce.
- The Phase 6 **count gate is met** (100 dev, 40 test). It is not the whole Phase 6 gate: the labels are author-labeled against the KB, not blind human labels, and there is no 15% relabel for self-agreement. Many descriptions name the component or use its exact term, so 0.929 is an optimistic upper bound until blind labeling; those steps remain open and are not claimed.

## Real model evaluation (Claude, Ollama, simulated)

`npm run eval:claude` runs the same 140 items through three model-backed arms:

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

One sample per item (`UIGW_EVAL_LIMIT=N` restricts to the first N items for a smoke run). The report is written to `evals/out/baseline-report.json` and records `model_info` so the run is reproducible. The no-retrieval and plain arms do not run the verifier; only the full arm does.

**Status in this workspace:** Real Claude baseline not recorded (no `ANTHROPIC_API_KEY`). Offline evals with simulated behaviors are fully functional and used for CI.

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
| 0.5–0.6 | 40 | 0.537 | 1.000 | 0.463 |
| 0.6–0.7 | 86 | 0.632 | 1.000 | 0.368 |
| 0.7–0.8 | 4 | 0.727 | 1.000 | 0.273 |

- Answered: 130 of 140; abstained: 10; coverage: 0.929.
- Mean confidence: 0.605; observed accuracy: 1.000.
- **ECE: 0.394; Brier: 0.158.**
- The curve shows systematic **underconfidence**: every answered item is correct, but the confidence signal tops out around 0.8 and averages 0.605. There are no answered items in the 0.8–1.0 bins.
- This is not evidence that high confidence is calibrated. The author-labeled set has no answered errors, so it cannot validate the high-confidence region or the silent-wrong threshold. Those require blind labels and a set with real mistakes.
- The no-retrieval and plain arms hardcode confidence at 0.9, so their records are intentionally excluded from the calibration curve.

## Updating the golden set

Labels live in `evals/fixtures/golden-set.json`. Each item may name a `project` fixture and a `design_md_file`; otherwise it uses the greenfield project and the set-level Design MD. Use `npm run cli -- label <file>.jsonl` for the keyboard-only labeling loop; every orchestrator override should become a new labeled fixture (regression rule in the roadmap).
