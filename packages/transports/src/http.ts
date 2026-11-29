import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { isAbsolute, resolve } from "node:path";
import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";
import { validateDesignMd, validateHandoff, type Gateway } from "@uigw/gateway";
import type { KnowledgeBase } from "@uigw/kb";
import { detectProject, profileNeedsInput } from "@uigw/profile";
import { TOOLS, callTool, isToolErrorPayload } from "./tools";

export interface HttpServerOptions {
  gateway: Gateway;
  projectDir?: string;
  kb?: KnowledgeBase;
  kbVersion?: string;
  port?: number;
  host?: string;
  /** Bound for verify_page's compile sandbox; defaults to the verifier's own. */
  compileTimeoutMs?: number;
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

interface HttpRequest extends IncomingMessage {
  body?: unknown;
}

interface HttpResponse extends ServerResponse {
  json(data: unknown, status?: number): void;
}

/**
 * Start an HTTP server exposing the same tools as the MCP server.
 * Endpoints:
 * - GET  /health                    - Health check
 * - GET  /tools                     - List available tools
 * - POST /tools/call                - Call a tool (JSON-RPC compatible)
 * - POST /handoff                   - Submit handoff directly
 * - POST /validate                  - Validate a handoff
 * - POST /validate-design           - Validate a Design MD
 * - GET  /project                   - Detect project profile
 * - GET  /kb                        - Describe knowledge base
 */
export function startHttpServer(options: HttpServerOptions): ReturnType<typeof createServer> {
  const { gateway, projectDir, port = 3456, host = "localhost" } = options;
  const maxBodyBytes = options.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;

  const kbFor = (): KnowledgeBase => {
    if (options.kb) return options.kb;
    const profile = projectDir ? detectProject(projectDir) : undefined;
    return buildKnowledgeBase({
      adapters: createDefaultAdapters(),
      ...(profile ? { profile } : {}),
      ...(options.kbVersion ? { version: options.kbVersion } : {}),
    });
  };

  const listener = async (req: HttpRequest, res: HttpResponse): Promise<void> => {
    res.json = (data: unknown, status = 200): void => {
      res.statusCode = status;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify(data));
    };

    const url = new URL(req.url ?? "/", `http://${req.headers.host ?? "localhost"}`);
    const method = req.method?.toUpperCase() ?? "GET";

    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      if (method === "POST") {
        await parseBody(req, maxBodyBytes);
      }

      if (url.pathname === "/health" && method === "GET") {
        res.json({ status: "ok", timestamp: new Date().toISOString() });
        return;
      }

      if (url.pathname === "/tools" && method === "GET") {
        res.json({ tools: TOOLS });
        return;
      }

      if (url.pathname === "/tools/call" && method === "POST") {
        const { name, arguments: args } = req.body as {
          name?: string;
          arguments?: Record<string, unknown>;
        };
        if (!name) {
          res.json({ error: "Missing tool name" }, 400);
          return;
        }
        const payload = await callTool(name, args ?? {}, {
          gateway,
          ...(projectDir ? { projectDir } : {}),
          ...(options.kb ? { kb: options.kb } : {}),
          ...(options.kbVersion ? { kbVersion: options.kbVersion } : {}),
          ...(options.compileTimeoutMs !== undefined
            ? { compileTimeoutMs: options.compileTimeoutMs }
            : {}),
        });
        res.json({
          content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
          isError: isToolErrorPayload(payload),
        });
        return;
      }

      if (url.pathname === "/handoff" && method === "POST") {
        const result = await gateway.submit(req.body);
        res.json(result, result.result ? 200 : 400);
        return;
      }

      if (url.pathname === "/validate" && method === "POST") {
        const report = validateHandoff(req.body, {
          ...(projectDir ? { projectDir } : {}),
          ...(options.kb ? { kb: options.kb } : {}),
        });
        res.json(report, report.ok ? 200 : 400);
        return;
      }

      if (url.pathname === "/validate-design" && method === "POST") {
        const body = req.body as { design_md?: unknown; project_dir?: unknown; mode?: unknown };
        if (typeof body.design_md !== "string") {
          res.json({ ok: false, error: "design_md is required" }, 400);
          return;
        }
        const report = validateDesignMd(body.design_md, {
          ...(typeof body.project_dir === "string"
            ? { projectDir: resolveHttpPath(body.project_dir, projectDir) }
            : projectDir
              ? { projectDir }
              : {}),
          ...(body.mode === "greenfield" || body.mode === "existing" ? { mode: body.mode } : {}),
        });
        res.json(report, report.ok ? 200 : 400);
        return;
      }

      if (url.pathname === "/project" && method === "GET") {
        const path = resolveHttpPath(url.searchParams.get("path") ?? projectDir, projectDir);
        if (!path) {
          res.json({ error: "Project path required" }, 400);
          return;
        }
        const profile = detectProject(path);
        res.json({ ok: true, path, profile, needs_input: profileNeedsInput(profile) });
        return;
      }

      if (url.pathname === "/kb" && method === "GET") {
        const library = url.searchParams.get("library") ?? undefined;
        const kb = kbFor();
        res.json({
          ok: true,
          version: kb.version,
          content_hash: kb.contentHash,
          libraries: kb.libraries,
          entries: library ? kb.libraryEntries(library) : kb.query({ limit: 200 }),
          self_test: kb.selfTest(),
        });
        return;
      }

      res.json({ error: "Not found" }, 404);
    } catch (error) {
      if (error instanceof BodyTooLargeError) {
        res.json({ error: error.message }, 413);
        return;
      }
      console.error("HTTP server error:", error);
      res.json({ error: (error as Error).message }, 500);
    }
  };

  const server = createServer((req, res) => {
    void listener(req as HttpRequest, res as HttpResponse);
  });

  server.listen(port, host, () => {
    const address = server.address();
    const actualPort = typeof address === "object" && address ? address.port : port;
    console.error(`ui-gateway http: listening on http://${host}:${actualPort}`);
  });

  return server;
}

function resolveHttpPath(path: string | undefined, fallback: string | undefined): string | undefined {
  if (!path) return fallback;
  if (isAbsolute(path)) return path;
  return resolve(fallback ?? process.cwd(), path);
}

async function parseBody(req: HttpRequest, maxBodyBytes: number): Promise<void> {
  return new Promise((resolve, reject) => {
    let body = "";
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBodyBytes) {
        req.pause();
        reject(new BodyTooLargeError(maxBodyBytes));
        return;
      }
      body += chunk;
    });
    req.on("end", () => {
      try {
        req.body = body ? JSON.parse(body) : {};
        resolve();
      } catch {
        req.body = {};
        resolve();
      }
    });
    req.on("error", reject);
  });
}
