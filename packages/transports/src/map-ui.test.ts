import { describe, expect, it } from "vitest";
import { projectDir, SAMPLE_INTENTS } from "../../../test/helpers";
import { createRuntime } from "./runtime";
import { callTool } from "./tools";

const fixture = projectDir("existing-shadcn");

function options() {
  const runtime = createRuntime({ projectDir: fixture, compile: false });
  return {
    gateway: runtime.gateway,
    projectDir: fixture,
    kb: runtime.kb,
    kbVersion: runtime.kb.version,
  };
}

describe("map_ui", () => {
  it("lookup returns ranked candidates and writes no handoff", async () => {
    const tools = options();
    const before = tools.gateway.log.listHandoffIds().length;
    const result = (await callTool(
      "map_ui",
      { mode: "lookup", intents: SAMPLE_INTENTS, k: 2 },
      tools,
    )) as {
      ok: boolean;
      mode: string;
      design_source: string;
      design_md: string;
      needs_input: string[];
      results: Array<{ intent_id: string; status: string; candidates: unknown[] }>;
    };
    expect(result.ok).toBe(true);
    expect(result.mode).toBe("lookup");
    expect(result.design_source).toBe("derived");
    expect(result.design_md).toContain("## Tokens");
    expect(result.results).toHaveLength(SAMPLE_INTENTS.length);
    expect(result.results[0]!.candidates.length).toBeLessThanOrEqual(2);
    expect(tools.gateway.log.listHandoffIds().length).toBe(before);
  });

  it("submit derives the Design MD, builds, validates and returns scaffolds in one call", async () => {
    const tools = options();
    const result = (await callTool(
      "map_ui",
      {
        intents: SAMPLE_INTENTS,
        acceptance_criteria: [{ type: "all_intents_mapped" }],
      },
      tools,
    )) as {
      ok: boolean;
      mode: string;
      handoff_id: string;
      outcome: string;
      design_source: string;
      intents: Array<{ status: string; scaffold: string | null }>;
      state: string | null;
      ownership_returned: boolean;
    };
    expect(result.ok).toBe(true);
    expect(result.mode).toBe("submit");
    expect(result.design_source).toBe("derived");
    expect(result.handoff_id).toBeTruthy();
    expect(result.intents.length).toBe(SAMPLE_INTENTS.length);
    expect(result.intents.every((intent) => typeof intent.scaffold === "string")).toBe(true);
    expect(result.state).toBe("RETURNED");
    expect(result.ownership_returned).toBe(true);
  });
});
