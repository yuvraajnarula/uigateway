import { createInterface } from "node:readline";
import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";
import type { Gateway } from "@uigw/gateway";
import { HandoffSchema, hashDesignMd, validateSemantics } from "@uigw/protocol";
import { detectProject } from "@uigw/profile";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface McpServerOptions {
  gateway: Gateway;
  projectDir?: string;
}

const TOOLS = [
  {
    name: "submit_handoff",
    description:
      "Submit a complete UI Gateway handoff and receive verified component mappings. The gateway fails closed: a REJECTED or NEEDS_INPUT response names what is missing.",
    inputSchema: {
      type: "object",
      properties: {
        handoff: {
          type: "object",
          description: "The handoff envelope: schema_version, handoff_id, correlation_id, design_md, design_md_hash, kb_version, intents, wireframe and acceptance_criteria.",
        },
      },
      required: ["handoff"],
    },
  },
  {
    name: "validate_handoff",
    description: "Validate a handoff without running the matcher: schema, design_md hash, semantic checks and Design MD compilation.",
    inputSchema: {
      type: "object",
      properties: { handoff: { type: "object" } },
      required: ["handoff"],
    },
  },
  {
    name: "detect_project",
    description: "Detect the UI profile of a project directory: framework, styling, libraries, local components and skill files.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "Project directory inside the workspace." } },
      required: ["path"],
    },
  },
  {
    name: "describe_kb",
    description: "Describe the knowledge base: libraries, licenses, provenance tiers, availability and component entries.",
    inputSchema: {
      type: "object",
      properties: {
        library: { type: "string", description: "Optional library id to list component entries for." },
      },
    },
  },
];

/**
 * Minimal MCP server over stdio (newline-delimited JSON-RPC). No SDK
 * dependency, so a fresh Claude client can talk to it directly.
 */
export function startMcpServer(options: McpServerOptions): void {
  const rl = createInterface({ input: process.stdin });
  const send = (message: unknown): void => {
    process.stdout.write(`${JSON.stringify(message)}\n`);
  };

  const reply = (id: JsonRpcRequest["id"], result: unknown): void => {
    send({ jsonrpc: "2.0", id, result });
  };
  const replyError = (id: JsonRpcRequest["id"], code: number, message: string): void => {
    send({ jsonrpc: "2.0", id, error: { code, message } });
  };

  const kbFor = (library?: string) => {
    const profile = options.projectDir ? detectProject(options.projectDir) : undefined;
    return buildKnowledgeBase({
      adapters: createDefaultAdapters(),
      ...(profile ? { profile } : {}),
    });
  };

  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let request: JsonRpcRequest;
    try {
      request = JSON.parse(trimmed) as JsonRpcRequest;
    } catch {
      replyError(null, -32700, "parse error");
      return;
    }
    const id = request.id ?? null;
    const isNotification = request.id === undefined && request.method?.startsWith("notifications/");
    if (isNotification) return;

    switch (request.method) {
      case "initialize":
        reply(id, {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "ui-gateway", version: "0.1.0" },
        });
        return;

      case "ping":
        reply(id, {});
        return;

      case "tools/list":
        reply(id, { tools: TOOLS });
        return;

      case "tools/call": {
        const params = request.params ?? {};
        const name = typeof params.name === "string" ? params.name : "";
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        try {
          const payload = await callTool(name, args, options, kbFor);
          reply(id, {
            content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
            isError: payload && typeof payload === "object" && "ok" in payload && payload.ok === false,
          });
        } catch (error) {
          reply(id, {
            content: [{ type: "text", text: (error as Error).message }],
            isError: true,
          });
        }
        return;
      }

      default:
        replyError(id, -32601, `method not found: ${request.method ?? ""}`);
    }
  });

  rl.on("close", () => {
    process.stderr.write("ui-gateway mcp: stdin closed\n");
  });

  process.stderr.write("ui-gateway mcp: ready on stdio\n");
}

async function callTool(
  name: string,
  args: Record<string, unknown>,
  options: McpServerOptions,
  kbFor: (library?: string) => ReturnType<typeof buildKnowledgeBase>,
): Promise<unknown> {
  switch (name) {
    case "submit_handoff":
      return options.gateway.submit(args.handoff);

    case "validate_handoff": {
      const parsed = HandoffSchema.safeParse(args.handoff);
      if (!parsed.success) {
        return {
          ok: false,
          errors: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`),
        };
      }
      const handoff = parsed.data;
      const issues = validateSemantics(handoff);
      return {
        ok: issues.filter((issue) => issue.severity === "error").length === 0 && hashDesignMd(handoff.design_md) === handoff.design_md_hash,
        design_md_hash_matches: hashDesignMd(handoff.design_md) === handoff.design_md_hash,
        issues,
      };
    }

    case "detect_project": {
      const path = typeof args.path === "string" ? args.path : options.projectDir;
      if (!path) throw new Error("detect_project requires a path");
      return detectProject(path);
    }

    case "describe_kb": {
      const kb = kbFor(typeof args.library === "string" ? args.library : undefined);
      const library = typeof args.library === "string" ? args.library : undefined;
      return {
        version: kb.version,
        libraries: kb.libraries,
        entries: library ? kb.libraryEntries(library) : kb.query({ limit: 200 }),
        self_test: kb.selfTest(),
      };
    }

    default:
      throw new Error(`unknown tool: ${name}`);
  }
}

