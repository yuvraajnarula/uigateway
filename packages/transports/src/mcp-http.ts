import { timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { createMcpDispatcher, type JsonRpcRequest, type McpServerOptions } from "./mcp";

export interface McpHttpOptions extends McpServerOptions {
  port?: number;
  host?: string;
  /**
   * Bearer token required on `/mcp`. Without it the endpoint is open, which is
   * only safe on loopback: a hosted instance exposes the mounted project's
   * detection results to anyone who can reach it.
   */
  token?: string;
  /** Maximum accepted request body size in bytes; defaults to 5 MiB. */
  maxBodyBytes?: number;
}

const DEFAULT_MAX_BODY_BYTES = 5 * 1024 * 1024;

class BodyTooLargeError extends Error {
  constructor(public readonly limit: number) {
    super(`request body exceeds ${limit} bytes`);
    this.name = "BodyTooLargeError";
  }
}

type Reply = ServerResponse;

/** Constant-time bearer check; length differences are not secret. */
function isAuthorized(req: IncomingMessage, token: string): boolean {
  const header = req.headers.authorization;
  if (!header?.startsWith("Bearer ")) return false;
  const presented = Buffer.from(header.slice("Bearer ".length));
  const expected = Buffer.from(token);
  if (presented.length !== expected.length) return false;
  return timingSafeEqual(presented, expected);
}

function json(res: Reply, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

function rpcError(res: Reply, status: number, id: JsonRpcRequest["id"], code: number, message: string): void {
  json(res, status, { jsonrpc: "2.0", id: id ?? null, error: { code, message } });
}

/**
 * Serve the same MCP methods as `ui-gateway mcp` over Streamable HTTP
 * (MCP 2025-03-26 transport), stateless: every POST is an independent
 * JSON-RPC batch and the response is `application/json`.
 *
 * Stateless is deliberate. The gateway holds no per-client state; tool calls
 * are pure over `--project` plus the request. That is what lets a host such as
 * a container platform place the server behind a load balancer, and it is what
 * Arcade's "remote MCP server" registration expects.
 *
 * GET returning 405 means "no server-initiated SSE stream", which the
 * specification allows; clients only need POST.
 */
export function startMcpHttpServer(options: McpHttpOptions): ReturnType<typeof createServer> {
  const dispatch = createMcpDispatcher(options);
  const { port = 3456, host = "localhost" } = options;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const method = req.method?.toUpperCase() ?? "GET";

    if (url.pathname === "/health") {
      // Deliberately unauthenticated: it carries no project data and a
      // container healthcheck or load balancer probe needs it.
      json(res, 200, { status: "ok", transport: "mcp-http", version: "stateless" });
      return;
    }
    if (url.pathname !== "/mcp") {
      json(res, 404, { error: "Not found" });
      return;
    }
    if (options.token && !isAuthorized(req, options.token)) {
      res.setHeader("WWW-Authenticate", 'Bearer realm="ui-gateway"');
      json(res, 401, { error: "unauthorized: send Authorization: Bearer <token>" });
      return;
    }

    if (method === "GET" || method === "HEAD") {
      res.setHeader("Allow", "POST, DELETE");
      rpcError(res, 405, null, -32000, "this server does not offer an SSE stream; POST JSON-RPC to /mcp");
      return;
    }
    if (method === "DELETE") {
      // Stateless: nothing to terminate, but clients send DELETE on shutdown.
      json(res, 200, {});
      return;
    }
    if (method !== "POST") {
      res.setHeader("Allow", "POST, DELETE");
      rpcError(res, 405, null, -32000, `method not allowed: ${method}`);
      return;
    }

    let body: unknown;
    try {
      body = await readJsonBody(req, maxBodyBytes);
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        rpcError(res, 413, null, -32600, error.message);
        return;
      }
      rpcError(res, 400, null, -32700, "parse error");
      return;
    }

    const batch = Array.isArray(body);
    const messages: unknown[] = Array.isArray(body) ? body : [body];
    if (messages.length === 0) {
      rpcError(res, 400, null, -32600, "empty batch");
      return;
    }

    const responses: unknown[] = [];
    for (const message of messages) {
      const request = message as JsonRpcRequest;
      if (!request || typeof request !== "object" || typeof request.method !== "string") {
        responses.push({
          jsonrpc: "2.0",
          id: (request as JsonRpcRequest | null)?.id ?? null,
          error: { code: -32600, message: "invalid request" },
        });
        continue;
      }
      // A notification has no id and no response, including in a batch.
      if (request.id === undefined && request.method.startsWith("notifications/")) continue;

      const outcome = await dispatch(request);
      responses.push(
        "error" in outcome
          ? { jsonrpc: "2.0", id: request.id ?? null, error: outcome.error }
          : { jsonrpc: "2.0", id: request.id ?? null, result: outcome.result },
      );
    }

    if (responses.length === 0) {
      res.statusCode = 202;
      res.setHeader("Content-Type", "application/json");
      res.end();
      return;
    }
    json(res, 200, batch ? responses : responses[0]);
  });

  server.listen(port, host, () => {
    const address = server.address();
    const actualPort = typeof address === "object" && address ? address.port : port;
    console.error(`ui-gateway mcp: listening on http://${host}:${actualPort}/mcp`);
  });

  return server;
}

function readJsonBody(req: IncomingMessage, maxBodyBytes: number): Promise<unknown> {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    req.setEncoding("utf8");
    req.on("data", (chunk: string) => {
      size += Buffer.byteLength(chunk);
      if (size > maxBodyBytes) {
        req.pause();
        reject(new BodyTooLargeError(maxBodyBytes));
        return;
      }
      body += chunk;
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : undefined);
      } catch {
        reject(new SyntaxError("parse error"));
      }
    });
    req.on("error", reject);
  });
}
