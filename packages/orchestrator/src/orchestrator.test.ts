import { describe, expect, it } from "vitest";
import { Orchestrator, buildHandoff } from "@uigw/orchestrator";
import type { Gateway } from "@uigw/gateway";
import { attachResultHash, type GatewayResult, type Handoff, type SubmitResponse } from "@uigw/protocol";
import { defaultDesign, makeGateway, projectDir, SAMPLE_INTENTS, sampleHandoff } from "../../../test/helpers";

function resultFor(handoff: Handoff, source: GatewayResult): GatewayResult {
  const { result_hash: _ignored, ...body } = source;
  return attachResultHash({ ...body, handoff_id: handoff.handoff_id, correlation_id: handoff.correlation_id });
}

class FakeGateway {
  calls = 0;
  private result?: GatewayResult;
  readonly log = {
    project: (_id: string) => ({ state: "RETURNED" as const, ...(this.result ? { result: this.result } : {}) }),
  };

  constructor(private readonly handler: (handoff: Handoff, attempt: number) => SubmitResponse) {}

  async submit(handoff: Handoff): Promise<SubmitResponse> {
    this.calls += 1;
    const response = this.handler(handoff, this.calls);
    if (response.result) this.result = response.result;
    return response;
  }
}

async function realResult(): Promise<GatewayResult> {
  const gateway = makeGateway();
  const response = await gateway.submit(sampleHandoff());
  if (!response.ok) throw new Error("fixture handoff failed");
  return response.result;
}

