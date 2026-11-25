import { createServer, IncomingMessage, ServerResponse } from "node:http";
import { parse as parseUrl } from "node:url";
import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";
import type { Gateway } from "@uigw/gateway";
import { HandoffSchema, hashDesignMd, validateSemantics } from "@uigw/protocol";
import { detectProject } from "@uigw/profile";

export interface HttpServerOptions {
  gateway: Gateway;
  projectDir?: string;
  port?: number;
  host?: string;
}

interface HttpRequest extends IncomingMessage {
  body?: unknown;
}

interface HttpResponse extends ServerResponse {
  json(data: unknown, status?: number): void;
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
 * Start an HTTP server exposing the same tools as the MCP server.
 * Endpoints:
 * - GET  /health                    - Health check
 * - GET  /tools                     - List available tools
 * - POST /tools/call                - Call a tool (JSON-RPC compatible)
 * - POST /handoff                   - Submit handoff directly
 * - POST /validate                  - Validate handoff
 * - GET  /project                   - Detect project profile
 * - GET  /kb                        - Describe knowledge base
 */
export function startHttpServer(options: HttpServerOptions): ReturnType<typeof createServer> {
  const { gateway, projectDir, port = 3456, host = "localhost" } = options;

  const kbFor = (library?: string) => {
    const profile = projectDir ? detectProject(projectDir) : undefined;
    return buildKnowledgeBase({
      adapters: createDefaultAdapters(),
      ...(profile ? { profile } : {}),
    });
  };

  const server = createServer(async (req: HttpRequest, res: HttpResponse) => {
    const url = parseUrl(req.url ?? "/", true);
    const method = req.method?.toUpperCase() ?? "GET";

    // CORS headers
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type");

    if (method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    // Parse JSON body for POST requests
    if (method === "POST") {
      await parseBody(req);
    }

    try {
      if (url.pathname === "/health" && method === "GET") {
        res.json({ status: "ok", timestamp: new Date().toISOString() });
        return;
      }

      if (url.pathname === "/tools" && method === "GET") {
        res.json({ tools: TOOLS });
        return;
      }

      if (url.pathname === "/tools/call" && method === "POST") {
        const { name, arguments: args } = req.body as { name?: string; arguments?: Record<string, unknown> };
        if (!name) {
          res.json({ error: "Missing tool name" }, 400);
          return;
        }
        const payload = await callTool(name, args ?? {}, { gateway, projectDir }, kbFor);
        res.json({
          content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
          isError: payload && typeof payload === "object" && "ok" in payload && payload.ok === false,
        });
        return;
      }

      if (url.pathname === "/handoff" && method === "POST") {
        const result = await gateway.submit(req.body);
        res.json(result, result.ok ? 200 : 400);
        return;
      }

      if (url.pathname === "/validate" && method === "POST") {
        const parsed = HandoffSchema.safeParse(req.body);
        if (!parsed.success) {
          res.json(
            { ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) },
            400,
          );
          return;
        }
        const handoff = parsed.data;
        const issues = validateSemantics(handoff);
        res.json({
          ok: issues.filter((issue) => issue.severity === "error").length === 0 && hashDesignMd(handoff.design_md) === handoff.design_md_hash,
          design_md_hash_matches: hashDesignMd(handoff.design_md) === handoff.design_md_hash,
          issues,
        });
        return;
      }

      if (url.pathname === "/project" && method === "GET") {
        const path = (url.query.path as string) ?? projectDir;
        if (!path) {
          res.json({ error: "Project path required" }, 400);
          return;
        }
        const profile = detectProject(path);
        res.json(profile);
        return;
      }

      if (url.pathname === "/kb" && method === "GET") {
        const library = url.query.library as string | undefined;
        const kb = kbFor(library);
        res.json({
          version: kb.version,
          libraries: kb.libraries,
          entries: library ? kb.libraryEntries(library) : kb.query({ limit: 200 }),
          self_test: kb.selfTest(),
        });
        return;
      }

      res.json({ error: "Not found" }, 404);
    } catch (error) {
      console.error("HTTP server error:", error);
      res.json({ error: (error as Error).message }, 500);
    }
  });

  server.listen(port, host, () => {
    console.error(`ui-gateway http: listening on http://${host}:${port}`);
  });

  return server;
}

async function parseBody(req: HttpRequest): Promise<void> {
  return new Promise((resolve, reject) => {
    let body = "";
    req.on("data", (chunk) => {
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

async function callTool(
  name: string,
  args: Record<string, unknown>,
  options: HttpServerOptions,
  kbFor: (library?: string) => ReturnType<typeof buildKnowledgeBase>,
): Promise<unknown> {
  const { gateway, projectDir } = options;

  switch (name) {
    case "submit_handoff":
      return gateway.submit(args.handoff);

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
      const path = (args.path as string) ?? projectDir;
      if (!path) throw new Error("detect_project requires a path");
      return detectProject(path);
    }

    case "describe_kb": {
      const kb = kbFor(args.library as string | undefined);
      const library = args.library as string | undefined;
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

export function addJsonResponse(res: ServerResponse): void {
  res.json = (data: unknown, status = 200): void => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(data));
  };
}

// Monkey-patch ServerResponse with json method
declare module "node:http" {
  interface ServerResponse {
    json: (data: unknown, status?: number) => void;
  }
}

// Apply the patch
const originalCreateServer = createServer;
function createServerWithJson(...args: Parameters<typeof createServer>) {
  const server = originalCreateServer(...args);
  server.on("request", (req: IncomingMessage, res: ServerResponse) => {
    addJsonResponse(res);
    server.emit("request", req, res);
  });
  return server;
}