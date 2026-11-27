import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runComparison, type BaselineReport } from "./baseline";
import { fixturesDir } from "./golden";

async function main(): Promise<number> {
  const report = await runComparison({});

  const out = join(fixturesDir(), "..", "out", "phase9-report.json");
  try {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  } catch {
    // Reporting to stdout is the primary contract; the file is a convenience.
  }

  const full = report.arms.find((arm) => arm.name === "full_skill")!;
  const vendor = report.arms.find((arm) => arm.name === "vendor_mcp_tsc")!;

  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);

  // Phase 9 gate: documented reproducible win over arm (b) on invalid-prop and
  // constraint-violation rates, or a decision to narrow the product.
  const propWin = full.metrics.invalid_prop_rate < vendor.metrics.invalid_prop_rate;
  const constraintWin = full.metrics.constraint_violation_rate < vendor.metrics.constraint_violation_rate;
  const gatePassed = propWin && constraintWin;

  process.stdout.write(`\n=== PHASE 9 GATE ===`);
  process.stdout.write(`\nFull skill invalid_prop_rate:    ${full.metrics.invalid_prop_rate}`);
  process.stdout.write(`\nVendor MCP + tsc invalid_prop_rate: ${vendor.metrics.invalid_prop_rate}`);
  process.stdout.write(`\nFull skill constraint_violation_rate: ${full.metrics.constraint_violation_rate}`);
  process.stdout.write(`\nVendor MCP + tsc constraint_violation_rate: ${vendor.metrics.constraint_violation_rate}`);
  process.stdout.write(`\nInvalid prop rate win: ${propWin}`);
  process.stdout.write(`\nConstraint violation win: ${constraintWin}`);
  process.stdout.write(`\nGate: ${gatePassed ? "PASSED" : "FAILED"}`);
  process.stdout.write(`\nReport written to: ${out}\n`);

  return gatePassed ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
    process.exitCode = 2;
  });
