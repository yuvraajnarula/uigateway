import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "../../../test/helpers";

/**
 * Registry listing metadata (server.json, mcpName, smithery.yaml) is what makes
 * `npx ui-gateway mcp` discoverable. Nothing at runtime reads it, so it drifts
 * silently unless a test pins it: a name mismatch fails npm ownership
 * verification, and a stale version is rejected because the tarball does not
 * exist yet.
 */
const root = repoRoot;

function readJson(relative: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(root, relative), "utf8")) as Record<string, unknown>;
}

interface PackageEntry {
  registryType: string;
  identifier: string;
  version: string;
  runtimeHint?: string;
  transport: { type: string };
  packageArguments?: Array<{ type: string; value?: string }>;
}

const pkg = readJson("package.json") as {
  name: string;
  version: string;
  mcpName: string;
  files: string[];
};
const server = readJson("server.json") as {
  name: string;
  description: string;
  version: string;
  packages: PackageEntry[];
  repository: { url: string; source: string };
};

describe("MCP registry metadata", () => {
  it("pins the npm package name as the registry name", () => {
    expect(pkg.mcpName).toBe("io.github.yuvraajnarula/uigateway");
    expect(server.name).toBe(pkg.mcpName);
    expect(server.name).toMatch(/^[a-zA-Z0-9.-]+\/[a-zA-Z0-9._-]+$/);
  });

  it("keeps the registry version equal to the published version", () => {
    expect(server.version).toBe(pkg.version);
    expect(server.packages).toHaveLength(1);
    expect(server.packages[0].version).toBe(pkg.version);
  });

  it("points at the published npm package and starts the MCP subcommand", () => {
    const entry = server.packages[0];
    expect(entry.registryType).toBe("npm");
    expect(entry.identifier).toBe(pkg.name);
    expect(entry.transport.type).toBe("stdio");
    expect(entry.runtimeHint).toBe("npx");
    expect(entry.packageArguments?.map((argument) => argument.value)).toContain("mcp");
  });

  it("stays inside the schema limits registries enforce", () => {
    expect(server.description.length).toBeGreaterThan(0);
    expect(server.description.length).toBeLessThanOrEqual(100);
    expect(server.repository.source).toBe("github");
    expect(server.repository.url).toContain("github.com");
  });

  it("ships the registry files in the npm package", () => {
    expect(pkg.files).toContain("server.json");
    expect(pkg.files).toContain("smithery.yaml");
    expect(pkg.files).toContain("action.yml");
  });

  it("declares the documented Smithery TypeScript runtime for local distribution", () => {
    const smithery = readFileSync(join(root, "smithery.yaml"), "utf8");
    // Smithery's current format; the legacy startCommand block is gone.
    expect(smithery).toMatch(/^runtime:\s*"typescript"$/m);
    expect(smithery).toMatch(/^target:\s*"local"$/m);
    expect(smithery).not.toContain("startCommand:");
  });

  it("points Smithery at the SDK entry the module field declares", () => {
    const entry = (pkg as unknown as { module?: string }).module;
    expect(entry).toBe("./packages/transports/src/smithery.ts");
    const source = readFileSync(join(root, entry ?? ""), "utf8");
    expect(source).toContain("export default function createServer");
    expect(source).toContain("export const configSchema");
    expect(source).toContain("\"@modelcontextprotocol/sdk");
  });
});
