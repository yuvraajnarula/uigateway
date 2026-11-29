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
    const handoffReport = (await handoff.json()) as { ok: boolean; errors: Array<{ message: string }> };
    expect(handoffReport.ok, handoffReport.errors.map((error) => error.message).join("; ")).toBe(true);
  });

  it("returns COMPILE_ERROR with the sandbox timeout from verify_page", async () => {
    // A one-millisecond compile budget is exercised over the real HTTP route so
    // the timeout detail travels through the server, tool layer and verifier.
    const runtime = createRuntime({ projectDir: fixture, compile: false });
    const timeoutServer = startHttpServer({
      gateway: runtime.gateway,
      kb: runtime.kb,
      kbVersion: runtime.kb.version,
      projectDir: fixture,
      port: 0,
      host: "127.0.0.1",
      compileTimeoutMs: 1,
    });
    await new Promise<void>((resolve, reject) => {
      timeoutServer.once("listening", resolve);
      timeoutServer.once("error", reject);
    });
    const port = (timeoutServer.address() as AddressInfo).port;
    try {
      const response = await fetch(`http://127.0.0.1:${port}/tools/call`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: "verify_page",
          arguments: {
            code: `export default function Page() { return (<main><section id="orders">Orders</section></main>); }`,
            compile: true,
          },
        }),
      });
      expect(response.status).toBe(200);
      const body = (await response.json()) as {
        isError: boolean;
        content: Array<{ text: string }>;
      };
      expect(body.isError).toBe(false);
      const result = JSON.parse(body.content[0]!.text) as {
        ok: boolean;
        passed: boolean;
        issues: Array<{ code: string; message: string }>;
      };
      expect(result.ok).toBe(true);
      expect(result.passed).toBe(false);
      const compileIssue = result.issues.find((issue) => issue.code === "COMPILE_ERROR");
      expect(compileIssue).toBeDefined();
      expect(compileIssue?.message).toContain("tsc timed out in the compile sandbox");
      expect(compileIssue?.message).not.toContain("unknown");
    } finally {
      timeoutServer.closeAllConnections();
      await new Promise<void>((resolve) => timeoutServer.close(() => resolve()));
    }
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

  it("rejects a request body over the configured limit with 413", async () => {
    const runtime = createRuntime({ projectDir: fixture, compile: false });
    const limited = startHttpServer({
      gateway: runtime.gateway,
      kb: runtime.kb,
      kbVersion: runtime.kb.version,
      projectDir: fixture,
      port: 0,
      host: "127.0.0.1",
      maxBodyBytes: 64,
    });
    await new Promise<void>((resolve, reject) => {
      limited.once("listening", resolve);
      limited.once("error", reject);
    });
    const address = limited.address() as AddressInfo;
    try {
      const response = await fetch(`http://127.0.0.1:${address.port}/validate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ design_md: "x".repeat(256) }),
      });
      expect(response.status).toBe(413);
      const payload = (await response.json()) as { error: string };
      expect(payload.error).toMatch(/too large|exceeds/i);
    } finally {
      limited.closeAllConnections();
      await new Promise<void>((resolve) => limited.close(() => resolve()));
    }
  });
});
