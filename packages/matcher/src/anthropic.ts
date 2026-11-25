import { createLlmSelectionModel, type LlmSelectorOptions, type ModelCall, type SelectionModel } from "./select";

export const DEFAULT_CLAUDE_MODEL = "claude-sonnet-5-5";
export const DEFAULT_ANTHROPIC_VERSION = "2026-10-21";
const DEFAULT_BASE_URL = "https://api.anthropic.com";

export interface AnthropicOptions {
  /** Defaults to ANTHROPIC_API_KEY. Required. */
  apiKey?: string;
  /** Defaults to UIGW_CLAUDE_MODEL, then DEFAULT_CLAUDE_MODEL. */
  model?: string;
  maxTokens?: number;
  /** Defaults to the current Messages API version. */
  apiVersion?: string;
  baseUrl?: string;
  timeoutMs?: number;
  /** Network retries for 429/5xx responses. */
  maxRetries?: number;
  /** Injectable for tests. */
  fetchImpl?: typeof fetch;
}

interface AnthropicTextBlock {
  type?: string;
  text?: string;
}

interface AnthropicResponse {
  content?: AnthropicTextBlock[];
  error?: { message?: string };
}

/**
 * Real Claude call through the Messages API. The prompt is a single user
 * message; selection instructions and the allowed ids are already in it.
 */
/** Convenience composition: real Claude call + closed-ID selection. */
export function createClaudeSelectionModel(
  options: AnthropicOptions & LlmSelectorOptions = {},
): SelectionModel {
  const { maxCandidates, retries, ...clientOptions } = options;
  return createLlmSelectionModel(createAnthropicModelCall(clientOptions), {
    ...(maxCandidates !== undefined ? { maxCandidates } : {}),
    ...(retries !== undefined ? { retries } : {}),
  });
}

export function createAnthropicModelCall(options: AnthropicOptions = {}): ModelCall {
  const apiKey = (options.apiKey ?? process.env.ANTHROPIC_API_KEY ?? "").trim();
  if (!apiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY is required for the Claude baseline. Set it and run `npm run eval:claude`, or keep `npm run eval` for the offline stand-in arms.",
    );
  }
  const model = options.model ?? process.env.UIGW_CLAUDE_MODEL ?? DEFAULT_CLAUDE_MODEL;
  const maxTokens = options.maxTokens ?? 2048;
  const apiVersion = options.apiVersion ?? DEFAULT_ANTHROPIC_VERSION;
  const url = `${(options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "")}/v1/messages`;
  const timeoutMs = options.timeoutMs ?? 60_000;
  const maxRetries = options.maxRetries ?? 2;
  const fetchImpl = options.fetchImpl ?? fetch;

  return async (prompt: string): Promise<string> => {
    let lastError: Error | undefined;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      let response: Response;
      try {
        response = await fetchImpl(url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "x-api-key": apiKey,
            "anthropic-version": apiVersion,
          },
          body: JSON.stringify({
            model,
            max_tokens: maxTokens,
            messages: [{ role: "user", content: prompt }],
          }),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        lastError = new Error(`Claude request failed: ${(error as Error).message}`);
        if (attempt < maxRetries) {
          await sleep(backoff(attempt));
          continue;
        }
        throw lastError;
      }

      if (response.status === 429 || response.status >= 500) {
        lastError = new Error(`Claude API ${response.status}: ${await safeText(response)}`);
        if (attempt < maxRetries) {
          await sleep(retryDelay(response, attempt));
          continue;
        }
        throw lastError;
      }
      if (!response.ok) {
        throw new Error(`Claude API ${response.status}: ${await safeText(response)}`);
      }

      let payload: AnthropicResponse;
      try {
        payload = (await response.json()) as AnthropicResponse;
      } catch {
        throw new Error("Claude returned a response that was not JSON");
      }
      const text = (payload.content ?? [])
        .filter((block) => block.type === "text" && typeof block.text === "string")
        .map((block) => block.text!.trim())
        .filter(Boolean)
        .join("\n")
        .trim();
      if (!text) {
        const detail = payload.error?.message ? `: ${payload.error.message}` : "";
        throw new Error(`Claude returned no text content${detail}`);
      }
      return text;
    }
    throw lastError ?? new Error("Claude request failed");
  };
}

function retryDelay(response: Response, attempt: number): number {
  const header = response.headers.get("retry-after");
  if (header) {
    const seconds = Number(header);
    if (Number.isFinite(seconds) && seconds >= 0) return Math.min(seconds * 1000, 30_000);
  }
  return backoff(attempt);
}

function backoff(attempt: number): number {
  return Math.min(500 * 2 ** attempt, 8_000);
}

async function safeText(response: Response): Promise<string> {
  try {
    return (await response.text()).slice(0, 500);
  } catch {
    return "(no response body)";
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
