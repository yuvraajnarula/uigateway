import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runComparison } from "../evals/src/baseline";
import { renderCalibrationSvg } from "../evals/src/calibration-svg";

async function main(): Promise<number> {
  const report = await runComparison();
  const full = report.arms.find((arm) => arm.name === "full_skill")!;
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
  writeFileSync(
    jsonPath,
    `${JSON.stringify(
      {
        generated_at: report.generated_at,
        model_info: report.model_info,
        calibration: report.calibration,
        full_skill_metrics: full.metrics,
      },
      null,
      2,
    )}\n`,
    "utf8",
  );

  const rows = report.calibration.bins.filter((bin) => bin.count > 0);
  process.stdout.write(
    `${JSON.stringify(
      {
        written: [svgPath, jsonPath],
        answered: report.calibration.answered,
        abstained: report.calibration.abstained,
        coverage: report.calibration.coverage,
        ece: report.calibration.ece,
        brier: report.calibration.brier,
        mean_confidence: report.calibration.mean_confidence,
        accuracy: report.calibration.accuracy,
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
