import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { build } from "esbuild";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { projectDir } from "../../../test/helpers";
import createServer, { configSchema } from "./smithery";
import { RESOURCES } from "./resources";
import { TOOLS } from "./tools";

/**
 * The Smithery entry is a second transport over the same tool layer, so it can
 * silently drift from `TOOLS`/`callTool`. This connects the real SDK server to a
 * real client over an in-memory transport and compares the surfaces.
 */
const fixture = projectDir("greenfield-react");

let close: (() => Promise<void>) | undefined;

afterEach(async () => {
  await close?.();
  close = undefined;
});

async function connect(project = fixture) {
  const server = createServer({ config: { project } });
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "smithery-test", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  close = async () => {
    await client.close();
    await server.close();
  };
  return client;
}

describe("Smithery entry", () => {
  it("defaults the session project and validates config", () => {
    expect(configSchema.parse({}).project).toBe(".");
    expect(configSchema.parse({ project: "/tmp/app" }).project).toBe("/tmp/app");
  });

  it("exposes exactly the tools the stdio server exposes", async () => {
    const client = await connect();
    const listed = await client.listTools();
    expect(listed.tools.map((tool) => tool.name).sort()).toEqual(TOOLS.map((tool) => tool.name).sort());
    for (const tool of listed.tools) {
      expect(tool.description, `${tool.name} has no description`).toBeTruthy();
    }
  });

  it("carries the input schema through to the client", async () => {
    const client = await connect();
    const listed = await client.listTools();
    const mapUi = listed.tools.find((tool) => tool.name === "map_ui");
    expect(mapUi?.inputSchema.type).toBe("object");
    expect(Object.keys(mapUi?.inputSchema.properties ?? {})).toContain("intents");
  });

  it("calls a tool through the SDK and returns the tool payload", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "detect_project", arguments: { path: "." } });
    const text = (result.content as Array<{ type: string; text?: string }>)[0]?.text ?? "";
    const payload = JSON.parse(text) as { ok: boolean; profile: { framework: { value: string } } };
    expect(payload.ok).toBe(true);
    expect(payload.profile.framework.value).toBe("vite-react");
  });

  it("marks tool errors as errors", async () => {
    const client = await connect();
    const result = await client.callTool({ name: "get_handoff", arguments: { handoff_id: "handoff_missing" } });
    expect(result.isError).toBe(true);
  });

  it("serves the reference resources", async () => {
    const client = await connect();
    const listed = await client.listResources();
    expect(listed.resources.map((resource) => resource.uri).sort()).toEqual(
      RESOURCES.map((resource) => resource.uri).sort(),
    );
    const read = await client.readResource({ uri: "ui-gateway://reference/handoff" });
    const text = (read.contents[0] as { text?: string }).text ?? "";
    expect(text).toContain("handoff");
  });

  /**
   * Smithery's capability scan bundles the entry to CommonJS and imports it to
   * list tools before any deploy. That rewrites module-scope `import.meta` to an
   * empty object, which once crashed `paths.ts` and `event-log.ts` at import
   * time (`fileURLToPath(undefined)`, `createRequire(undefined)`), so the build
   * produced no server card. Bundle the real entry the same way.
   */
  it("loads and lists tools when bundled to CommonJS like Smithery's scan", async () => {
    const dir = mkdtempSync(join(tmpdir(), "uigw-smithery-"));
    try {
      const outfile = join(dir, "scan.cjs");
      await build({
        entryPoints: [fileURLToPath(new URL("./smithery.ts", import.meta.url))],
        bundle: true,
        platform: "node",
        target: "node20",
        format: "cjs",
        outfile,
        logLevel: "silent",
      });
      const { createRequire } = await import("node:module");
      const bundled = createRequire(import.meta.url)(outfile) as {
        createSandboxServer: () => Promise<Server>;
      };
      const server = await bundled.createSandboxServer();
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
      const client = new Client({ name: "smithery-bundle-test", version: "0.0.0" });
      await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
      try {
        const tools = await client.listTools();
        expect(tools.tools.map((tool) => tool.name).sort()).toEqual(TOOLS.map((tool) => tool.name).sort());
        const resources = await client.listResources();
        expect(resources.resources).toHaveLength(RESOURCES.length);
      } finally {
        await client.close();
        await server.close();
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 60_000);
});
