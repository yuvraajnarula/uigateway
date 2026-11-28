import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runComparison } from "./baseline";
import { fixturesDir } from "./golden";
import { createLocalLlmCall, createLocalLlmSelectionModel } from "./local-llm";
import { runPlainAgentArm } from "./plain-agent";

/**
 * Local-model benchmark: gateway vs retrieval-free selection vs plain
 * generation, plus the plain-agent no-gateway arm. This runs against Ollama so
 * it needs no API key, but the numbers are explicitly local-model numbers, not
 * Claude/DeepSeek numbers.
 *
 * Usage:
 *   UIGW_LOCAL_MODEL=qwen2.5:latest UIGW_EVAL_STRIDE=16 npm run eval:local
 */
async function main(): Promise<number> {
  const model = process.env.UIGW_LOCAL_MODEL ?? "qwen2.5:latest";
  const baseUrl = process.env.UIGW_OLLAMA_URL ?? "http://localhost:11434";
  const limit = parsePositiveInt(process.env.UIGW_EVAL_LIMIT);
  const stride = parseStride(process.env.UIGW_EVAL_STRIDE) ?? 16;
  const samples = parsePositiveInt(process.env.UIGW_LOCAL_SAMPLES) ?? 2;
  const local = { baseUrl, model, temperature: 0.1, maxTokens: 220 };

  process.stderr.write(`local benchmark: ${model} at ${baseUrl}, stride ${stride}, ${samples} sample(s)\n`);
  const gateway = await runComparison({
    compile: true,
    model: createLocalLlmSelectionModel(local),
    noRetrievalModel: createLocalLlmSelectionModel({ ...local, maxTokens: 120 }),
    plainCall: createLocalLlmCall({ ...local, maxTokens: 120 }),
    localLlm: local,
    modelInfo: { provider: "ollama", id: model },
    stride,
    ...(limit ? { limit } : {}),
    nSamples: samples,
    blindOnly: true,
  });

  process.stderr.write("local benchmark: running plain-agent no-gateway arm\n");
  const plainAgent = await runPlainAgentArm(
    createLocalLlmCall({ baseUrl, model, temperature: 0.1, maxTokens: 1200 }),
    {
      modelInfo: { provider: "ollama", id: model },
      stride,
      ...(limit ? { limit } : {}),
    },
  );

  const report = {
    generated_at: new Date().toISOString(),
    model_info: { provider: "ollama", id: model, base_url: baseUrl },
    sample: {
      stride,
      gateway_items: gateway.arms[0]?.metrics.n ?? 0,
      plain_agent_items: plainAgent.n,
      note:
        "Stratified subset, not the full 172-item set. These are local Ollama numbers; they are not DeepSeek or Claude numbers.",
    },
    gateway: {
      thresholds_passed: gateway.thresholds_passed,
      arms: gateway.arms.map((arm) => ({ name: arm.name, metrics: arm.metrics })),
      task_outcomes: gateway.task_outcomes,
      calibration: gateway.calibration,
      n_sample_agreement: gateway.n_sample_agreement,
    },
    plain_agent: plainAgent,
  };

  const out = join(fixturesDir(), "..", "out", "local-benchmark-report.json");
  try {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  } catch {
    // stdout remains the primary contract.
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return 0;
}

function parsePositiveInt(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error("expected a positive integer");
  }
  return value;
}

function parseStride(raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 2) {
    throw new Error("UIGW_EVAL_STRIDE must be an integer >= 2");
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
