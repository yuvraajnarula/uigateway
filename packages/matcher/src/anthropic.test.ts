import { describe, expect, it } from "vitest";
import { createAnthropicModelCall, DEFAULT_CLAUDE_MODEL } from "./anthropic";

function textResponse(text: string, status = 200): Response {
  return new Response(JSON.stringify({ content: [{ type: "text", text }] }), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("Anthropic model call", () => {
  it("requires an API key instead of silently falling back", () => {
    expect(() => createAnthropicModelCall({ apiKey: " " })).toThrow(/ANTHROPIC_API_KEY is required/);
  });

  it("sends a Messages request and returns the text blocks", async () => {
    let capturedUrl = "";
    let capturedInit: RequestInit | undefined;
    const fetchImpl: typeof fetch = async (input, init) => {
      capturedUrl = String(input);
      capturedInit = init;
      return textResponse('{"component_id":"shadcn/button"}');
    };
    const call = createAnthropicModelCall({
      apiKey: "test-key",
      model: "claude-test-model",
      maxTokens: 321,
      fetchImpl,
    });

    const text = await call("choose a component");
    expect(text).toContain("shadcn/button");
    expect(capturedUrl).toBe("https://api.anthropic.com/v1/messages");
    const headers = capturedInit?.headers as Record<string, string>;
    expect(headers["x-api-key"]).toBe("test-key");
    expect(headers["anthropic-version"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    const body = JSON.parse(String(capturedInit?.body)) as {
      model: string;
      max_tokens: number;
      messages: Array<{ role: string; content: string }>;
    };
    expect(body.model).toBe("claude-test-model");
    expect(body.max_tokens).toBe(321);
    expect(body.messages).toEqual([{ role: "user", content: "choose a component" }]);
  });

  it("uses the pinned default model when none is provided", async () => {
    let model = "";
    const fetchImpl: typeof fetch = async (_input, init) => {
      model = (JSON.parse(String(init?.body)) as { model: string }).model;
      return textResponse("ok");
    };
    const call = createAnthropicModelCall({ apiKey: "test-key", fetchImpl });
    await call("hello");
    expect(model).toBe(DEFAULT_CLAUDE_MODEL);
  });

  it("retries 429 responses", async () => {
    let attempts = 0;
    const fetchImpl: typeof fetch = async () => {
      attempts += 1;
      return attempts === 1
        ? new Response("rate limited", { status: 429, headers: { "retry-after": "0" } })
        : textResponse("recovered");
    };
    const call = createAnthropicModelCall({ apiKey: "test-key", fetchImpl });
    await expect(call("hello")).resolves.toBe("recovered");
    expect(attempts).toBe(2);
  });

  it("surfaces API errors without leaking the key", async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(JSON.stringify({ error: { message: "bad request" } }), { status: 400 });
    const call = createAnthropicModelCall({ apiKey: "super-secret-key", fetchImpl });
    const failure = call("hello");
    await expect(failure).rejects.toThrow(/Claude API 400/);
    await expect(failure).rejects.not.toThrow(/super-secret-key/);
  });

  it("rejects an empty text response", async () => {
    const fetchImpl: typeof fetch = async () => textResponse("   ");
    const call = createAnthropicModelCall({ apiKey: "test-key", fetchImpl });
    await expect(call("hello")).rejects.toThrow(/no text content/);
  });
});