describe("orchestrator", () => {
  it("builds hashes, runs a handoff, and confirms ownership returned", async () => {
    const gateway = makeGateway();
    const orchestrator = new Orchestrator({ gateway });
    const handoff = sampleHandoff();
    const outcome = await orchestrator.run(handoff);

    expect(outcome.status).toBe("COMPLETED");
    expect(outcome.ownership_returned).toBe(true);
    expect(outcome.result?.acceptance.passed).toBe(true);
    expect(orchestrator.reverify(handoff, outcome.result!)).toEqual([]);
  });

  it("returns NEEDS_INPUT instead of resubmitting a request for information", async () => {
    const source = await realResult();
    const fake = new FakeGateway((handoff) => ({
      ok: false,
      outcome: "NEEDS_INPUT",
      error: null,
      blocking: {
        kind: "input",
        code: "NEEDS_INPUT",
        message: "Which UI library should this use?",
        retryable: false,
        fix: [],
      },
      result: resultFor(handoff, {
        ...source,
        outcome: "NEEDS_INPUT",
        missing_information: ["Which UI library should this use?"],
      }),
    }));
    const orchestrator = new Orchestrator({ gateway: fake as unknown as Gateway, maxResubmissions: 1 });
    const outcome = await orchestrator.run(sampleHandoff());

    expect(outcome.status).toBe("NEEDS_INPUT");
    expect(outcome.result?.missing_information).toEqual(["Which UI library should this use?"]);
    expect(fake.calls).toBe(1);
  });

  it("rejects a result whose hash was tampered with", async () => {
    const source = await realResult();
    const fake = new FakeGateway((handoff) => ({
      ok: true,
      outcome: "COMPLETED",
      error: null,
      result: { ...resultFor(handoff, source), result_hash: "f".repeat(64) },
    }));
    const orchestrator = new Orchestrator({ gateway: fake as unknown as Gateway, maxResubmissions: 0 });
    const outcome = await orchestrator.run(sampleHandoff());

    expect(outcome.status).toBe("RESULT_REJECTED");
    expect(outcome.rejected?.code).toBe("RESULT_REJECTED");
    expect(outcome.rejected?.message).toContain("result_hash");
  });

  it("rejects a result whose acceptance report disagrees with the criteria", async () => {
    const source = await realResult();
    const fake = new FakeGateway((handoff) => ({
      ok: true,
      outcome: "COMPLETED",
      error: null,
      result: resultFor(handoff, {
        ...source,
        acceptance: { checks: [], passed: false },
      }),
    }));
    const orchestrator = new Orchestrator({ gateway: fake as unknown as Gateway, maxResubmissions: 0 });
    const outcome = await orchestrator.run(sampleHandoff());
    expect(outcome.status).toBe("RESULT_REJECTED");
  });

  it("resubmits a rejected result once as a child handoff", async () => {
    const handoff = sampleHandoff();
    const real = makeGateway();
    const first = await real.submit(handoff);
    if (!first.ok) throw new Error("fixture handoff failed");
    const source = first.result;

    const fake = new FakeGateway((current, attempt) => {
      if (attempt === 1) {
        return { ok: true, outcome: "COMPLETED", error: null, result: { ...resultFor(current, source), result_hash: "e".repeat(64) } };
      }
      return { ok: true, outcome: "COMPLETED", error: null, result: resultFor(current, source) };
    });
    const orchestrator = new Orchestrator({ gateway: fake as unknown as Gateway, maxResubmissions: 1 });
    const outcome = await orchestrator.run(handoff);

    expect(outcome.status).toBe("COMPLETED");
    expect(outcome.resubmissions).toBe(1);
    expect(outcome.handoff.parent_handoff_id).toBe(handoff.handoff_id);
    expect(fake.calls).toBe(2);
  });

  it("builds a consistent wireframe for intents", () => {
    const handoff = buildHandoff({
      design_md: defaultDesign(),
      intents: [
        { id: "one", intent_type: "action", elements: ["go"] },
        { id: "two", intent_type: "feedback", elements: ["done"] },
      ],
      project: { dir: projectDir("greenfield-react") },
    });
    expect(handoff.wireframe.root.kind).toBe("page");
    expect(handoff.wireframe.root.children).toHaveLength(2);
    expect(handoff.intents[0]?.wireframe_node_id).toBe("node-one");
    expect(handoff.design_md_hash).toHaveLength(64);
  });

  it("derives a page plan in intent order and accepts an explicit plan", () => {
    const handoff = sampleHandoff({ scaffold_mode: "page" });
    expect(handoff.scaffold_mode).toBe("page");
    expect(handoff.page_plan?.regions.map((region) => region.intent_ids)).toEqual([
      ["submit-order"],
      ["orders-table"],
      ["summary-card"],
    ]);
    expect(handoff.page_plan?.regions.map((region) => region.order)).toEqual([0, 1, 2]);
    expect(handoff.page_plan?.required_states).toEqual(["loading", "empty", "error"]);

    const custom = sampleHandoff({
      scaffold_mode: "page",
      page_plan: {
        primary_task: "Review orders",
        regions: [
          { id: "summary", label: "Summary", intent_ids: ["summary-card", "submit-order"] },
          { id: "table", label: "Orders", intent_ids: ["orders-table"] },
        ],
        required_states: ["loading", "empty"],
      },
    });
    expect(custom.page_plan?.regions.map((region) => region.id)).toEqual(["summary", "table"]);
    expect(custom.page_plan?.required_states).toEqual(["loading", "empty"]);

    const withNav = buildHandoff({
      design_md: defaultDesign(),
      intents: [
        ...SAMPLE_INTENTS,
        {
          id: "page-nav",
          intent_type: "navigation",
          elements: ["orders-link"],
          labels: { "orders-link": "Orders" },
          target: "#orders",
        },
      ],
      project: { dir: projectDir("greenfield-react") },
    });
    expect(withNav.page_plan?.nav_targets).toEqual([
      { label: "Orders", target: "#region-page-nav", intent_id: "page-nav" },
    ]);
  });

  it("rejects a page plan that drops or duplicates an intent", () => {
    expect(() =>
      sampleHandoff({
        scaffold_mode: "page",
        page_plan: {
          regions: [{ id: "only", intent_ids: ["submit-order", "submit-order"] }],
        },
      }),
    ).toThrow(/invalid page_plan/);
  });
});
