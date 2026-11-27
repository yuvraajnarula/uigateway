import { describe, expect, it } from "vitest";
import { hashDesignMd, type Handoff } from "@uigw/protocol";
import {
  defaultDesign,
  projectDir,
  SAMPLE_INTENTS,
  sampleHandoff,
} from "../../../test/helpers";
import { createRuntime } from "./runtime";
import { callTool, TOOLS } from "./tools";

const fixture = projectDir("greenfield-react");

function options() {
  const runtime = createRuntime({ projectDir: fixture, compile: false });
  return {
    gateway: runtime.gateway,
    projectDir: fixture,
    kb: runtime.kb,
    kbVersion: runtime.kb.version,
  };
}

interface BuildResult {
  ok: boolean;
  handoff: Handoff;
  validation: { ok: boolean; errors: string[] };
  composition_plan: { regions: Array<{ intent_ids: string[] }> } | null;
}

interface ValidateResult {
  ok: boolean;
  hash: string;
  design_errors: Array<{ line: number; message: string }>;
  errors: string[];
  expected_design_md_hash: string;
  design_md_hash_matches: boolean;
}

interface SubmitResult {
  ok: boolean;
  state?: string;
  ownership_returned?: boolean;
  result?: {
    outcome: string;
    summary: { mapped: number; unmapped: number };
  };
}

describe("agent tool layer", () => {
  it("exposes the builder, validator and status tools", () => {
    const names = TOOLS.map((tool) => tool.name);
    expect(names).toEqual(
      expect.arrayContaining([
        "detect_project",
        "describe_kb",
        "hash_design_md",
        "validate_design_md",
        "build_handoff",
        "validate_handoff",
        "submit_handoff",
        "verify_page",
        "get_handoff",
      ]),
    );
  });

  it("verifies a page read-only and reports broken anchors", async () => {
    const good = (await callTool(
      "verify_page",
      {
        code: `export default function Page() { return (<main><a href="#orders">Orders</a><section id="orders"><h2>Orders</h2></section></main>); }`,
      },
      options(),
    )) as { ok: boolean; passed: boolean };
    expect(good.ok).toBe(true);
    expect(good.passed).toBe(true);

    const bad = (await callTool(
      "verify_page",
      { code: `export default function Page() { return (<main><a href="#missing">Missing</a></main>); }` },
      options(),
    )) as { ok: boolean; passed: boolean; issues: Array<{ code: string }> };
    expect(bad.ok).toBe(true);
    expect(bad.passed).toBe(false);
    expect(bad.issues.map((issue) => issue.code)).toContain("BROKEN_ANCHOR");
  });

  it("reports a COMPILE_ERROR with the sandbox timeout through verify_page", async () => {
    const result = (await callTool(
      "verify_page",
      {
        code: `export default function Page() { return (<main><section id="orders">Orders</section></main>); }`,
        compile: true,
      },
      { ...options(), compileTimeoutMs: 1 },
    )) as {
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
  });

  it("computes the same hash as the protocol helper", async () => {
    const design = defaultDesign();
    const result = (await callTool("hash_design_md", { design_md: design }, options())) as {
      ok: boolean;
      hash: string;
    };
    expect(result.ok).toBe(true);
    expect(result.hash).toBe(hashDesignMd(design));
  });

  it("validates a Design MD before a handoff exists", async () => {
    const bad = defaultDesign().replace("## Tokens", "## Tokenss");
    const result = (await callTool("validate_design_md", { design_md: bad }, options())) as ValidateResult;
    expect(result.ok).toBe(false);
    expect(result.design_errors.length).toBeGreaterThan(0);
  });

  it("builds a handoff and returns a passing validation report", async () => {
    const tools = options();
    const result = (await callTool(
      "build_handoff",
      {
        design_md: defaultDesign(),
        intents: SAMPLE_INTENTS,
        project: { dir: fixture },
      },
      tools,
    )) as BuildResult;
    expect(result.ok).toBe(true);
    expect(result.handoff.design_md_hash).toBe(hashDesignMd(result.handoff.design_md));
    expect(result.handoff.wireframe.root.children?.length).toBe(SAMPLE_INTENTS.length);
    expect(result.handoff.kb_version).toBe(tools.kbVersion);
    expect(result.handoff.acceptance_criteria).toEqual([{ type: "all_intents_mapped" }]);
    expect(result.composition_plan?.regions).toHaveLength(SAMPLE_INTENTS.length);
    expect(result.validation.ok, result.validation.errors.join("; ")).toBe(true);
  });

  it("catches an invalid Design MD inside validate_handoff", async () => {
    const badDesign = defaultDesign().replace("## Tokens", "## NotASection");
    const badHandoff = sampleHandoff({ design_md: badDesign });
    const result = (await callTool("validate_handoff", { handoff: badHandoff }, options())) as ValidateResult;
    expect(result.ok).toBe(false);
    expect(result.design_errors.length).toBeGreaterThan(0);
    expect(result.errors.some((error) => error.includes("Design MD"))).toBe(true);
  });

  it("reports schema failures without inventing Design MD errors", async () => {
    const result = (await callTool("validate_handoff", { handoff: {} }, options())) as ValidateResult;
    expect(result.ok).toBe(false);
    expect(result.hash).toBe("");
    expect(result.design_errors).toEqual([]);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it("submits a built handoff and reports state and ownership", async () => {
    const tools = options();
    const built = (await callTool(
      "build_handoff",
      {
        design_md: defaultDesign(),
        intents: SAMPLE_INTENTS,
        project: { dir: fixture },
        acceptance_criteria: [{ type: "all_intents_mapped" }],
      },
      tools,
    )) as BuildResult;
    expect(built.validation.ok, built.validation.errors.join("; ")).toBe(true);

    const submitted = (await callTool("submit_handoff", { handoff: built.handoff }, tools)) as SubmitResult;
    expect(submitted.ok).toBe(true);
    expect(submitted.state).toBe("RETURNED");
    expect(submitted.ownership_returned).toBe(true);
    expect(submitted.result?.summary.mapped).toBeGreaterThan(0);

    const status = (await callTool(
      "get_handoff",
      { handoff_id: built.handoff.handoff_id },
      tools,
    )) as { ok: boolean; state: string; ownership_returned: boolean; result: unknown };
    expect(status.ok).toBe(true);
    expect(status.state).toBe("RETURNED");
    expect(status.ownership_returned).toBe(true);
    expect(status.result).toBeTruthy();
  });

  it("resolves a relative detect path against the gateway project", async () => {
    const result = (await callTool("detect_project", { path: "." }, options())) as {
      ok: boolean;
      path: string;
      needs_input: string[];
    };
    expect(result.ok).toBe(true);
    expect(result.path).toBe(fixture);
    expect(Array.isArray(result.needs_input)).toBe(true);
  });

  it("describes Mantine now that it is in the default adapters", async () => {
    const result = (await callTool(
      "describe_kb",
      { library: "mantine", include_entries: false },
      options(),
    )) as { ok: boolean; libraries: Record<string, unknown>; version: string };
    expect(result.ok).toBe(true);
    expect(result.libraries.mantine).toBeTruthy();
    expect(result.version).toBeTruthy();
  });
});
