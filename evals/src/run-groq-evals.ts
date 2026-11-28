import { mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { runComparison } from "./baseline";
import { fixturesDir } from "./golden";
import { createOpenAiCompatibleSelectionModel, createOpenAiCompatibleCall, type OpenAiCompatibleOptions } from "./local-llm";

// Load .env file manually
function loadEnv(): void {
  const envPath = join(process.cwd(), ".env");
  try {
    const content = readFileSync(envPath, "utf8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIndex = trimmed.indexOf("=");
      if (eqIndex > 0) {
        const key = trimmed.slice(0, eqIndex).trim();
        let value = trimmed.slice(eqIndex + 1).trim();
        // Remove surrounding quotes
        if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
          value = value.slice(1, -1);
        }
        process.env[key] = value;
      }
    }
  } catch {
    // .env not found, rely on existing env vars
  }
}

loadEnv();

async function main(): Promise<number> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) {
    process.stderr.write("Error: GROQ_API_KEY environment variable is required\n");
    return 1;
  }

  const model = process.env.UIGW_GROQ_MODEL ?? "openai/gpt-oss-20b";
  const baseUrl = process.env.UIGW_GROQ_BASE_URL ?? "https://api.groq.com/openai";

  const options: OpenAiCompatibleOptions = {
    apiKey,
    baseUrl,
    model,
    temperature: 0.1,
    maxTokens: 200,
  };

  const selector = createOpenAiCompatibleSelectionModel(options);
  const unrankedSelector = createOpenAiCompatibleSelectionModel({ ...options, maxTokens: 50 });
  const plainCall = createOpenAiCompatibleCall(options);
  const limit = parseLimit(process.env.UIGW_EVAL_LIMIT);
  const stride = parseStride(process.env.UIGW_EVAL_STRIDE);

  const report = await runComparison({
    model: selector,
    noRetrievalModel: unrankedSelector,
    plainCall,
    modelInfo: { provider: "groq", id: model },
    ...(limit ? { limit } : {}),
    ...(stride ? { stride } : {}),
    nSamples: 5,
    blindOnly: true,
  });

  const out = join(fixturesDir(), "..", "out", "groq-baseline-report.json");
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