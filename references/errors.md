# Error codes and retries

The gateway fails closed. An error means no code should be written unless a
result was returned. `retryable` is a hint from the gateway, not permission to
blindly retry.

## Gateway errors

| Code | Meaning | Retryable | Agent action |
| --- | --- | --- | --- |
| `INVALID_HANDOFF` | Schema, Design MD or structural validation failed. | No | Fix the report (`design_errors`, `semantic_issues`) and rebuild. Do not resubmit unchanged. |
| `INTEGRITY_MISMATCH` | The `design_md_hash`, project profile hash, result hash or event chain hash does not match. | No | Re-run `detect_project`, rebuild the handoff, submit with a new id. Retrying the same bytes cannot succeed. |
| `CONFLICT` | `handoff_id` was reused with different content, or operations conflict. | No | Use a new `handoff_id`. Do not overwrite another handoff's id. |
| `UNSATISFIABLE_CONSTRAINTS` | The Design MD contradicts itself or the project. | No | Ask the user which constraint wins, or edit the Design MD; then rebuild. |
| `NO_MATCH` | No verified component could be found. | No | Read `missing_information` / `alternatives`; ask the user. Consider a different intent split. |
| `KB_STALE` | The handoff pins a KB version the gateway does not hold. | Yes | Call `describe_kb`, use the returned `version` as `kb_version`, rebuild, resubmit. |
| `LEASE_EXPIRED` | The deadline passed, or the handoff is already in a terminal state. | Sometimes | Call `get_handoff`. If `IN_PROGRESS`, wait and check again. If expired, rebuild with a fresh deadline only if the user still wants it. |
| `LEASE_CONFLICT` | Another owner holds the handoff lease. | Yes | Wait for the lease TTL, then call `get_handoff`; do not submit in parallel with another agent. |
| `UNSUPPORTED` | The schema version, requested library or project framework is unsupported. | No | Tell the user what is unsupported; do not silently substitute. |
| `INTERNAL` | Unexpected gateway failure. | No | Report the message and handoff id. Do not retry more than once. |
| `RESULT_REJECTED` | The orchestrator rejected the result (acceptance, hash or ownership check). | No | Inspect `details`; rebuild/fix rather than applying a rejected result. |

## Tool errors

Any tool can return `{ ok: false, error: { code, message, retryable } }` for
malformed arguments or an unreadable path. These are not gateway protocol
errors. Fix the input and call again. The most common causes are a missing
`design_md`, an empty `intents` array, an unknown library id, or a project path
that cannot be read.

## Retry policy

1. Validation errors (`ok: false` from `validate_*`): fix, rebuild, revalidate.
   At most two repair attempts. If it still fails, report the exact report to
   the user instead of guessing.
2. `KB_STALE`: refresh with `describe_kb`, rebuild, resubmit. One attempt.
3. `LEASE_EXPIRED` / `LEASE_CONFLICT`: wait, then `get_handoff`. Do not resubmit
   while a lease is active.
4. `INTEGRITY_MISMATCH`: re-detect, rebuild, resubmit once. If it persists, stop.
5. Never retry `INVALID_HANDOFF`, `UNSATISFIABLE_CONSTRAINTS`, `UNSUPPORTED`,
   `CONFLICT` or `RESULT_REJECTED` with the same payload. They are
   deterministic.
6. Never remove or weaken a constraint just to make a retry pass. Ask the user.

## Component and page verification failures

When `build_handoff` or `submit_handoff` returns scaffolds, the gateway has
already run the intent verifier. The verifier can also be used directly on a
composed page via `verify_page`. The page verifier reports typed issues with
`code`, `message` and optional `file`/`line`:

- `SYNTAX_ERROR`, `DEAD_ANCHOR`, `BROKEN_ANCHOR`, `MISSING_REGION_ID`,
  `DUPLICATE_ID`, `UNUSED_IMPORT`, `UNRESOLVED_IMPORT`,
  `MISSING_ALT`, `UNLABELED_CONTROL`, `MISSING_MAIN`,
  `RESPONSIVE_CONFLICT`, `DUPLICATE_DISPLAY_UTILITY`.

Two of those are new relative to the older page model:

- `UNRESOLVED_IMPORT` — the verifier could not resolve a relative import the
  scaffold used among the related files you passed to `verify_page`.
- `COMPILE_ERROR` — only when `verify_page` is called with `compile: true`; the
  verifier compiled the page and related scaffolds in a throwaway TypeScript
  project and `tsc` reported an error. The issue arrives alongside any other
  conflict the verifier already detected. Read the message to tell the two
  cases apart: `tsc reported errors in generated scaffolds; first diagnostic:
  …` is a real type error in the code, while `tsc timed out in the compile
  sandbox; first diagnostic: …` means the compile budget ran out and says
  nothing about the code's correctness. For a timeout, retry once; if it
  repeats, report the exact message and stop — do not rewrite code that
  already passed the other checks just to dodge a timeout.

When a page plan has `required_states`, do not inline a union type in `Page.tsx`;
the composed page already puts `PageState` and `resolvePageState` in a separate
`page-state.ts` and imports it as a type. When the plan has providers, the
scaffold can also return a `PageProviders.tsx` wrapper; keep it in the tree as
directed by the scaffold's `providers` hint. When you apply token projections,
use the per-library merge helper (`theme.mui.merge.ts`, `theme.chakra.merge.ts`,
`theme.mantine.merge.ts`) rather than replacing the project's existing theme
file.

## Reporting an error

Include the handoff id, the error code, the message, and the relevant details.
Do not dump secrets or the entire handoff. Example:

```markdown
UI Gateway rejected `handoff_123` with `UNSATISFIABLE_CONSTRAINTS`.

The Design MD prefers `shadcn` but also forbids `shadcn`:
- `preferred_library: shadcn`
- `forbid_library: shadcn`

Which should win? I can rebuild after you choose.
```
