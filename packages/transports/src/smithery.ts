/**
 * Smithery entry point: the same 14 tools and reference resources, exposed
 * through the official MCP SDK instead of the hand-rolled stdio loop in `mcp.ts`.
 *
 * Smithery's TypeScript runtime loads the package `module` entry and calls the
 * default export `createServer`, then connects its own transport. `target:
 * "local"` in smithery.yaml keeps execution on the user's machine, which the
 * gateway needs: it reads the target project's files.
 *
 * The tool surface is not duplicated here. `TOOLS` (names, descriptions, JSON
 * Schemas, annotations) and `callTool` stay the single source of truth; the
 * JSON Schema is converted to the zod shape the SDK wants, and the provider
 * shape is derived from `package.json`. `smithery.test.ts` asserts the SDK
 * surface and the stdio surface list the same tools.
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import packageJson from "../../../package.json" with { type: "json" };
import { RESOURCES, readResource } from "./resources";
import { createRuntime } from "./runtime";
import { TOOLS, callTool, isToolErrorPayload, type ToolOptions } from "./tools";

/** Session configuration Smithery renders for the server. */
export const configSchema = z.object({
  project: z
    .string()
    .default(".")
    .describe("Absolute path to the app UI Gateway should detect and map against."),
});

export interface CreateServerContext {
  config?: Partial<z.infer<typeof configSchema>>;
}

type JsonSchema = Record<string, unknown>;

function zodFor(schema: JsonSchema): z.ZodTypeAny {
  const description = typeof schema.description === "string" ? schema.description : undefined;
  const described = <T extends z.ZodTypeAny>(value: T): T =>
    description ? (value.describe(description) as T) : value;

  switch (schema.type) {
    case "string":
      return Array.isArray(schema.enum) && schema.enum.length > 0
        ? described(z.enum(schema.enum as [string, ...string[]]))
        : described(z.string());
    case "number":
    case "integer":
      return described(z.number());
    case "boolean":
      return described(z.boolean());
    case "array":
      return described(z.array(schema.items && typeof schema.items === "object" ? zodFor(schema.items as JsonSchema) : z.unknown()));
    case "object":
      return described(z.object(shapeFor(schema)).passthrough());
    default:
      return described(z.unknown());
  }
}

function shapeFor(schema: JsonSchema): Record<string, z.ZodTypeAny> {
  const properties = (schema.properties ?? {}) as Record<string, JsonSchema>;
  const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [key, value] of Object.entries(properties)) {
    const field = zodFor(value);
    shape[key] = required.has(key) ? field : field.optional();
  }
  return shape;
}

export default function createServer({ config }: CreateServerContext = {}) {
  const projectDir = config?.project ?? ".";
  const runtime = createRuntime({ projectDir });
  const options: ToolOptions = {
    gateway: runtime.gateway,
    projectDir,
    kb: runtime.kb,
    kbVersion: runtime.kb.version,
  };

  const server = new McpServer({ name: "ui-gateway", version: packageJson.version });

  for (const tool of TOOLS) {
    server.registerTool(
      tool.name,
      {
        description: tool.description,
        inputSchema: shapeFor(tool.inputSchema),
        ...(tool.annotations ? { annotations: tool.annotations } : {}),
      },
      async (args) => {
        try {
          const payload = await callTool(tool.name, (args ?? {}) as Record<string, unknown>, options);
          return {
            content: [{ type: "text" as const, text: JSON.stringify(payload, null, 2) }],
            isError: isToolErrorPayload(payload),
          };
        } catch (error) {
          return {
            content: [{ type: "text" as const, text: (error as Error).message }],
            isError: true,
          };
        }
      },
    );
  }

  for (const resource of RESOURCES) {
    server.registerResource(
      resource.name,
      resource.uri,
      { description: resource.description, mimeType: resource.mimeType },
      async (uri) => ({
        contents: [
          {
            uri: uri.href,
            mimeType: resource.mimeType,
            text: readResource(resource.uri) ?? "",
          },
        ],
      }),
    );
  }

  // Smithery's runtime expects the MCP server object, not the McpServer helper.
  return server.server;
}

/**
 * Smithery scans the entry once with no user configuration to build the server
 * card. Scanning only lists tools and resources, so the default directory is
 * enough; no project file is read until a tool is actually called.
 */
export function createSandboxServer() {
  return createServer({ config: { project: "." } });
}
