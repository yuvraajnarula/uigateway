export interface EvalRecord {
  item_id: string;
  /** Top predicted component ids, best first. Empty means abstained. */
  predicted: string[];
  acceptable: string[];
  schema_valid: boolean;
  constraints_ok: boolean;
  confidence: number;
  outcome: string;
  /** Imports that are unused or unresolved (arm b: vendor MCP + tsc loop). */
  invalid_imports: string[];
  /** Props that do not match the library's real types (arm b: vendor MCP + tsc loop). */
  invalid_props: string[];
  /** Number of tsc/fix retries before reaching a passing state. 0 = first attempt passed. */
  turns_to_green: number;
  /** The gateway refused this item (no mapping returned). */
  refused: boolean;
  /** The refusal was correct: no acceptable component exists for this intent. */
  refusal_correct: boolean;
  /** The gateway accepted but the prediction is not in the acceptable set. */
  unsafe_accept: boolean;
}

export interface MetricsReport {
  n: number;
  schema_validity: number;
  hallucination_rate: number;
  constraint_violation_rate: number;
  acceptable_set_hit_rate: number;
  acceptable_set_hit_interval: { low: number; high: number; center: number };
  silent_wrong_rate: number;
  abstention_rate: number;
  /** Rate of predictions with unused or unresolved imports. */
  invalid_import_rate: number;
  /** Rate of predictions whose props do not match real library types. */
  invalid_prop_rate: number;
  /** Average number of tsc/fix retries to reach a passing state. */
  turns_to_green: number;
  /** When the gateway refused, was it correct to refuse? */
  refusal_precision: number;
  /** When the gateway accepted, was it wrong to accept (not in acceptable set)? */
  unsafe_accept_rate: number;
  counts: {
    hits: number;
    hallucinations: number;
    predicted: number;
    silent_wrong: number;
    abstained: number;
    invalid_imports: number;
    invalid_props: number;
    refusals: number;
    correct_refusals: number;
    unsafe_accepts: number;
  };
}

export interface TaskOutcomeRecord {
  item_id: string;
  /** The project's real tsc accepted the generated code. */
  compiles: boolean | null;
  /** The page checks reported no error-severity findings. */
  lint_clean: boolean;
  /** Basic a11y checks passed (alt text, accessible names, main landmark). */
  a11y_clean: boolean;
  /** No forbidden library/pattern from the Design MD. */
  constraints_ok: boolean;
  /** Only installed or Design-MD-allowed libraries were imported. */
  libraries_allowed: boolean;
  /** Design MD token names appear where the generated code uses literal values. */
  tokens_matched: boolean | null;
  tool_calls: number;
  tokens: number | null;
  wall_ms: number;
  predicted: string[];
  acceptable: string[];
}

export interface TaskOutcomeReport {
  n: number;
  compile_rate: number;
  compile_interval: WilsonInterval;
  lint_clean_rate: number;
  a11y_clean_rate: number;
  constraint_free_rate: number;
  library_compliance_rate: number;
  token_match_rate: number | null;
  acceptable_set_hit_rate: number;
  mean_tool_calls: number;
  mean_tokens: number | null;
  mean_wall_ms: number;
}

export interface WilsonInterval {
  low: number;
  high: number;
  center: number;
}

export interface CalibrationBin {
  lower: number;
  upper: number;
  count: number;
  count_correct: number;
  count_incorrect: number;
  mean_confidence: number | null;
  accuracy: number | null;
  gap: number | null;
}

export interface CalibrationReport {
  total: number;
  answered: number;
  abstained: number;
  coverage: number;
  bins: CalibrationBin[];
  /** Expected calibration error over answered items. */
  ece: number;
  /** Brier score over answered items. */
  brier: number;
  mean_confidence: number;
  accuracy: number;
}

/**
 * Wilson score interval. With ~100 labeled items at ~80% accuracy the 95%
 * interval is about plus or minus 8 points; only large gaps are meaningful.
 */
export function wilsonInterval(successes: number, total: number, z = 1.96): WilsonInterval {
  if (total === 0) return { low: 0, high: 1, center: 0 };
  const p = successes / total;
  const denominator = 1 + (z * z) / total;
  const center = (p + (z * z) / (2 * total)) / denominator;
  const margin = (z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))) / denominator;
  return {
    low: round(Math.max(0, center - margin)),
    high: round(Math.min(1, center + margin)),
    center: round(center),
  };
}

