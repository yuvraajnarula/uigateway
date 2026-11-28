import { createInterface } from "node:readline";
import type { Gateway } from "@uigw/gateway";
import type { KnowledgeBase } from "@uigw/kb";
import { RESOURCES, readResource } from "./resources";
import { TOOLS, callTool, isToolErrorPayload } from "./tools";

interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface McpServerOptions {
  gateway: Gateway;
  projectDir?: string;
  kb?: KnowledgeBase;
  kbVersion?: string;
  /** Bound for verify_page's compile sandbox; defaults to the verifier's own. */
  compileTimeoutMs?: number;
}

/**
 * Minimal MCP server over stdio (newline-delimited JSON-RPC). No SDK
 * dependency, so a fresh client can talk to it directly.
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
    if (!request || typeof request !== "object") {
      replyError(null, -32600, "invalid request");
      return;
    }
    const id = request.id ?? null;
    const isNotification = request.id === undefined && request.method?.startsWith("notifications/");
    if (isNotification) return;

    switch (request.method) {
      case "initialize":
        reply(id, {
          protocolVersion: "2024-11-05",
          capabilities: { tools: {}, resources: {} },
          serverInfo: { name: "ui-gateway", version: "0.1.1" },
          instructions:
            "UI Gateway. Read ui-gateway://reference/handoff before building a handoff. Preferred order: detect_project -> describe_kb -> validate_design_md -> build_handoff -> validate_handoff -> submit_handoff -> get_handoff. The gateway returns code; it never writes files.",
        });
        return;

      case "ping":
        reply(id, {});
        return;

      case "tools/list":
        reply(id, { tools: TOOLS });
        return;

      case "resources/list":
        reply(id, { resources: RESOURCES });
        return;

      case "resources/read": {
        const uri = typeof request.params?.uri === "string" ? request.params.uri : "";
        const text = readResource(uri);
        if (text === undefined) {
          replyError(id, -32602, `unknown resource: ${uri}`);
          return;
        }
        const resource = RESOURCES.find((entry) => entry.uri === uri);
        reply(id, {
          contents: [
            {
              uri,
              mimeType: resource?.mimeType ?? "text/plain",
              text,
            },
          ],
        });
        return;
      }

      case "tools/call": {
        const params = request.params ?? {};
        const name = typeof params.name === "string" ? params.name : "";
        const args = (params.arguments ?? {}) as Record<string, unknown>;
        try {
          const payload = await callTool(name, args, {
            gateway: options.gateway,
            ...(options.projectDir ? { projectDir: options.projectDir } : {}),
            ...(options.kb ? { kb: options.kb } : {}),
            ...(options.kbVersion ? { kbVersion: options.kbVersion } : {}),
            ...(options.compileTimeoutMs !== undefined
              ? { compileTimeoutMs: options.compileTimeoutMs }
              : {}),
          });
          reply(id, {
            content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
            isError: isToolErrorPayload(payload),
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
