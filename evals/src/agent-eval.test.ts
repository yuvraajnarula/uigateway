import { describe, expect, it } from "vitest";
import { runAgentEval } from "./agent-eval";

describe("agent tool contract", () => {
  it(
    "builds, validates and submits the first golden items",
    async () => {
      const report = await runAgentEval({ limit: 5 });
      expect(report.total).toBe(5);
      expect(report.failures, report.failures.join("; ")).toEqual([]);
      expect(report.built).toBe(5);
      expect(report.validated).toBe(5);
      expect(report.submitted).toBe(5);
      expect(report.mapped_rate).toBeGreaterThanOrEqual(0.7);
      // Build + submit per item: the contract path should not need retries.
      expect(report.tool_calls_per_item).toBe(2);
      expect(report.max_tool_calls).toBe(2);
    },
    30000,
  );
});
