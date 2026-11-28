# Refusal catalog

Generated from `ErrorCodeSchema` and `RETRYABLE` in `packages/protocol/src/errors.ts`.
Do not edit by hand; run `npm run docs:refusals`.

The gateway fails closed. A refusal is data: report it, answer the missing
information, or fix the input. Never replace a refused mapping with a guess.

| Code | Retryable | What to do |
| --- | --- | --- |
| `INVALID_HANDOFF` | no | Fix the schema, hash, semantic issue or Design MD error named in the message, then rebuild. Do not submit again unchanged. |
| `INTEGRITY_MISMATCH` | yes | Re-read the Design MD and rebuild the handoff so design_md_hash matches the normalized text. |
| `CONFLICT` | no | The handoff_id was already used with different content. Use a new handoff_id; do not overwrite history. |
| `UNSATISFIABLE_CONSTRAINTS` | no | The Design MD contradicts itself or the project. Remove the conflicting constraint or add the missing provider. |
| `NO_MATCH` | no | No vetted component survived verification. Read the failures, add a local component, or relax the constraint that filtered the candidates. |
| `KB_STALE` | yes | Call describe_kb and rebuild with the returned kb_version. |
| `LEASE_EXPIRED` | yes | Ownership was not returned in time. Retry with a new handoff or recover the expired result. |
| `LEASE_CONFLICT` | yes | Another process owns this handoff. Wait for its lease or use a different handoff_id. |
| `UNSUPPORTED` | no | The framework, schema version or library is not supported. Ask the user; do not guess a fallback. |
| `INTERNAL` | no | Report the message with the handoff id. Do not retry automatically. |
| `RESULT_REJECTED` | no | The returned result failed its integrity check. Report it; do not apply it. |

## Outcomes

| Outcome | Meaning | Action |
| --- | --- | --- |
| `COMPLETED` | Every intent mapped and acceptance passed. | Apply the scaffolds. |
| `PARTIAL` | Some intents mapped; others refused or acceptance failed. | Apply mapped intents only and report the rest. |
| `NEEDS_INPUT` | The gateway needs a decision or a fact. | Write nothing; ask the questions in `missing_information`. |
| `AMBIGUOUS` | Two or more candidates are too close to choose. | Ask the user to pick from the returned alternatives. |
| `FAILED` | Nothing could be mapped, or a hard failure occurred. | Read `errors`; do not retry unchanged. |
| `EXPIRED` | The lease expired before the result was written. | Recover or resubmit with a new handoff. |
