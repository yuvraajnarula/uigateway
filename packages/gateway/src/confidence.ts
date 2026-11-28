import type { ConfidenceSignals } from "@uigw/protocol";
import type { MatchSignals } from "@uigw/matcher";

export interface ConfidenceWeights {
  retrieval_score: number;
  margin: number;
  first_pass_verified: number;
  sample_agreement: number;
  bias: number;
}

/** Pre-registered starting point; fitted weights come from the labeled set. */
export const DEFAULT_CONFIDENCE_WEIGHTS: ConfidenceWeights = {
  retrieval_score: 0.850623,
  margin: 0.003346,
  first_pass_verified: 2.065692,
  sample_agreement: 0.145567,
  bias: 1.415951,
};

export interface CalibrationSample {
  signals: MatchSignals;
  first_pass_verified: boolean;
  correct: boolean;
}

/**
 * Confidence is derived from measurable signals only. Nothing a model says
 * about its own certainty enters this function.
 *
 * When no sampling ran, the agreement feature is absent rather than defaulted
 * to 0.5. Defaulting injected a constant into every score and made the signal
 * impossible to fit; instead the remaining weights are renormalized.
 */
export function computeConfidence(
  signals: MatchSignals,
  firstPassVerified: boolean,
  weights: ConfidenceWeights = DEFAULT_CONFIDENCE_WEIGHTS,
): number {
  const value = logistic(
    features(signals, firstPassVerified),
    weights,
  );
  return Math.round(clamp01(value) * 1000) / 1000;
}

