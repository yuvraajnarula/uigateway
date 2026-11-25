import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runComparison } from "./baseline";
import { fixturesDir } from "./golden";

async function main(): Promise<number> {
  const report = await runComparison();
  const out = join(fixturesDir(), "..", "out", "baseline-report.json");
  try {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  } catch {
    // Reporting to stdout is the primary contract; the file is a convenience.
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return report.thresholds_passed ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
    process.exitCode = 2;
  });
