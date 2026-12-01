import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { projectDir } from "../../../test/helpers";
import { startMcpHttpServer } from "./mcp-http";
import { createRuntime } from "./runtime";

const fixture = projectDir("greenfield-react");

describe("MCP Streamable HTTP transport", () => {
  let server: ReturnType<typeof startMcpHttpServer>;
  let baseUrl: string;

  const post = async (body: unknown): Promise<Response> =>
    fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
      body: JSON.stringify(body),
    });

  beforeAll(async () => {
    const runtime = createRuntime({ projectDir: fixture, compile: false });
    server = startMcpHttpServer({
      gateway: runtime.gateway,
      kb: runtime.kb,
      kbVersion: runtime.kb.version,
      projectDir: fixture,
      port: 0,
      host: "127.0.0.1",
    });
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("answers initialize with the same server identity as stdio", async () => {
    const response = await post({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "test", version: "0" } },
    });
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      result: { serverInfo: { name: string; version: string }; capabilities: { tools?: unknown } };
    };
    expect(body.result.serverInfo.name).toBe("ui-gateway");
    expect(body.result.serverInfo.version).toMatch(/^\d+\.\d+\.\d+/);
    expect(body.result.capabilities.tools).toBeTruthy();
  });

  it("lists tools and calls detect_project against --project", async () => {
    const list = await post({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    const tools = (await list.json()) as { result: { tools: Array<{ name: string }> } };
    expect(tools.result.tools).toHaveLength(14);

    const call = await post({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "detect_project", arguments: {} },
    });
    const result = (await call.json()) as {
      result: { isError: boolean; content: Array<{ text: string }> };
    };
    expect(result.result.isError).toBe(false);
    const payload = JSON.parse(result.result.content[0]!.text) as {
      ok: boolean;
      profile: { framework: { value: string } };
    };
    expect(payload.ok).toBe(true);
    expect(payload.profile.framework.value).toBe("vite-react");
  });

  it("accepts a batch, skips notifications and refuses GET", async () => {
    const batch = await post([
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: "a", method: "ping" },
    ]);
    const replies = (await batch.json()) as Array<{ id: string }>;
    expect(replies).toHaveLength(1);
    expect(replies[0]!.id).toBe("a");

    const notificationsOnly = await post({ jsonrpc: "2.0", method: "notifications/initialized" });
    expect(notificationsOnly.status).toBe(202);

    const get = await fetch(`${baseUrl}/mcp`, { headers: { Accept: "text/event-stream" } });
    expect(get.status).toBe(405);
    expect(get.headers.get("allow")).toContain("POST");

    const unknown = await post({ jsonrpc: "2.0", id: 4, method: "prompts/list" });
    const error = (await unknown.json()) as { error: { code: number } };
    expect(error.error.code).toBe(-32601);
  });
});

describe("MCP HTTP bearer guard", () => {
  const token = "test-token-9f2c";
  let server: ReturnType<typeof startMcpHttpServer>;
  let baseUrl: string;

  const initialize = (authorization?: string): Promise<Response> =>
    fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(authorization ? { Authorization: authorization } : {}),
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });

  beforeAll(async () => {
    const runtime = createRuntime({ projectDir: fixture, compile: false });
    server = startMcpHttpServer({
      gateway: runtime.gateway,
      kb: runtime.kb,
      kbVersion: runtime.kb.version,
      projectDir: fixture,
      port: 0,
      host: "127.0.0.1",
      token,
    });
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("rejects a missing or wrong token and accepts the right one", async () => {
    const missing = await initialize();
    expect(missing.status).toBe(401);
    expect(missing.headers.get("www-authenticate")).toContain("Bearer");

    const wrong = await initialize("Bearer not-the-token");
    expect(wrong.status).toBe(401);

    const right = await initialize(`Bearer ${token}`);
    expect(right.status).toBe(200);
    const body = (await right.json()) as { result: { serverInfo: { name: string } } };
    expect(body.result.serverInfo.name).toBe("ui-gateway");
  });

  it("leaves /health reachable for probes", async () => {
    const health = await fetch(`${baseUrl}/health`);
    expect(health.status).toBe(200);
    expect((await health.json()) as { status: string }).toMatchObject({ status: "ok" });
  });
});
