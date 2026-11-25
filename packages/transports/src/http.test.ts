import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { defaultDesign, projectDir, sampleHandoff } from "../../../test/helpers";
import { startHttpServer } from "./http";
import { createRuntime } from "./runtime";

const fixture = projectDir("greenfield-react");

describe("HTTP transport", () => {
  let server: ReturnType<typeof startHttpServer>;
  let baseUrl: string;

  beforeAll(async () => {
    const runtime = createRuntime({ projectDir: fixture, compile: false });
    server = startHttpServer({
      gateway: runtime.gateway,
      kb: runtime.kb,
      kbVersion: runtime.kb.version,
      projectDir: fixture,
      port: 0,
      host: "127.0.0.1",
    });
    await new Promise<void>((resolve, reject) => {
      server.once("listening", resolve);
      server.once("error", reject);
    });
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it("serves health, tools and the detected project", async () => {
    const health = await fetch(`${baseUrl}/health`);
    expect(health.status).toBe(200);
    expect((await health.json()) as { status: string }).toMatchObject({ status: "ok" });

    const tools = await fetch(`${baseUrl}/tools`);
    const toolList = (await tools.json()) as { tools: Array<{ name: string }> };
    expect(toolList.tools.map((tool) => tool.name)).toContain("build_handoff");

    const project = await fetch(`${baseUrl}/project?path=.`);
    expect(project.status).toBe(200);
    expect((await project.json()) as { path: string; ok: boolean }).toMatchObject({
      ok: true,
      path: fixture,
    });
  });

  it("validates a Design MD and a handoff", async () => {
    const design = await fetch(`${baseUrl}/validate-design`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ design_md: defaultDesign(), project_dir: "." }),
    });
    expect(design.status).toBe(200);
    const designReport = (await design.json()) as { ok: boolean; design_errors: unknown[] };
    expect(designReport.ok).toBe(true);
    expect(designReport.design_errors).toEqual([]);

    const handoff = await fetch(`${baseUrl}/validate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(sampleHandoff()),
    });
    expect(handoff.status).toBe(200);
    const handoffReport = (await handoff.json()) as { ok: boolean; errors: string[] };
    expect(handoffReport.ok, handoffReport.errors.join("; ")).toBe(true);
  });

  it("calls the shared tools", async () => {
    const response = await fetch(`${baseUrl}/tools/call`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "hash_design_md",
        arguments: { design_md: defaultDesign() },
      }),
    });
    expect(response.status).toBe(200);
    const payload = (await response.json()) as {
      isError: boolean;
      content: Array<{ text: string }>;
    };
    expect(payload.isError).toBe(false);
    const hash = JSON.parse(payload.content[0]!.text) as { ok: boolean; hash: string };
    expect(hash.ok).toBe(true);
    expect(hash.hash).toMatch(/^[a-f0-9]{64}$/);
  });
});
