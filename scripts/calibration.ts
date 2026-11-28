import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  DEFAULT_CONFIDENCE_WEIGHTS,
  IsotonicCalibrator,
  computeConfidence,
  expectedCalibrationError,
  fitLogisticWeights,
} from "../packages/gateway/src/confidence";
import { runComparison } from "../evals/src/baseline";
import { renderCalibrationSvg } from "../evals/src/calibration-svg";

async function main(): Promise<number> {
  const report = await runComparison();
  const full = report.arms.find((arm) => arm.name === "full_skill")!;

  const samples = full.predictions
    .filter((prediction) => prediction.signals && prediction.predicted.length > 0)
    .map((prediction) => ({
      signals: {
        retrieval_score: prediction.signals!.retrieval_score,
        margin: prediction.signals!.margin,
        sample_agreement: prediction.signals!.sample_agreement,
      },
      first_pass_verified: prediction.signals!.first_pass_verified,
      correct: prediction.acceptable.includes(prediction.predicted[0]!),
    }));

  const fitted = fitLogisticWeights(samples);
  const rawPoints = samples.map((sample) => ({
    value: computeConfidence(sample.signals, sample.first_pass_verified),
    correct: sample.correct,
  }));
  const isotonic = IsotonicCalibrator.fit(rawPoints);
  const before = expectedCalibrationError(
    rawPoints.map((point) => ({ confidence: point.value, correct: point.correct })),
  );
  const after = expectedCalibrationError(
    rawPoints.map((point) => ({ confidence: isotonic.predict(point.value), correct: point.correct })),
  );

  const title = `Confidence calibration — ${full.name}`;
  const subtitle =
    `n=${report.calibration.answered} answered · abstained=${report.calibration.abstained} · ` +
    `coverage=${report.calibration.coverage.toFixed(3)} · ECE=${report.calibration.ece.toFixed(3)} · ` +
    `Brier=${report.calibration.brier.toFixed(3)}`;

  const svg = renderCalibrationSvg(report.calibration, { title, subtitle });
  const svgPath = join("docs", "calibration.svg");
  writeFileSync(svgPath, svg, "utf8");

  const jsonPath = join("evals", "out", "calibration.json");
  mkdirSync(dirname(jsonPath), { recursive: true });
  const payload = {
    generated_at: report.generated_at,
    model_info: report.model_info,
    calibration: report.calibration,
    fitted_weights: fitted,
    default_weights: DEFAULT_CONFIDENCE_WEIGHTS,
    isotonic: isotonic.toJSON(),
    ece_before: before,
    ece_after_isotonic: after,
    samples: samples.length,
    full_skill_metrics: full.metrics,
  };
  writeFileSync(jsonPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");

  const rows = report.calibration.bins.filter((bin) => bin.count > 0);
  process.stdout.write(
    `${JSON.stringify(
      {
        written: [svgPath, jsonPath],
        answered: report.calibration.answered,
        abstained: report.calibration.abstained,
        coverage: report.calibration.coverage,
        ece: report.calibration.ece,
        ece_before: before,
        ece_after_isotonic: after,
        brier: report.calibration.brier,
        mean_confidence: report.calibration.mean_confidence,
        accuracy: report.calibration.accuracy,
        fitted_weights: fitted,
        samples: samples.length,
        bins: rows,
      },
      null,
      2,
    )}\n`,
  );
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
    process.exitCode = 1;
  });
