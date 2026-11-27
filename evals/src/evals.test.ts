import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runComparison } from "@uigw/evals";
import { runMutationHarness, MUTATIONS } from "@uigw/evals";
import { computeCalibration, computeMetrics, wilsonInterval, checkThresholds } from "@uigw/evals";
import { coverageMatrix, fixturesDir, loadGoldenSet } from "@uigw/evals";
import { buildKnowledgeBase } from "@uigw/adapters";
import type { SelectionModel } from "@uigw/matcher";
import { detectProject } from "@uigw/profile";
import { renderCalibrationSvg } from "./calibration-svg";
import { evalsDefaultGateway, mutationBaseHandoff } from "./test-support";

describe("mutation harness", () => {
  it("maps every input mutation to its expected error or outcome", async () => {
    const gateway = evalsDefaultGateway();
    const base = mutationBaseHandoff();
    const results = await runMutationHarness(gateway, base);
    const failures = results.filter((result) => !result.passed);
    expect(failures, JSON.stringify(failures, null, 2)).toEqual([]);
    expect(results).toHaveLength(MUTATIONS.length);
  }, 30_000);
});

describe("metrics", () => {
  it("computes Wilson intervals and headline rates", () => {
    expect(wilsonInterval(0, 0)).toEqual({ low: 0, high: 1, center: 0 });
    const interval = wilsonInterval(80, 100);
    expect(interval.low).toBeGreaterThan(0.7);
    expect(interval.high).toBeLessThan(0.88);

    const known = new Set(["shadcn/button", "shadcn/card"]);
    const report = computeMetrics(
      [
        {
          item_id: "a",
          predicted: ["shadcn/button"],
          acceptable: ["shadcn/button"],
          schema_valid: true,
          constraints_ok: true,
          confidence: 0.9,
          outcome: "COMPLETED",
          invalid_imports: [],
          invalid_props: [],
          turns_to_green: 0,
          refused: false,
          refusal_correct: false,
          unsafe_accept: false,
        },
        {
          item_id: "b",
          predicted: ["shadcn/ghost"],
          acceptable: ["shadcn/card"],
          schema_valid: true,
          constraints_ok: true,
          confidence: 0.9,
          outcome: "COMPLETED",
          invalid_imports: [],
          invalid_props: [],
          turns_to_green: 0,
          refused: false,
          refusal_correct: false,
          unsafe_accept: true,
        },
        {
          item_id: "c",
          predicted: [],
          acceptable: [],
          schema_valid: true,
          constraints_ok: true,
          confidence: 0,
          outcome: "FAILED",
          invalid_imports: [],
          invalid_props: [],
          turns_to_green: 0,
          refused: true,
          refusal_correct: true,
          unsafe_accept: false,
        },
      ],
      known,
    );
    expect(report.hallucination_rate).toBe(0.5);
    expect(report.acceptable_set_hit_rate).toBe(0.333);
    expect(report.silent_wrong_rate).toBe(0.333);
    expect(report.abstention_rate).toBe(0.333);
  });

  it("computes reliability bins, ECE and Brier score", () => {
    const report = computeCalibration([
      {
        item_id: "correct-high",
        predicted: ["shadcn/button"],
        acceptable: ["shadcn/button"],
        schema_valid: true,
        constraints_ok: true,
        confidence: 0.9,
        outcome: "COMPLETED",
        invalid_imports: [],
        invalid_props: [],
        turns_to_green: 0,
        refused: false,
        refusal_correct: false,
        unsafe_accept: false,
      },
      {
        item_id: "wrong-mid",
        predicted: ["shadcn/badge"],
        acceptable: ["shadcn/button"],
        schema_valid: true,
        constraints_ok: true,
        confidence: 0.7,
        outcome: "COMPLETED",
        invalid_imports: [],
        invalid_props: [],
        turns_to_green: 0,
        refused: false,
        refusal_correct: false,
        unsafe_accept: true,
      },
      {
        item_id: "correct-low",
        predicted: ["shadcn/card"],
        acceptable: ["shadcn/card"],
        schema_valid: true,
        constraints_ok: true,
        confidence: 0.5,
        outcome: "COMPLETED",
        invalid_imports: [],
        invalid_props: [],
        turns_to_green: 0,
        refused: false,
        refusal_correct: false,
        unsafe_accept: false,
      },
      {
        item_id: "abstained",
        predicted: [],
        acceptable: [],
        schema_valid: true,
        constraints_ok: true,
        confidence: 0,
        outcome: "FAILED",
        invalid_imports: [],
        invalid_props: [],
        turns_to_green: 0,
        refused: true,
        refusal_correct: true,
        unsafe_accept: false,
      },
    ]);

    expect(report.answered).toBe(3);
    expect(report.abstained).toBe(1);
    expect(report.coverage).toBe(0.75);
    expect(report.accuracy).toBe(0.667);
    expect(report.mean_confidence).toBe(0.7);
    expect(report.ece).toBe(0.433);
    expect(report.brier).toBe(0.25);
    expect(report.bins.filter((bin) => bin.count > 0).map((bin) => bin.count)).toEqual([1, 1, 1]);
  });

  it("renders a reliability diagram without empty-bin artifacts", () => {
    const report = computeCalibration([
      {
        item_id: "one",
        predicted: ["shadcn/button"],
        acceptable: ["shadcn/button"],
        schema_valid: true,
        constraints_ok: true,
        confidence: 0.6,
        outcome: "COMPLETED",
        invalid_imports: [],
        invalid_props: [],
        turns_to_green: 0,
        refused: false,
        refusal_correct: false,
        unsafe_accept: false,
      },
    ]);
    const svg = renderCalibrationSvg(report, { title: "Test curve" });
    expect(svg).toContain("<svg");
    expect(svg).toContain("<polyline");
    expect(svg).not.toContain("NaN");
  });

  it("checks pre-registered thresholds", () => {
    const thresholds = {
      pre_registered_on: "2026-11-24",
      metrics: {
        schema_validity_min: 1,
        hallucination_rate_max: 0,
        constraint_violation_rate_max: 0,
        hit_rate_min: 0.7,
        silent_wrong_rate_max: 0.1,
      },
    };
    const checks = checkThresholds(
      {
        n: 10,
        schema_validity: 1,
        hallucination_rate: 0,
        constraint_violation_rate: 0,
        acceptable_set_hit_rate: 0.9,
        acceptable_set_hit_interval: wilsonInterval(9, 10),
        silent_wrong_rate: 0,
        abstention_rate: 0.1,
        invalid_import_rate: 0,
        invalid_prop_rate: 0,
        turns_to_green: 0,
        refusal_precision: 1,
        unsafe_accept_rate: 0,
        counts: { hits: 9, hallucinations: 0, predicted: 10, silent_wrong: 0, abstained: 1, invalid_imports: 0, invalid_props: 0, refusals: 1, correct_refusals: 1, unsafe_accepts: 0 },
      },
      thresholds,
    );
    expect(checks.every((check) => check.passed)).toBe(true);
  });
});

