import type { ConfidenceSignals } from "@uigw/protocol";
import type { MatchSignals } from "@uigw/matcher";

/**
 * Confidence is derived from measurable signals only. Nothing a model says
 * about its own certainty enters this function.
 */
export function computeConfidence(signals: MatchSignals, firstPassVerified: boolean): number {
  const agreement = signals.sample_agreement ?? 0.5;
  const value =
    0.4 * clamp01(signals.retrieval_score) +
    0.25 * clamp01(signals.margin) +
    0.2 * (firstPassVerified ? 1 : 0) +
    0.15 * clamp01(agreement);
  return Math.round(clamp01(value) * 1000) / 1000;
}

export function confidenceBucket(value: number): "high" | "medium" | "low" {
  if (value >= 0.8) return "high";
  if (value >= 0.55) return "medium";
  return "low";
}

export function toConfidenceSignals(signals: MatchSignals, firstPassVerified: boolean): ConfidenceSignals {
  return {
    retrieval_score: clamp01(signals.retrieval_score),
    margin: clamp01(signals.margin),
    first_pass_verified: firstPassVerified,
    sample_agreement: signals.sample_agreement,
  };
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}
