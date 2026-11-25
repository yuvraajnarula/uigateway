import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runComparison } from "./baseline";
import { fixturesDir } from "./golden";
import { createLocalLlmSelectionModel, createSimulatedModel, type LocalLlmOptions, type SimulatedBehaviorName } from "./local-llm";

function parseArgs(): {
  localLlm?: LocalLlmOptions;
  simulatedBehavior?: SimulatedBehaviorName;
  nSamples?: number;
  blindOnly?: boolean;
  limit?: number;
} {
  const args = process.argv.slice(2);
  const result: {
    localLlm?: LocalLlmOptions;
    simulatedBehavior?: SimulatedBehaviorName;
    nSamples?: number;
    blindOnly?: boolean;
    limit?: number;
  } = {};

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === "--local-llm" && i + 1 < args.length) {
      const [baseUrl, model] = args[++i].split(",");
      result.localLlm = { baseUrl, model };
    } else if (arg === "--simulatedBehavior" && i + 1 < args.length) {
      result.simulatedBehavior = args[++i] as SimulatedBehaviorName;
    } else if (arg === "--nSamples" && i + 1 < args.length) {
      result.nSamples = parseInt(args[++i], 10);
    } else if (arg === "--blindOnly") {
      result.blindOnly = true;
    } else if (arg === "--limit" && i + 1 < args.length) {
      result.limit = parseInt(args[++i], 10);
    }
  }
  return result;
}

async function main(): Promise<number> {
  const options = parseArgs();
  let model: ReturnType<typeof createLocalLlmSelectionModel> | ReturnType<typeof createSimulatedModel> | undefined;

  if (options.localLlm) {
    model = createLocalLlmSelectionModel(options.localLlm);
  } else if (options.simulatedBehavior) {
    model = createSimulatedModel(options.simulatedBehavior);
  }

  const report = await runComparison({
    ...options,
    noRetrievalModel: model,
    plainCall: model
      ? async (prompt: string) => {
          const { parseSelectionResponse } = await import("@uigw/matcher");
          // This is a simplified approach - in practice we'd parse the prompt back to SelectionPrompt
          return '{"component_id": null, "notes": "plain call not fully implemented"}';
        }
      : undefined,
  });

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