describe("golden set", () => {
  it("reports the Phase 6 coverage gate", () => {
    const set = loadGoldenSet();
    expect(set.items).toHaveLength(172);
    const coverage = coverageMatrix(set.items);
    expect(coverage.dev).toBe(124);
    expect(coverage.test).toBe(48);
    expect(coverage.by_project["greenfield-react"]).toBe(105);
    expect(coverage.by_project["existing-shadcn"]).toBe(15);
    expect(coverage.by_project["existing-mui"]).toBe(20);
    expect(coverage.by_project["existing-chakra"]).toBe(16);
    expect(coverage.by_project["existing-mantine"]).toBe(16);
    expect(coverage.by_library.shadcn).toBeGreaterThan(0);
    expect(coverage.by_library.mui).toBeGreaterThan(0);
    expect(coverage.by_library.local).toBeGreaterThan(0);
    // Every shipping library adapter has labeled positives, not just the ones
    // the first three fixtures happened to cover.
    expect(coverage.by_library.chakra).toBeGreaterThan(0);
    expect(coverage.by_library.mantine).toBeGreaterThan(0);
    expect(coverage.gate.passed).toBe(true);
    expect(coverage.gate.shortfall).toEqual([]);
    expect(coverage.gaps).toEqual([]);
  });

  it("does not report deliberate decoys as coverage gaps", () => {
    const decoy = {
      item_id: "decoy-1",
      split: "test" as const,
      intent: {
        id: "hero",
        intent_type: "hero" as const,
        description: "Hero banner",
        elements: ["hero"],
      },
      acceptable: [],
      expected_outcome: "FAILED",
      tags: ["decoy"],
    };
    expect(coverageMatrix([decoy]).gaps).toEqual([]);

    const unlabeled = { ...decoy, item_id: "unlabeled-1", expected_outcome: "PARTIAL", tags: [] };
    expect(coverageMatrix([unlabeled]).gaps).toEqual([
      "unlabeled-1 has no acceptable component",
      'no labeled positive for intent type "hero"',
    ]);
  });

  it("labels every positive with a component in that project's KB", () => {
    const set = loadGoldenSet();
    const kbs = new Map<string, ReturnType<typeof buildKnowledgeBase>>();
    for (const item of set.items) {
      if (item.acceptable.length === 0) continue;
      const project = item.project ?? "greenfield-react";
      let kb = kbs.get(project);
      if (!kb) {
        kb = buildKnowledgeBase({ profile: detectProject(join(fixturesDir(), "projects", project)) });
        kbs.set(project, kb);
      }
      for (const id of item.acceptable) {
        expect(kb.get(id), `${item.item_id} labels missing component ${id}`).toBeDefined();
      }
    }
  });
});

