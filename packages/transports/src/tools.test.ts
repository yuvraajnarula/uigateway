import { describe, expect, it } from "vitest";
import { hashDesignMd, type Handoff } from "@uigw/protocol";
import {
  defaultDesign,
  projectDir,
  repoRoot,
  SAMPLE_INTENTS,
  sampleHandoff,
} from "../../../test/helpers";
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createRuntime } from "./runtime";
import { callTool, isToolErrorPayload, TOOLS } from "./tools";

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
  validation: { ok: boolean; errors: Array<{ code: string; message: string; retryable: boolean }> };
  composition_plan: { regions: Array<{ intent_ids: string[] }> } | null;
}

interface ValidateResult {
  ok: boolean;
  hash: string;
  design_errors: Array<{ line: number; message: string }>;
  errors: Array<{ code: string; message: string; retryable: boolean }>;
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

  it("imports a Design MD file from disk and returns content, hash and validation", async () => {
    const designMdPath = join(repoRoot, "evals", "fixtures", "design-md", "default.md");
    const result = (await callTool(
      "import_design_md",
      { path: designMdPath },
      options(),
    )) as {
      ok: boolean;
      design_md: string;
      hash: string;
      design_errors: Array<{ line: number; message: string }>;
      satisfiable: boolean;
      token_count: number;
    };
    expect(result.ok).toBe(true);
    expect(result.design_md).toContain("## Tokens");
    expect(result.design_md).toContain("color.primary");
    expect(result.hash).toBe(hashDesignMd(result.design_md));
    expect(result.design_errors).toEqual([]);
    expect(result.satisfiable).toBe(true);
    expect(result.token_count).toBeGreaterThan(0);
  });

