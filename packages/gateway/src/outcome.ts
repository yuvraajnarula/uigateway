import type { GatewayResult, Handoff, IntentResult } from "@uigw/protocol";

export type IntentOutcomeKind = "mapped" | "ambiguous" | "needs_input" | "error" | "quarantined";

export interface IntentOutcome {
  intentId: string;
  kind: IntentOutcomeKind;
}

/**
 * The outcome stage: collapse per-intent results into one handoff outcome.
 * Pure and side-effect free so the aggregation rule (including strict mode and
 * the all-unmapped-needs-input case) can be tested on its own.
 */
export function aggregateOutcome(
  handoff: Handoff,
  outcomes: IntentOutcome[],
  intents: IntentResult[],
): GatewayResult["outcome"] {
  const total = outcomes.length;
  const mapped = outcomes.filter((outcome) => outcome.kind === "mapped").length;
  const needsInput = outcomes.some((outcome) => outcome.kind === "needs_input");
  const ambiguous = outcomes.some((outcome) => outcome.kind === "ambiguous");

  if (total > 0 && mapped === total) return "COMPLETED";
  if (mapped > 0) return handoff.strict ? "FAILED" : "PARTIAL";
  if (needsInput) return "NEEDS_INPUT";
  if (ambiguous) return "AMBIGUOUS";
  if (
    intents.length > 0 &&
    intents.every(
      (intent) =>
        intent.status === "unmapped" && intent.interpretation.missing_information.length > 0,
    )
  ) {
    return "NEEDS_INPUT";
  }
  return "FAILED";
}