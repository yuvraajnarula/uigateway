import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { createInterface } from "node:readline";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultDesign, projectDir, SAMPLE_INTENTS } from "../../../test/helpers";

const repoRoot = resolve(".");
const packageVersion = (
  JSON.parse(readFileSync(resolve("package.json"), "utf8")) as { version: string }
).version;
const tsxCli = resolve("node_modules/tsx/dist/cli.mjs");
const gatewayCli = resolve("packages/transports/src/cli.ts");
const timeoutServerCli = resolve("test/mcp-timeout-server.ts");
const fixture = projectDir("greenfield-react");

// The first request pays for starting the real stdio server through tsx, which
// can take tens of seconds when the machine is running other test workers. Give
// startup its own budget instead of the per-request default.
const STARTUP_TIMEOUT_MS = 60_000;
const REQUEST_TIMEOUT_MS = 15_000;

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
  private readonly stderrTail: string[] = [];

  constructor(script: string = gatewayCli, args: string[] = ["mcp", "--project", fixture]) {
    this.child = spawn(process.execPath, [tsxCli, script, ...args], {
      cwd: repoRoot,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (chunk: string) => {
      for (const line of chunk.split("\n")) {
        const trimmed = line.trim();
        if (trimmed) this.stderrTail.push(trimmed);
      }
      if (this.stderrTail.length > 30) {
        this.stderrTail.splice(0, this.stderrTail.length - 30);
      }
    });
    this.child.on("exit", (code, signal) => {
      const stderr = this.stderrText();
      const error = new Error(
        `MCP server exited (code ${code ?? "null"}, signal ${signal ?? "none"})${stderr ? `; stderr: ${stderr}` : ""}`,
      );
      for (const [id, waiter] of this.pending) {
        this.pending.delete(id);
        waiter.reject(error);
      }
    });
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

  request(
    method: string,
    params?: Record<string, unknown>,
    timeoutMs = REQUEST_TIMEOUT_MS,
  ): Promise<JsonRpcResponse> {
    const id = this.nextId++;
    return new Promise((resolvePromise, reject) => {
      const timer = setTimeout(() => {
        if (!this.pending.delete(id)) return;
        const stderr = this.stderrText();
        reject(
          new Error(
            `timeout waiting for ${method} after ${timeoutMs}ms${stderr ? `; server stderr: ${stderr}` : ""}`,
          ),
        );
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

  private stderrText(): string {
    return this.stderrTail.join(" | ");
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

  it(
    "initializes with tools, resources and instructions",
    async () => {
      const response = await client.request(
        "initialize",
        {
          protocolVersion: "2024-11-05",
          capabilities: {},
          clientInfo: { name: "vitest", version: "1.0.0" },
        },
        STARTUP_TIMEOUT_MS,
      );
      expect(response.error).toBeUndefined();
      const result = response.result as {
        capabilities: { tools?: unknown; resources?: unknown };
        serverInfo: { name: string; version: string };
        instructions: string;
      };
      expect(result.capabilities.tools).toBeTruthy();
      expect(result.capabilities.resources).toBeTruthy();
      expect(result.serverInfo.name).toBe("ui-gateway");
      // The handshake must report the shipped version, not a stale literal.
      expect(result.serverInfo.version).toBe(packageVersion);
      expect(result.instructions).toContain("build_handoff");
    },
    STARTUP_TIMEOUT_MS,
  );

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

  it(
    "returns COMPILE_ERROR with the sandbox timeout over JSON-RPC",
    async () => {
      // This fixture is the real stdio server started with a 1 ms compile
      // budget, so the timeout detail travels the whole JSON-RPC path.
      const timeoutClient = new McpClient(timeoutServerCli, [fixture]);
      try {
        const response = await timeoutClient.request(
          "tools/call",
          {
            name: "verify_page",
            arguments: {
              code: `export default function Page() { return (<main><section id="orders">Orders</section></main>); }`,
              compile: true,
            },
          },
          STARTUP_TIMEOUT_MS,
        );
        const result = payload(response) as {
          ok: boolean;
          passed: boolean;
          issues: Array<{ code: string; message: string }>;
        };
        expect(result.ok).toBe(true);
        expect(result.passed).toBe(false);
        const compileIssue = result.issues.find((issue) => issue.code === "COMPILE_ERROR");
        expect(compileIssue).toBeDefined();
        expect(compileIssue?.message).toContain("tsc timed out in the compile sandbox");
        expect(compileIssue?.message).not.toContain("unknown");
      } finally {
        timeoutClient.close();
      }
    },
    STARTUP_TIMEOUT_MS,
  );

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