  it("reports an error when the Design MD file does not exist", async () => {
    const result = (await callTool(
      "import_design_md",
      { path: join(fixture, "nonexistent.md") },
      options(),
    )) as { ok: boolean; error: { code: string; message: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INVALID_HANDOFF");
    expect(result.error.message).toContain("nonexistent.md");
  });

  it("validates errors in an imported Design MD file", async () => {
    const badPath = join(fixture, "bad-design.md");
    writeFileSync(badPath, "# Bad\n\n## Tokenss\n- color.primary: #fff\n");
    try {
      const result = (await callTool(
        "import_design_md",
        { path: badPath },
        options(),
      )) as {
        ok: boolean;
        design_errors: Array<{ line: number; message: string }>;
        satisfiable: boolean;
      };
      expect(result.ok).toBe(false);
      expect(result.design_errors.length).toBeGreaterThan(0);
    } finally {
      try {
        rmSync(badPath, { force: true });
      } catch {
        // ignore
      }
    }
  });

  it("imports DTCG tokens into Design MD token entries", async () => {
    const dtcmPath = join(fixture, "tokens.dtcg.json");
    writeFileSync(
      dtcmPath,
      JSON.stringify({
        $design: {
          tokens: {
            color: {
              primary: { $value: "#0f172a", $type: "color" },
              surface: { $value: "#ffffff", $type: "color" },
            },
            radius: {
              md: { $value: "8px", $type: "dimension" },
            },
            font: {
              sans: { $value: "Inter", $type: "font" },
            },
            spacing: {
              md: { $value: "16px", $type: "spacing" },
            },
          },
        },
      }),
    );
    try {
      const result = (await callTool(
        "import_design_tokens",
        { path: dtcmPath },
        options(),
      )) as {
        ok: boolean;
        design_md: string;
        tokens: Array<{ name: string; value: string; kind: string }>;
        errors: Array<{ line: number; message: string }>;
      };
      expect(result.ok).toBe(true);
      expect(result.design_md).toContain("## Tokens");
      expect(result.design_md).toContain("- color.primary: #0f172a");
      expect(result.design_md).toContain("- radius.md: 8px");
      expect(result.design_md).toContain("- font.sans: Inter");
      expect(result.tokens.length).toBeGreaterThan(0);
      expect(result.errors).toEqual([]);
    } finally {
      try {
        rmSync(dtcmPath, { force: true });
      } catch {
        // ignore
      }
    }
  });

  it("reports an error when the DTCG file does not exist", async () => {
    const result = (await callTool(
      "import_design_tokens",
      { path: join(fixture, "nonexistent.dtcg.json") },
      options(),
    )) as { ok: boolean; error: { code: string; message: string } };
    expect(result.ok).toBe(false);
    expect(result.error.code).toBe("INVALID_HANDOFF");
    expect(result.error.message).toContain("nonexistent.dtcg.json");
  });

  it("reports invalid DTCG JSON", async () => {
    const badPath = join(fixture, "bad.dtcg.json");
    writeFileSync(badPath, "{ not valid json");
    try {
      const result = (await callTool(
        "import_design_tokens",
        { path: badPath },
        options(),
      )) as { ok: boolean; errors: Array<{ line: number; message: string }> };
      expect(result.ok).toBe(false);
      expect(result.errors.length).toBeGreaterThan(0);
    } finally {
      try {
        rmSync(badPath, { force: true });
      } catch {
        // ignore
      }
    }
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
    expect(result.handoff.acceptance_criteria).toEqual([
      { type: "all_intents_mapped" },
      { type: "scaffolds_compile" },
    ]);
    expect(result.composition_plan?.regions).toHaveLength(SAMPLE_INTENTS.length);
    expect(result.validation.ok, result.validation.errors.map((error) => error.message).join("; ")).toBe(true);
  });

  it("catches an invalid Design MD inside validate_handoff", async () => {
    const badDesign = defaultDesign().replace("## Tokens", "## NotASection");
    const badHandoff = sampleHandoff({ design_md: badDesign });
    const result = (await callTool("validate_handoff", { handoff: badHandoff }, options())) as ValidateResult;
    expect(result.ok).toBe(false);
    expect(result.design_errors.length).toBeGreaterThan(0);
    expect(result.errors.some((error) => error.message.includes("Design MD"))).toBe(true);
    expect(result.errors.every((error) => typeof error.code === "string" && typeof error.retryable === "boolean")).toBe(true);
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
    expect(built.validation.ok, built.validation.errors.map((error) => error.message).join("; ")).toBe(true);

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

  it("treats a result-bearing non-success payload as an answer, not a failed call", () => {
    expect(isToolErrorPayload({ ok: false, outcome: "PARTIAL", result: {}, error: null })).toBe(false);
    expect(isToolErrorPayload({ ok: false, outcome: "NEEDS_INPUT", result: {}, error: null })).toBe(false);
    expect(isToolErrorPayload({ ok: false, outcome: "REJECTED", result: null, error: { code: "CONFLICT" } })).toBe(true);
    expect(isToolErrorPayload({ ok: true, result: {}, error: null })).toBe(false);
  });

  it("refusal_ledger prefers the result's concrete blocking fix over the heuristic", async () => {
    const stubGateway = {
      log: {
        listHandoffIds: () => ["h1"],
        project: (id: string) =>
          id === "h1"
            ? {
                result: {
                  outcome: "NEEDS_INPUT",
                  missing_information: ["which library should the toolbar use?"],
                  blocking: {
                    message: "which library should the toolbar use?",
                    fix: ["Set design_md.preferences.library, then resubmit."],
                  },
                },
              }
            : undefined,
      },
    };
    const result = (await callTool("refusal_ledger", {}, {
      gateway: stubGateway,
    } as unknown as Parameters<typeof callTool>[2])) as {
      ok: boolean;
      reasons: Array<{ reason: string; suggested_fix: string }>;
    };
    expect(result.ok).toBe(true);
    const entry = result.reasons.find((reason) => reason.reason === "which library should the toolbar use?");
    expect(entry?.suggested_fix).toBe("Set design_md.preferences.library, then resubmit.");
  });
});
