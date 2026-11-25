import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createAnthropicModelCall, createClaudeSelectionModel } from "@uigw/matcher";
import { runComparison } from "./baseline";
import { fixturesDir } from "./golden";

async function main(): Promise<number> {
  const model = process.env.UIGW_CLAUDE_MODEL ?? "claude-sonnet-5-5";
  const call = createAnthropicModelCall({ model });
  const selector = createClaudeSelectionModel({ model, retries: 1, maxCandidates: 5 });
  const unrankedSelector = createClaudeSelectionModel({ model, retries: 1, maxCandidates: 50 });
  const limit = parseLimit(process.env.UIGW_EVAL_LIMIT);

  const report = await runComparison({
    model: selector,
    noRetrievalModel: unrankedSelector,
    plainCall: call,
    modelInfo: { provider: "anthropic", id: model },
    ...(limit ? { limit } : {}),
  });

  const out = join(fixturesDir(), "..", "out", "claude-baseline-report.json");
  try {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  } catch {
    // stdout is the primary contract; the file is a convenience.
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return report.thresholds_passed ? 0 : 1;
}

function parseLimit(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error("UIGW_EVAL_LIMIT must be a positive integer");
  }
  return value;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 2;
  });
