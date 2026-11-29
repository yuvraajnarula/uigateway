#!/usr/bin/env tsx
import { mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { runAgentEval } from "./agent-eval";

function limitFromArgs(): number | undefined {
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--limit" && i + 1 < args.length) {
      const value = Number(args[i + 1]);
      if (Number.isInteger(value) && value > 0) return value;
    }
  }
  return undefined;
}

async function main(): Promise<number> {
  const limit = limitFromArgs();
  const report = await runAgentEval(limit ? { limit } : {});
  const outDir = resolve("evals", "out");
  mkdirSync(outDir, { recursive: true });
  writeFileSync(join(outDir, "agent-report.json"), `${JSON.stringify(report, null, 2)}\n`);

  process.stdout.write(
    `${JSON.stringify(
      {
        passed: report.passed,
        total: report.total,
        positives: report.positives,
        built: report.built,
        validated: report.validated,
        submitted: report.submitted,
        mapped: report.mapped,
        mapped_rate: Number(report.mapped_rate.toFixed(3)),
        tool_calls_total: report.tool_calls_total,
        tool_calls_per_item: report.tool_calls_per_item,
        max_tool_calls: report.max_tool_calls,
        failures: report.failures,
      },
      null,
      2,
    )}\n`,
  );
  return report.passed ? 0 : 1;
}

main()
  .then((code) => process.exit(code))
  .catch((error) => {
    process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
    process.exit(1);
  });