/**
 * Reliability data for the confidence signal. Abstentions are excluded from
 * the bins (they carry no top prediction), but reported as coverage loss.
 */
export function computeCalibration(records: EvalRecord[], binCount = 10): CalibrationReport {
  if (binCount < 1) throw new Error("binCount must be at least 1");
  const answered = records.filter((record) => record.predicted.length > 0);
  const bins: CalibrationBin[] = [];

  for (let index = 0; index < binCount; index += 1) {
    const lower = index / binCount;
    const upper = (index + 1) / binCount;
    const inBin = answered.filter((record) => {
      const confidence = clamp01(record.confidence);
      return index === binCount - 1
        ? confidence >= lower && confidence <= upper
        : confidence >= lower && confidence < upper;
    });
    const correct = inBin.filter(isCorrect).length;
    const meanConfidence = inBin.length > 0 ? average(inBin.map((record) => clamp01(record.confidence))) : null;
    const accuracy = inBin.length > 0 ? correct / inBin.length : null;
    bins.push({
      lower: round(lower),
      upper: round(upper),
      count: inBin.length,
      count_correct: correct,
      count_incorrect: inBin.length - correct,
      mean_confidence: meanConfidence === null ? null : round(meanConfidence),
      accuracy: accuracy === null ? null : round(accuracy),
      gap: accuracy === null || meanConfidence === null ? null : round(Math.abs(accuracy - meanConfidence)),
    });
  }

  const ece = answered.length > 0 ? bins.reduce((sum, bin) => sum + (bin.count / answered.length) * (bin.gap ?? 0), 0) : 0;
  const brier =
    answered.length > 0
      ? answered.reduce((sum, record) => {
          const outcome = isCorrect(record) ? 1 : 0;
          return sum + (clamp01(record.confidence) - outcome) ** 2;
        }, 0) / answered.length
      : 0;

  return {
    total: records.length,
    answered: answered.length,
    abstained: records.length - answered.length,
    coverage: rate(answered.length, records.length),
    bins,
    ece: round(ece),
    brier: round(brier),
    mean_confidence:
      answered.length > 0 ? round(average(answered.map((record) => clamp01(record.confidence)))) : 0,
    accuracy: answered.length > 0 ? round(answered.filter(isCorrect).length / answered.length) : 0,
  };
}

export function computeTaskOutcomes(records: TaskOutcomeRecord[]): TaskOutcomeReport {
  const n = records.length;
  const compiled = records.filter((record) => record.compiles === true).length;
  const withTokens = records.filter((record) => record.tokens_matched !== null);
  return {
    n,
    compile_rate: rate(compiled, records.filter((record) => record.compiles !== null).length),
    compile_interval: wilsonInterval(compiled, Math.max(1, records.filter((record) => record.compiles !== null).length)),
    lint_clean_rate: rate(records.filter((record) => record.lint_clean).length, n),
    a11y_clean_rate: rate(records.filter((record) => record.a11y_clean).length, n),
    constraint_free_rate: rate(records.filter((record) => record.constraints_ok).length, n),
    library_compliance_rate: rate(records.filter((record) => record.libraries_allowed).length, n),
    token_match_rate:
      withTokens.length > 0
        ? rate(withTokens.filter((record) => record.tokens_matched).length, withTokens.length)
        : null,
    acceptable_set_hit_rate: rate(
      records.filter(
        (record) => record.predicted.length > 0 && record.acceptable.includes(record.predicted[0]!),
      ).length,
      n,
    ),
    mean_tool_calls: n > 0 ? round(records.reduce((sum, record) => sum + record.tool_calls, 0) / n) : 0,
    mean_tokens:
      records.some((record) => record.tokens !== null)
        ? round(
            records.reduce((sum, record) => sum + (record.tokens ?? 0), 0) /
              Math.max(1, records.filter((record) => record.tokens !== null).length),
          )
        : null,
    mean_wall_ms: n > 0 ? round(records.reduce((sum, record) => sum + record.wall_ms, 0) / n) : 0,
  };
}

function isCorrect(record: EvalRecord): boolean {
  return record.predicted.length > 0 && record.acceptable.includes(record.predicted[0]!);
}

function average(values: number[]): number {
  return values.length === 0 ? 0 : values.reduce((sum, value) => sum + value, 0) / values.length;
}

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
}

