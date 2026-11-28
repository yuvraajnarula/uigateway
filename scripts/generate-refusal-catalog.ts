#!/usr/bin/env tsx
/**
 * Generate docs/refusal-catalog.md from the protocol ErrorCode enum. The
 * catalog is the agent-facing list of every refusal, whether it is retryable,
 * and what to do next. Run with `npm run docs:refusals`.
 */
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { ErrorCodeSchema, RETRYABLE, type ErrorCode } from "../packages/protocol/src/index";

const FIXES: Record<ErrorCode, string> = {
  INVALID_HANDOFF: "Fix the schema, hash, semantic issue or Design MD error named in the message, then rebuild. Do not submit again unchanged.",
  INTEGRITY_MISMATCH: "Re-read the Design MD and rebuild the handoff so design_md_hash matches the normalized text.",
  CONFLICT: "The handoff_id was already used with different content. Use a new handoff_id; do not overwrite history.",
  UNSATISFIABLE_CONSTRAINTS: "The Design MD contradicts itself or the project. Remove the conflicting constraint or add the missing provider.",
  NO_MATCH: "No vetted component survived verification. Read the failures, add a local component, or relax the constraint that filtered the candidates.",
  KB_STALE: "Call describe_kb and rebuild with the returned kb_version.",
  LEASE_EXPIRED: "Ownership was not returned in time. Retry with a new handoff or recover the expired result.",
  LEASE_CONFLICT: "Another process owns this handoff. Wait for its lease or use a different handoff_id.",
  UNSUPPORTED: "The framework, schema version or library is not supported. Ask the user; do not guess a fallback.",
  INTERNAL: "Report the message with the handoff id. Do not retry automatically.",
  RESULT_REJECTED: "The returned result failed its integrity check. Report it; do not apply it.",
};

const rows = ErrorCodeSchema.options.map(
  (code) => `| \`${code}\` | ${RETRYABLE[code] ? "yes" : "no"} | ${FIXES[code]} |`,
);

writeFileSync(
  join(process.cwd(), "docs", "refusal-catalog.md"),
  [
    "# Refusal catalog",
    "",
    "Generated from `ErrorCodeSchema` and `RETRYABLE` in `packages/protocol/src/errors.ts`.",
    "Do not edit by hand; run `npm run docs:refusals`.",
    "",
    "The gateway fails closed. A refusal is data: report it, answer the missing",
    "information, or fix the input. Never replace a refused mapping with a guess.",
    "",
    "| Code | Retryable | What to do |",
    "| --- | --- | --- |",
    ...rows,
    "",
    "## Outcomes",
    "",
    "| Outcome | Meaning | Action |",
    "| --- | --- | --- |",
    "| `COMPLETED` | Every intent mapped and acceptance passed. | Apply the scaffolds. |",
    "| `PARTIAL` | Some intents mapped; others refused or acceptance failed. | Apply mapped intents only and report the rest. |",
    "| `NEEDS_INPUT` | The gateway needs a decision or a fact. | Write nothing; ask the questions in `missing_information`. |",
    "| `AMBIGUOUS` | Two or more candidates are too close to choose. | Ask the user to pick from the returned alternatives. |",
    "| `FAILED` | Nothing could be mapped, or a hard failure occurred. | Read `errors`; do not retry unchanged. |",
    "| `EXPIRED` | The lease expired before the result was written. | Recover or resubmit with a new handoff. |",
    "",
  ].join("\n"),
  "utf8",
);
process.stdout.write(`wrote ${rows.length} error codes to docs/refusal-catalog.md\n`);
