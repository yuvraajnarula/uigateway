import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultDesign, projectDir, SAMPLE_INTENTS } from "../../../test/helpers";

const repoRoot = resolve(".");
const tsxCli = resolve("node_modules/tsx/dist/cli.mjs");
const gatewayCli = resolve("packages/transports/src/cli.ts");
const fixture = projectDir("greenfield-react");

interface JsonRpcResponse {
  jsonrpc: string;
  id: number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

class McpClient {
  private readonly child: ChildProcessWithoutNullStreams;
  private readonly pending = new Map<
    number,
    { resolve: (value: JsonRpcResponse) => void; reject: (error: Error) => void }
  >();
  private nextId = 1;

  constructor() {
    this.child = spawn(
      process.execPath,
      [tsxCli, gatewayCli, "mcp", "--project", fixture],
      { cwd: repoRoot, stdio: ["pipe", "pipe", "pipe"] },
    );
    this.child.stderr.resume();
    const rl = createInterface({ input: this.child.stdout });
    rl.on("line", (line) => {
      let message: JsonRpcResponse;
      try {
        message = JSON.parse(line) as JsonRpcResponse;
      } catch {
        return;
      }
      const waiter = this.pending.get(message.id);
      if (!waiter) return;
      this.pending.delete(message.id);
      waiter.resolve(message);
    });
  }

  request(method: string, params?: Record<string, unknown>, timeoutMs = 15000): Promise<JsonRpcResponse> {
    const id = this.nextId++;
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error(`timeout waiting for ${method}`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolvePromise(value);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });
  }

  close(): void {
    this.child.kill();
  }
}

function payload(response: JsonRpcResponse): Record<string, unknown> {
  const result = response.result as {
    content?: Array<{ text?: string }>;
    isError?: boolean;
  };
  const text = result?.content?.[0]?.text;
  if (!text) throw new Error(`no text payload: ${JSON.stringify(response)}`);
  return JSON.parse(text) as Record<string, unknown>;
}

describe("MCP transport", () => {
  let client: McpClient;

  beforeAll(() => {
    client = new McpClient();
  });

  afterAll(() => {
    client.close();
  });

  it("initializes with tools, resources and instructions", async () => {
    const response = await client.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "vitest", version: "1.0.0" },
    });
    expect(response.error).toBeUndefined();
    const result = response.result as {
      capabilities: { tools?: unknown; resources?: unknown };
      serverInfo: { name: string };
      instructions: string;
    };
    expect(result.capabilities.tools).toBeTruthy();
    expect(result.capabilities.resources).toBeTruthy();
    expect(result.serverInfo.name).toBe("ui-gateway");
    expect(result.instructions).toContain("build_handoff");
  });

  it("lists the agent tools and reads a reference resource", async () => {
    const tools = await client.request("tools/list");
    const names = (tools.result as { tools: Array<{ name: string }> }).tools.map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining(["build_handoff", "validate_design_md", "validate_handoff", "get_handoff"]),
    );

    const resources = await client.request("resources/list");
    const uris = (resources.result as { resources: Array<{ uri: string }> }).resources.map(
      (resource) => resource.uri,
    );
    expect(uris).toContain("ui-gateway://reference/handoff");

    const read = await client.request("resources/read", { uri: "ui-gateway://reference/handoff" });
    const contents = (read.result as { contents: Array<{ text: string }> }).contents;
    expect(contents[0]?.text).toContain("Handoff reference");
  });

  it("builds, validates, submits and reads a handoff over JSON-RPC", async () => {
    const builtResponse = await client.request("tools/call", {
      name: "build_handoff",
      arguments: {
        design_md: defaultDesign(),
        intents: SAMPLE_INTENTS,
        project: { dir: fixture },
        acceptance_criteria: [{ type: "all_intents_mapped" }],
      },
    });
    const built = payload(builtResponse);
    expect(built.ok).toBe(true);
    const validation = built.validation as { ok: boolean; errors?: string[] };
    expect(validation.ok, validation.errors?.join("; ")).toBe(true);
    const handoff = built.handoff as Record<string, unknown>;

    const submittedResponse = await client.request("tools/call", {
      name: "submit_handoff",
      arguments: { handoff },
    });
    const submitted = payload(submittedResponse);
    expect(submitted.ok).toBe(true);
    expect(submitted.state).toBe("RETURNED");
    expect(submitted.ownership_returned).toBe(true);

    const statusResponse = await client.request("tools/call", {
      name: "get_handoff",
      arguments: { handoff_id: handoff.handoff_id },
    });
    const status = payload(statusResponse);
    expect(status.ok).toBe(true);
    expect(status.state).toBe("RETURNED");
    expect(status.ownership_returned).toBe(true);
  });

  it("rejects an invalid Design MD in validate_handoff", async () => {
    const badDesign = defaultDesign().replace("## Tokens", "## NotASection");
    const builtResponse = await client.request("tools/call", {
      name: "build_handoff",
      arguments: {
        design_md: badDesign,
        intents: SAMPLE_INTENTS,
        project: { dir: fixture },
        acceptance_criteria: [{ type: "all_intents_mapped" }],
      },
    });
    const built = payload(builtResponse);
    const validation = built.validation as { ok: boolean; design_errors?: unknown[] };
    expect(validation.ok).toBe(false);
    expect((validation.design_errors ?? []).length).toBeGreaterThan(0);

    const validatedResponse = await client.request("tools/call", {
      name: "validate_handoff",
      arguments: { handoff: built.handoff },
    });
    const validated = payload(validatedResponse);
    expect(validated.ok).toBe(false);
    expect((validated.design_errors as unknown[]).length).toBeGreaterThan(0);
  }, 20000);
});
