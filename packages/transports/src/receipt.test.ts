import type { GatewayResult } from "@uigw/protocol";
import { describe, expect, it } from "vitest";
import { renderReceipt } from "./receipt";

function result(overrides: Partial<GatewayResult>): GatewayResult {
  return {
    handoff_id: "handoff-1",
    outcome: "COMPLETED",
    started_at: "2026-01-01T00:00:00.000Z",
    completed_at: "2026-01-01T00:00:01.000Z",
    design_md_hash: "hash",
    kb_version: "kb-test",
    owner: "test",
    intents: [],
    dependency_changes: [],
    profile_conflicts: [],
    acceptance: { passed: true, checks: [] },
    errors: [],
    missing_information: [],
    summary: { mapped: 0, unmapped: 0, errored: 0, high_confidence: 0, low_confidence: 0 },
    result_hash: "result-hash",
    ...overrides,
  } as GatewayResult;
}

describe("renderReceipt", () => {
  it("surfaces the single blocking cause and its concrete fix", () => {
    const html = renderReceipt(
      result({
        outcome: "NEEDS_INPUT",
        blocking: {
          kind: "input",
          code: "NEEDS_INPUT",
          message: "which library should the toolbar use?",
          retryable: false,
          fix: ["Set design_md.preferences.library, then resubmit."],
        },
      }),
    );

    expect(html).toContain("Blocking:");
    expect(html).toContain("NEEDS_INPUT");
    expect(html).toContain("which library should the toolbar use?");
    expect(html).toContain("Set design_md.preferences.library, then resubmit.");
  });

  it("labels the closest rejected candidates with their reasons", () => {
    const html = renderReceipt(
      result({
        intents: [
          {
            intent_id: "toolbar",
            status: "unmapped",
            mappings: [],
            interpretation: { summary: "a toolbar", missing_information: [] },
            confidence: 0.4,
            alternatives: [
              { component_id: "mui/toolbar", library: "mui", score: 0.42, reason: "role overlap" },
            ],
          } as unknown as GatewayResult["intents"][number],
        ],
      }),
    );

    expect(html).toContain("Closest rejected candidates");
    expect(html).toContain("mui/toolbar");
    expect(html).toContain("role overlap");
  });

  it("omits the blocking section on a clean COMPLETED result", () => {
    const html = renderReceipt(result({}));
    expect(html).not.toContain("Blocking:");
  });
});