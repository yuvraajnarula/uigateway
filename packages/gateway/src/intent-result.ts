import type { MatchResult } from "@uigw/matcher";
import { GatewayError, type Intent, type IntentResult } from "@uigw/protocol";
import { computeConfidence, toConfidenceSignals } from "./confidence";

/**
 * The result-assembly stage for an intent that did not map: build an
 * `unmapped` IntentResult with alternatives, missing information, confidence
 * signals and (when semantics failed) a typed error. Pure; no gateway state.
 */
export function unmappedIntentResult(
  intent: Intent,
  issues: Array<{ message: string }>,
  alternatives: IntentResult["alternatives"],
  missingInformation: string[],
  match?: MatchResult,
  failures: string[] = [],
): IntentResult {
  const signals = match?.signals ?? { retrieval_score: 0, margin: 0, sample_agreement: null };
  return {
    intent_id: intent.id,
    status: "unmapped",
    interpretation: {
      intent_id: intent.id,
      summary: `${intent.intent_type} intent could not be mapped`,
      assumed: [
        ...(failures.length > 0
          ? [`verifier rejected every candidate: ${failures.slice(0, 3).join(" | ")}`]
          : []),
      ],
      missing_information: missingInformation,
      elements: intent.elements,
    },
    mappings: [],
    alternatives,
    scaffold: null,
    coverage: null,
    confidence: computeConfidence(signals, false),
    confidence_signals: toConfidenceSignals(signals, false),
    verification: null,
    ...(match?.warnings && match.warnings.length > 0 ? { warnings: match.warnings } : {}),
    ...(issues.length > 0
      ? {
          error: new GatewayError("INVALID_HANDOFF", issues.map((issue) => issue.message).join("; "), {
            intentId: intent.id,
          }).toPayload(),
        }
      : {}),
  };
}

/**
 * The no-match failure stage: build the NO_MATCH error naming the closest
 * candidate and a concrete suggested fix, after every attempt failed
 * verification. Pure; no gateway state.
 */
export function noMatchFailure(
  intent: Intent,
  lastMatch: MatchResult | undefined,
  lastFailures: string[],
  excluded: string[],
  attempts: number,
): GatewayError {
  const closest = lastMatch?.candidates[0];
  const closestLabel = closest
    ? `${closest.entry.component_id} (${closest.reasons.slice(0, 2).join("; ")})`
    : "no candidate was close enough to try";
  const firstFailure = lastFailures[0];
  const suggestedFix = closest
    ? `Make ${closest.entry.component_id} pass verification: ${firstFailure ?? "see failures"}`
    : "Add a local component for this intent, or relax the Design MD constraint that excluded the library";
  return new GatewayError(
    "NO_MATCH",
    `no candidate satisfied verification after ${attempts} attempt(s); closest was ${closestLabel}` +
      (firstFailure ? `, rejected because: ${firstFailure}` : ""),
    {
      intentId: intent.id,
      details: {
        closest_candidate: closest?.entry.component_id ?? null,
        tried: [...excluded],
        failures: lastFailures.slice(0, 6),
        suggested_fix: [suggestedFix],
      },
    },
  );
}