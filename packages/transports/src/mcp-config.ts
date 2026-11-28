import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type McpClient = "generic" | "claude" | "cursor" | "vscode" | "opencode";

export interface McpConfigOptions {
  project: string;
  client?: McpClient;
  /** Override the command used to start the server (defaults to npx -y ui-gateway). */
  command?: string[];
}

export interface McpConfigResult {
  client: McpClient;
  config: Record<string, unknown>;
  /** Recommended file, relative to the project root. */
  target: string;
  /** Human-readable placement instructions. */
  instructions: string;
}

export const MCP_CLIENTS: McpClient[] = ["generic", "claude", "cursor", "vscode", "opencode"];

export function defaultMcpCommand(project: string): string[] {
  return ["npx", "-y", "ui-gateway", "mcp", "--project", project];
}

export function renderMcpConfig(options: McpConfigOptions): McpConfigResult {
  const client = options.client ?? "generic";
  const project = options.project;
  const command = options.command ?? defaultMcpCommand(project);
  const [executable, ...args] = command;

  if (client === "opencode") {
    return {
      client,
      target: "opencode.json",
      config: {
        $schema: "https://opencode.ai/config.json",
        mcp: {
          "ui-gateway": { type: "local", command, enabled: true },
        },
      },
      instructions: `Merge the "mcp" entry into opencode.json. --project is ${project}.`,
    };
  }

  if (client === "vscode") {
    return {
      client,
      target: ".vscode/mcp.json",
      config: {
        servers: {
          "ui-gateway": { type: "stdio", command: executable, args },
        },
      },
      instructions: `Save as .vscode/mcp.json (VS Code uses the "servers" key). --project is ${project}.`,
    };
  }

  const target =
    client === "cursor" ? ".cursor/mcp.json" : client === "claude" ? ".mcp.json" : "mcp.json";
  return {
    client,
    target,
    config: {
      mcpServers: {
        "ui-gateway": { command: executable, args },
      },
    },
    instructions:
      client === "claude"
        ? `Save as .mcp.json in the project root (Claude Code). --project is ${project}.`
        : client === "cursor"
          ? `Save as .cursor/mcp.json. --project is ${project}.`
          : `Merge into your MCP client config. --project is ${project}.`,
  };
}

/** Detect the client already configured in a project directory. */
export function detectClient(projectDir: string): McpClient {
  const exists = (relative: string): boolean => existsSync(join(projectDir, relative));
  if (exists("opencode.json") || exists(".opencode")) return "opencode";
  if (exists(".cursor")) return "cursor";
  if (exists(".vscode")) return "vscode";
  if (exists(".mcp.json") || exists(".claude")) return "claude";
  return "generic";
}

/**
 * Merge a rendered config into an existing file's JSON without discarding the
 * user's other servers. Unknown top-level keys are preserved.
 */
export function mergeMcpConfig(
  existing: Record<string, unknown> | undefined,
  rendered: Record<string, unknown>,
): Record<string, unknown> {
  if (!existing) return rendered;
  const merged: Record<string, unknown> = { ...existing };
  for (const [key, value] of Object.entries(rendered)) {
    if (key === "mcpServers" || key === "servers" || key === "mcp") {
      const current =
        value && typeof value === "object" && !Array.isArray(value)
          ? (value as Record<string, unknown>)
          : {};
      const previous =
        merged[key] && typeof merged[key] === "object" && !Array.isArray(merged[key])
          ? (merged[key] as Record<string, unknown>)
          : {};
      merged[key] = { ...previous, ...current };
      continue;
    }
    merged[key] = value;
  }
  return merged;
}

export function readJsonIfPresent(path: string): Record<string, unknown> | undefined {
  if (!existsSync(path)) return undefined;
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
  } catch {
    return undefined;
  }
}
