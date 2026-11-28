import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createAnthropicModelCall } from "@uigw/matcher";
import { createLocalLlmCall, createOpenAiCompatibleCall } from "./local-llm";
import { fixturesDir } from "./golden";
import { runPlainAgentArm } from "./plain-agent";

/**
 * Plain-agent arm: the same model with no gateway. Requires ANTHROPIC_API_KEY.
 * Writes evals/out/plain-agent-report.json and prints the report.
 */
async function main(): Promise<number> {
  const groqKey = process.env.GROQ_API_KEY;
  const openaiKey = process.env.OPENAI_API_KEY;
  const anthropicKey = process.env.ANTHROPIC_API_KEY;
  const deepseekKey = process.env.DEEPSEEK_API_KEY;
  const localModel = process.env.UIGW_LOCAL_MODEL;
  let call;
  let modelId: string;
  let provider: string;
  if (localModel) {
    modelId = localModel;
    call = createLocalLlmCall({
      baseUrl: process.env.UIGW_OLLAMA_URL ?? "http://localhost:11434",
      model: modelId,
      maxTokens: 1200,
    });
    provider = "ollama";
  } else if (deepseekKey) {
    modelId = process.env.UIGW_DEEPSEEK_MODEL ?? "deepseek-chat";
    call = createOpenAiCompatibleCall({
      apiKey: deepseekKey,
      model: modelId,
      baseUrl: "https://api.deepseek.com",
      maxTokens: 1200,
    });
    provider = "deepseek";
  } else if (anthropicKey) {
    modelId = process.env.UIGW_CLAUDE_MODEL ?? "claude-sonnet-5-5";
    call = createAnthropicModelCall({ model: modelId });
    provider = "anthropic";
  } else if (groqKey || openaiKey) {
    modelId = process.env.UIGW_OPENAI_MODEL ?? (groqKey ? "qwen/qwen3.8-27b" : "gpt-4.1-mini");
    call = createOpenAiCompatibleCall({
      apiKey: (groqKey ?? openaiKey)!,
      model: modelId,
      ...(openaiKey && !groqKey ? { baseUrl: "https://api.openai.com" } : {}),
    });
    provider = groqKey ? "groq" : "openai";
  } else {
    process.stderr.write(
      "No model configured for the plain-agent arm. Set UIGW_LOCAL_MODEL (Ollama), DEEPSEEK_API_KEY, ANTHROPIC_API_KEY, GROQ_API_KEY or OPENAI_API_KEY. This arm intentionally calls a real model; there is no offline stand-in for code generation.\n",
    );
    return 2;
  }
  const limit = process.env.UIGW_EVAL_LIMIT ? Number(process.env.UIGW_EVAL_LIMIT) : undefined;
  const stride = process.env.UIGW_EVAL_STRIDE ? Number(process.env.UIGW_EVAL_STRIDE) : undefined;
  const report = await runPlainAgentArm(call, {
    modelInfo: { provider, id: modelId },
    ...(limit && Number.isInteger(limit) ? { limit } : {}),
    ...(stride && Number.isInteger(stride) ? { stride } : {}),
  });
  const out = join(fixturesDir(), "..", "out", `plain-agent-report-${provider}.json`);
  try {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  } catch {
    // stdout remains the primary contract.
  }
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 2;
  });