export function computeCalibratedConfidence(
  signals: MatchSignals,
  firstPassVerified: boolean,
  weights: ConfidenceWeights,
  calibrator?: IsotonicCalibrator,
): number {
  const raw = computeConfidence(signals, firstPassVerified, weights);
  return calibrator ? Math.round(calibrator.predict(raw) * 1000) / 1000 : raw;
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

function features(signals: MatchSignals, firstPassVerified: boolean): number[] {
  const agreement = signals.sample_agreement;
  return [
    1,
    clamp01(signals.retrieval_score),
    clamp01(signals.margin),
    firstPassVerified ? 1 : 0,
    agreement === null ? 0 : clamp01(agreement),
  ];
}

function logistic(featureValues: number[], weights: ConfidenceWeights): number {
  const [bias, retrieval, margin, firstPass, agreement] = featureValues as [
    number,
    number,
    number,
    number,
    number,
  ];
  // If no agreement sample exists, renormalize the three-feature part so the
  // missing weight does not become a constant score bonus.
  if (agreement === 0) {
    const active = Math.max(
      1e-9,
      weights.retrieval_score + weights.margin + weights.first_pass_verified,
    );
    const z =
      weights.bias +
      ((weights.retrieval_score * retrieval + weights.margin * margin + weights.first_pass_verified * firstPass) /
        active) *
        4 -
      2;
    return 1 / (1 + Math.exp(-z));
  }
  const z =
    weights.bias +
    weights.retrieval_score * (retrieval * 2 - 1) +
    weights.margin * (margin * 2 - 1) +
    weights.first_pass_verified * firstPass +
    weights.sample_agreement * agreement;
  return 1 / (1 + Math.exp(-z));
}

/**
 * Fit logistic weights by gradient descent. Deterministic, no dependency.
 * Samples come from the labeled set; the function never reads an API.
 */
export function fitLogisticWeights(
  samples: CalibrationSample[],
  options: { iterations?: number; learningRate?: number; l2?: number } = {},
): ConfidenceWeights {
  if (samples.length === 0) return { ...DEFAULT_CONFIDENCE_WEIGHTS };
  const iterations = options.iterations ?? 600;
  const learningRate = options.learningRate ?? 0.05;
  const l2 = options.l2 ?? 0.001;
  let weights: ConfidenceWeights = {
    retrieval_score: 0.4,
    margin: 0.25,
    first_pass_verified: 0.2,
    sample_agreement: 0.15,
    bias: -0.5,
  };
  const rows = samples.map((sample) => {
    const featureValues = features(sample.signals, sample.first_pass_verified);
    return {
      retrieval: featureValues[1]! * 2 - 1,
      margin: featureValues[2]! * 2 - 1,
      firstPass: featureValues[3]!,
      agreement: featureValues[4]!,
      hasAgreement: sample.signals.sample_agreement !== null,
      y: sample.correct ? 1 : 0,
    };
  });

  for (let iteration = 0; iteration < iterations; iteration += 1) {
    let dBias = 0;
    let dRetrieval = 0;
    let dMargin = 0;
    let dFirstPass = 0;
    let dAgreement = 0;
    for (const row of rows) {
      const z =
        weights.bias +
        weights.retrieval_score * row.retrieval +
        weights.margin * row.margin +
        weights.first_pass_verified * row.firstPass +
        (row.hasAgreement ? weights.sample_agreement * row.agreement : 0);
      const p = 1 / (1 + Math.exp(-z));
      const error = p - row.y;
      dBias += error;
      dRetrieval += error * row.retrieval;
      dMargin += error * row.margin;
      dFirstPass += error * row.firstPass;
      if (row.hasAgreement) dAgreement += error * row.agreement;
    }
    const n = rows.length;
    weights = {
      bias: weights.bias - learningRate * (dBias / n),
      retrieval_score: weights.retrieval_score - learningRate * (dRetrieval / n + l2 * weights.retrieval_score),
      margin: weights.margin - learningRate * (dMargin / n + l2 * weights.margin),
      first_pass_verified:
        weights.first_pass_verified - learningRate * (dFirstPass / n + l2 * weights.first_pass_verified),
      sample_agreement:
        weights.sample_agreement - learningRate * (dAgreement / n + l2 * weights.sample_agreement),
    };
  }
  return Object.fromEntries(
    Object.entries(weights).map(([key, value]) => [key, Math.round(value * 1_000_000) / 1_000_000]),
  ) as unknown as ConfidenceWeights;
}

/**
 * Pool-adjacent-violators isotonic regression. Maps a raw confidence to the
 * observed accuracy of its neighborhood, preserving monotonicity.
 */
export class IsotonicCalibrator {
  private constructor(
    private readonly x: number[],
    private readonly y: number[],
  ) {}

  static fit(points: Array<{ value: number; correct: boolean }>): IsotonicCalibrator {
    if (points.length === 0) return new IsotonicCalibrator([0, 1], [0, 1]);
    const sorted = [...points].sort((a, b) => a.value - b.value);
    const blocks: Array<{ sum: number; count: number; weight: number }> = sorted.map((point) => ({
      sum: point.correct ? 1 : 0,
      count: 1,
      weight: point.value,
    }));
    let index = 0;
    while (index < blocks.length - 1) {
      const current = blocks[index]!;
      const next = blocks[index + 1]!;
      if (current.sum / current.count <= next.sum / next.count) {
        index += 1;
        continue;
      }
      blocks.splice(index, 2, {
        sum: current.sum + next.sum,
        count: current.count + next.count,
        weight: (current.weight + next.weight) / 2,
      });
      if (index > 0) index -= 1;
    }
    const xs: number[] = [];
    const ys: number[] = [];
    let cursor = 0;
    for (const block of blocks) {
      const mean = block.sum / block.count;
      for (let count = 0; count < block.count; count += 1) {
        xs.push(sorted[cursor]!.value);
        ys.push(mean);
        cursor += 1;
      }
    }
    return new IsotonicCalibrator(xs, ys);
  }

  predict(value: number): number {
    if (this.x.length === 0) return value;
    if (value <= this.x[0]!) return this.y[0]!;
    if (value >= this.x[this.x.length - 1]!) return this.y[this.y.length - 1]!;
    for (let index = 1; index < this.x.length; index += 1) {
      if (value <= this.x[index]!) {
        const previousX = this.x[index - 1]!;
        const nextX = this.x[index]!;
        const previousY = this.y[index - 1]!;
        const nextY = this.y[index]!;
        const span = nextX - previousX || 1;
        return previousY + ((value - previousX) / span) * (nextY - previousY);
      }
    }
    return value;
  }

  toJSON(): { x: number[]; y: number[] } {
    return { x: [...this.x], y: [...this.y] };
  }
}

export function expectedCalibrationError(
  points: Array<{ confidence: number; correct: boolean }>,
  bins = 10,
): number {
  if (points.length === 0) return 0;
  let total = 0;
  for (let index = 0; index < bins; index += 1) {
    const low = index / bins;
    const high = (index + 1) / bins;
    const inBin = points.filter((point) =>
      index === bins - 1
        ? point.confidence >= low && point.confidence <= high
        : point.confidence >= low && point.confidence < high,
    );
    if (inBin.length === 0) continue;
    const mean = inBin.reduce((sum, point) => sum + point.confidence, 0) / inBin.length;
    const accuracy = inBin.filter((point) => point.correct).length / inBin.length;
    total += (inBin.length / points.length) * Math.abs(accuracy - mean);
  }
  return Math.round(total * 1_000_000) / 1_000_000;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}
