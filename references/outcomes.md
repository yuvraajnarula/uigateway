# Outcomes and reporting

`submit_handoff` returns one shape:

- `{ ok: true, outcome: "COMPLETED", result, error: null }` — success.
- `{ ok: false, outcome, result, error, blocking }` — every other outcome.
  `result` is still present (read `mappings`, `alternatives`,
  `missing_information` and `page`) except for `REJECTED`, where no result
  exists.

`ok` and `outcome` always agree: `ok` is true only for `COMPLETED`. Do not treat
`ok: false` as "no information returned"; read `outcome` to decide what to do.

`get_handoff` returns the same result after the fact, plus `state` and
`ownership_returned`.

## Blocking

Every non-success response carries one `blocking` object, and the same object is
on the attached result, so a report does not have to walk nested checks:

```json
{
  "kind": "error",
  "code": "KB_STALE",
  "message": "handoff pins kb_version \"...\" but the gateway holds \"...\"",
  "retryable": true,
  "fix": ["Call describe_kb and rebuild with the returned kb_version."]
}
```

| `kind` | Set when | `code` |
| --- | --- | --- |
| `error` | a typed gateway error ended the run | the error code (`KB_STALE`, `NO_MATCH`, ...) |
| `input` | the outcome is `NEEDS_INPUT` or `AMBIGUOUS` | the outcome |
| `acceptance` | an acceptance criterion failed under `PARTIAL` | `ACCEPTANCE_FAILED` |
| `page_check` | the composed page failed its own checks | the page issue code |

`fix` lists concrete next steps; report the first one instead of inventing a
workaround. `retryable: false` means resubmitting unchanged cannot succeed.

## CLI exit codes

`ui-gateway submit` (and the other commands that submit a handoff) exit with one
code per outcome, so a script can tell the cases apart without parsing stdout:

| Exit code | Outcome |
| --- | --- |
| 0 | `COMPLETED` |
| 1 | `REJECTED` |
| 2 | internal error |
| 3 | `NEEDS_INPUT` |
| 4 | `PARTIAL` |
| 5 | `FAILED` |
| 6 | `AMBIGUOUS` |
| 7 | `EXPIRED` |

## Outcome table

| Outcome | Meaning | What the agent should do |
| --- | --- | --- |
| `COMPLETED` | Every intent mapped and every acceptance criterion passed. | Write the scaffolds into the project, run the project's checks, report. |
| `PARTIAL` | At least one intent mapped, but the result is incomplete: an intent did not map or an acceptance check failed. | Write only mapped intents. Report unmapped intents and/or failed acceptance checks; ask the user before guessing. |
| `NEEDS_INPUT` | The gateway is missing information (ambiguous intent, uncertain profile, missing design decision). | Do not write anything. Ask the user the specific questions in `missing_information` / `intents[].interpretation.missing_information`. |
| `AMBIGUOUS` | A matcher result was ambiguous and the handoff was not strict. | Present `alternatives` to the user and ask which to use. Do not pick silently. |
| `FAILED` | No acceptable result: no intent mapped, or `strict` turned any unmapped intent into a whole-handoff failure. | Report the errors and the intent interpretations. Do not write code. |
| `EXPIRED` | The handoff deadline passed before evaluation. | Rebuild with a fresh deadline only if the user still wants it. |

`REJECTED` means pre-flight validation failed; `result` is null and there is
nothing to apply. Check `error.code` and `error.details`. `FAILED` and `EXPIRED`
may still carry a result with per-intent errors, so read it before reporting.

## Intent statuses

| Status | Meaning |
| --- | --- |
| `mapped` | One verified component mapping. Use `scaffold`, `mappings`, `verification`, `coverage`. |
| `unmapped` | No verified mapping. Read `interpretation.missing_information`. |
| `error` | The matcher or verifier failed for this intent. Read `error`. |

`result.summary` gives `mapped`, `unmapped`, `errored`, `high_confidence`,
`low_confidence`.

## What to inspect before writing

1. `result.outcome` and `result.acceptance.passed`.
2. `result.acceptance.checks` — each criterion with `passed` and `detail`.
3. `result.errors` — typed errors, including `retryable`.
4. `result.missing_information` — questions for the user.
5. `result.dependency_changes` — packages to add/upgrade and
   `requires_approval`.
6. `result.profile_conflicts` — project-vs-Design-MD conflicts.
7. Each `intents[]`: `status`, `mappings`, `scaffold`, `verification`,
   `coverage`, `alternatives`, `confidence`, `confidence_signals` and
   `warnings`.
8. `result.warnings` — typed non-fatal warnings. A
   `PREFERRED_COMPONENT_NOT_RETRIEVED` warning means a preferred id was not
   used; read `reason`, `suggested_fix` and `details.checks`, then either pick
   a retrieved candidate or fix the KB/policy problem. A warning does not
   invalidate the mapping, but do not silently ignore it.
9. `result.page_plan` and, in page mode, `result.page` — check `region_order`,
   `missing_intents` and `imports` before writing `Page.tsx`. `result.page.verification`
   is the gateway's own page-check report: when `passed` is false the outcome is
   `PARTIAL` and `issues` names each problem (for example `BROKEN_ANCHOR`). Fix
   the plan or ask; do not ship a page whose checks failed. Also run
   `verify_page` yourself on the final files.
10. `result.token_projection` — projected tokens for the target adapters.
    Merge them into the project theme; do not replace an existing theme file.
11. `ownership_returned` (or `get_handoff`) — the gateway has released the
    handoff.

## Reporting template

Use a compact report. Do not dump the entire JSON.

```markdown
## UI Gateway result

Outcome: COMPLETED (3/3 mapped, acceptance passed)

Applied:
- `submit-order` -> shadcn `Button` (verification: passed; coverage 100%)
- `orders-table` -> shadcn `Table` (verification: passed; coverage 100%)
- `summary-card` -> shadcn `Card` (verification: passed; coverage 100%)

Not applied:
- none

Dependency changes:
- none

Checks:
- `all_intents_mapped`: passed

Notes:
- Added `src/components/StatusCard.tsx`; the scaffold uses the project tokens.
```

For `PARTIAL` / `NEEDS_INPUT` / `AMBIGUOUS` / `FAILED`, replace "Applied" with
what was **not** applied and ask the specific questions. Never claim a file was
written unless you actually wrote it.

## Writing scaffolds

- The gateway returns code; it never writes files. You are the only writer.
- Preserve the scaffold's imports, component names, props and
  `data-element` attributes. If the project's formatter changes whitespace,
  that is fine; do not rename components.
- Write only intents with `status: "mapped"` and only when the outcome is
  `COMPLETED` or `PARTIAL`.
- If `dependency_changes` contains entries with `requires_approval: true`, ask
  the user before running an install.
- After writing, run the project's typecheck/lint. If a scaffold does not
  compile in the real project, report the exact error and do not "fix" it by
  inventing a different component.

## Ownership

The gateway returns ownership by writing a `RETURNED` event. `submit_handoff`
includes `ownership_returned`; `get_handoff` exposes `state` and
`ownership_returned`. If it is `false`, call `get_handoff` instead of assuming
the handoff is still running. Do not retry a submit while a lease is held;
`LEASE_EXPIRED` / `LEASE_CONFLICT` may be retried after the indicated wait.