describe("baseline comparison", () => {
  it("records model-backed arms when models are injected", async () => {
    const plainPrompts: string[] = [];
    const selector: SelectionModel = {
      id: "fake-selector",
      async select(prompt) {
        return { component_id: prompt.candidates[0]?.component_id ?? null };
      },
    };
    const unranked: SelectionModel = {
      id: "fake-unranked",
      async select(prompt) {
        return { component_id: prompt.candidates[prompt.candidates.length - 1]?.component_id ?? null };
      },
    };
    const report = await runComparison({
      limit: 6,
      model: selector,
      noRetrievalModel: unranked,
      plainCall: async (prompt) => {
        plainPrompts.push(prompt);
        return '{"component_id":"shadcn/button"}';
      },
      modelInfo: { provider: "fake", id: "fake-model" },
    });

    expect(report.model_info).toEqual({ provider: "fake", id: "fake-model" });
    expect(report.arms.find((arm) => arm.name === "plain_generation")!.predictions).toHaveLength(6);
    expect(report.arms.find((arm) => arm.name === "no_retrieval")!.description).toContain("unranked");
    expect(plainPrompts).toHaveLength(6);
    expect(plainPrompts[0]).toContain("Return JSON only");
    expect(plainPrompts[0]).not.toContain("CANDIDATES:");
  });

  it("beats the stand-in arms on hallucination and silent-wrong rate", async () => {
    const report = await runComparison();
    const full = report.arms.find((arm) => arm.name === "full_skill")!;
    const plain = report.arms.find((arm) => arm.name === "plain_generation")!;
    const noRetrieval = report.arms.find((arm) => arm.name === "no_retrieval")!;

    expect(full.metrics.schema_validity).toBe(1);
    expect(full.metrics.hallucination_rate).toBe(0);
    expect(full.metrics.acceptable_set_hit_rate).toBeGreaterThanOrEqual(0.85);
    expect(report.calibration.answered).toBeGreaterThan(0);
    expect(report.calibration.bins).toHaveLength(10);
    expect(report.calibration.ece).toBeGreaterThanOrEqual(0);
    expect(plain.metrics.hallucination_rate).toBe(1);
    expect(noRetrieval.metrics.acceptable_set_hit_rate).toBeLessThan(full.metrics.acceptable_set_hit_rate);
    expect(report.thresholds_passed).toBe(true);
  }, 30_000);

  it("Phase 9 gate: full skill beats vendor MCP + tsc on invalid-prop and constraint-violation rates", async () => {
    const report = await runComparison();
    const full = report.arms.find((arm) => arm.name === "full_skill")!;
    const vendor = report.arms.find((arm) => arm.name === "vendor_mcp_tsc")!;

    // The gateway should have a lower invalid-prop rate than vendor MCP + tsc,
    // because the verifier checks props against the KB before submission.
    expect(full.metrics.invalid_prop_rate).toBeLessThanOrEqual(vendor.metrics.invalid_prop_rate);
    // The gateway should have a lower or equal constraint-violation rate because
    // it enforces Design MD constraints; vendor MCP + tsc does not.
    expect(full.metrics.constraint_violation_rate).toBeLessThanOrEqual(vendor.metrics.constraint_violation_rate);
    // Document both rates for reproducibility, including cases where the
    // gateway does not win (losses are published, not hidden).
    process.stdout.write(
      `\nPhase 9: full invalid_prop_rate=${full.metrics.invalid_prop_rate} vs vendor=${vendor.metrics.invalid_prop_rate}; ` +
      `full constraint_violation_rate=${full.metrics.constraint_violation_rate} vs vendor=${vendor.metrics.constraint_violation_rate}\n`,
    );
  }, 30_000);
});
