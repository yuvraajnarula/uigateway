import { createInterface } from "node:readline";
import packageJson from "../../../package.json" with { type: "json" };
import type { Gateway } from "@uigw/gateway";
import type { KnowledgeBase } from "@uigw/kb";
import { RESOURCES, readResource } from "./resources";
import { TOOLS, callTool, isToolErrorPayload } from "./tools";

export interface JsonRpcRequest {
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

export type McpRpcResponse =
  | { result: unknown }
  | { error: { code: number; message: string } };

/**
 * One JSON-RPC method table for every MCP transport. The stdio server and the
 * Streamable HTTP server both call this, so a tool or resource never exists in
 * one transport and not the other.
 */
export function createMcpDispatcher(
  options: McpServerOptions,
): (request: JsonRpcRequest) => Promise<McpRpcResponse> {
  return async (request) => {
    switch (request.method) {
      case "initialize":
        return {
          result: {
            protocolVersion: "2024-11-05",
            capabilities: { tools: {}, resources: {} },
            serverInfo: { name: "ui-gateway", version: packageJson.version },
            instructions:
              "UI Gateway. Read ui-gateway://reference/handoff before building a handoff. Preferred order: detect_project -> describe_kb -> validate_design_md -> build_handoff -> validate_handoff -> submit_handoff -> get_handoff. The gateway returns code; it never writes files.",
          },
        };

      case "ping":
        return { result: {} };

      case "tools/list":
        return { result: { tools: TOOLS } };

      case "resources/list":
        return { result: { resources: RESOURCES } };

      case "resources/read": {
        const uri = typeof request.params?.uri === "string" ? request.params.uri : "";
        const text = readResource(uri);
        if (text === undefined) {
          return { error: { code: -32602, message: `unknown resource: ${uri}` } };
        }
        const resource = RESOURCES.find((entry) => entry.uri === uri);
        return {
          result: {
            contents: [
              {
                uri,
                mimeType: resource?.mimeType ?? "text/plain",
                text,
              },
            ],
          },
        };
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
          return {
            result: {
              content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
              isError: isToolErrorPayload(payload),
            },
          };
        } catch (error) {
          return {
            result: {
              content: [{ type: "text", text: (error as Error).message }],
              isError: true,
            },
          };
        }
      }

      default:
        return { error: { code: -32601, message: `method not found: ${request.method ?? ""}` } };
    }
  };
}

/**
 * Minimal MCP server over stdio (newline-delimited JSON-RPC). No SDK
 * dependency, so a fresh client can talk to it directly.
 */
export function startMcpServer(options: McpServerOptions): void {
  const rl = createInterface({ input: process.stdin });
  const dispatch = createMcpDispatcher(options);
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

    const response = await dispatch(request);
    if ("error" in response) {
      replyError(id, response.error.code, response.error.message);
      return;
    }
    reply(id, response.result);
  });

  rl.on("close", () => {
    process.stderr.write("ui-gateway mcp: stdin closed\n");
  });

  process.stderr.write("ui-gateway mcp: ready on stdio\n");
}