export function computeMetrics(records: EvalRecord[], knownComponentIds: Set<string>): MetricsReport {
  const n = records.length;
  const predicted = records.flatMap((record) => record.predicted);
  const hallucinations = predicted.filter((id) => !knownComponentIds.has(id)).length;
  const hits = records.filter(
    (record) =>
      (record.acceptable.length === 0 &&
        record.predicted.length === 0 &&
        record.outcome !== "FAILED") ||
      (record.predicted.length > 0 && record.acceptable.includes(record.predicted[0]!)),
  ).length;
  const silentWrong = records.filter(
    (record) =>
      record.predicted.length > 0 &&
      !record.acceptable.includes(record.predicted[0]!) &&
      record.confidence >= 0.8,
  ).length;
  const abstained = records.filter((record) => record.predicted.length === 0).length;
  const invalidImports = records.flatMap((record) => record.invalid_imports).length;
  const invalidProps = records.flatMap((record) => record.invalid_props).length;
  const refusals = records.filter((record) => record.refused).length;
  const correctRefusals = records.filter((record) => record.refusal_correct).length;
  const unsafeAccepts = records.filter((record) => record.unsafe_accept).length;
  const turnsToGreen = records.reduce((sum, record) => sum + record.turns_to_green, 0);

  return {
    n,
    schema_validity: rate(records.filter((record) => record.schema_valid).length, n),
    hallucination_rate: rate(hallucinations, predicted.length),
    constraint_violation_rate: rate(records.filter((record) => !record.constraints_ok).length, n),
    acceptable_set_hit_rate: rate(hits, n),
    acceptable_set_hit_interval: wilsonInterval(hits, n),
    silent_wrong_rate: rate(silentWrong, n),
    abstention_rate: rate(abstained, n),
    invalid_import_rate: rate(invalidImports, n),
    invalid_prop_rate: rate(invalidProps, n),
    turns_to_green: n > 0 ? round(turnsToGreen / n) : 0,
    refusal_precision: refusals > 0 ? round(correctRefusals / refusals) : 1,
    unsafe_accept_rate: rate(unsafeAccepts, n),
    counts: {
      hits,
      hallucinations,
      predicted: predicted.length,
      silent_wrong: silentWrong,
      abstained,
      invalid_imports: invalidImports,
      invalid_props: invalidProps,
      refusals,
      correct_refusals: correctRefusals,
      unsafe_accepts: unsafeAccepts,
    },
  };
}

export interface Thresholds {
  pre_registered_on: string;
  metrics: {
    schema_validity_min: number;
    hallucination_rate_max: number;
    constraint_violation_rate_max: number;
    hit_rate_min: number;
    silent_wrong_rate_max: number;
  };
  notes?: string;
}

export function checkThresholds(report: MetricsReport, thresholds: Thresholds): Array<{ metric: string; value: number; limit: number; passed: boolean }> {
  return [
    {
      metric: "schema_validity",
      value: report.schema_validity,
      limit: thresholds.metrics.schema_validity_min,
      passed: report.schema_validity >= thresholds.metrics.schema_validity_min,
    },
    {
      metric: "hallucination_rate",
      value: report.hallucination_rate,
      limit: thresholds.metrics.hallucination_rate_max,
      passed: report.hallucination_rate <= thresholds.metrics.hallucination_rate_max,
    },
    {
      metric: "constraint_violation_rate",
      value: report.constraint_violation_rate,
      limit: thresholds.metrics.constraint_violation_rate_max,
      passed: report.constraint_violation_rate <= thresholds.metrics.constraint_violation_rate_max,
    },
    {
      metric: "acceptable_set_hit_rate",
      value: report.acceptable_set_hit_rate,
      limit: thresholds.metrics.hit_rate_min,
      passed: report.acceptable_set_hit_rate >= thresholds.metrics.hit_rate_min,
    },
    {
      metric: "silent_wrong_rate",
      value: report.silent_wrong_rate,
      limit: thresholds.metrics.silent_wrong_rate_max,
      passed: report.silent_wrong_rate <= thresholds.metrics.silent_wrong_rate_max,
    },
  ];
}

function rate(count: number, total: number): number {
  if (total === 0) return 0;
  return round(count / total);
}

function round(value: number): number {
  return Math.round(value * 1000) / 1000;
}
