import type { ErrorPayload, GatewayResult } from "@uigw/protocol";
import { describe, expect, it } from "vitest";
import { blockingFor, fixForCode } from "./blocking";

const acceptance = (passed: boolean): GatewayResult["acceptance"] => ({
  passed,
  checks: passed ? [] : [{ criterion: "all_intents_mapped", passed: false, detail: "1 unmapped" }],
});

describe("blockingFor", () => {
  it("returns no blocking cause for COMPLETED", () => {
    expect(
      blockingFor({ outcome: "COMPLETED", errors: [], missingInformation: [], acceptance: acceptance(true) }),
    ).toBeUndefined();
  });

  it("names the first missing question and the rest as fix steps", () => {
    const blocking = blockingFor({
      outcome: "NEEDS_INPUT",
      errors: [],
      missingInformation: ["which library?", "which theme?"],
      acceptance: acceptance(false),
    });
    expect(blocking).toMatchObject({ kind: "input", code: "NEEDS_INPUT", retryable: false });
    expect(blocking?.message).toBe("which library?");
    expect(blocking?.fix).toEqual(["which theme?"]);
  });

  it("uses the first page verification issue for a PARTIAL page failure", () => {
    const blocking = blockingFor({
      outcome: "PARTIAL",
      errors: [],
      missingInformation: [],
      acceptance: acceptance(false),
      page: { verification: { passed: false, issues: [{ code: "DEAD_ANCHOR", message: "nav target missing" }] } } as unknown as GatewayResult["page"],
    });
    expect(blocking).toMatchObject({ kind: "page_check", code: "DEAD_ANCHOR", message: "nav target missing" });
  });

  it("maps an error code to concrete fix steps", () => {
    const error: ErrorPayload = { code: "KB_STALE", message: "stale", retryable: true };
    const blocking = blockingFor({
      outcome: "FAILED",
      errors: [error],
      missingInformation: [],
      acceptance: acceptance(false),
    });
    expect(blocking).toMatchObject({ kind: "error", code: "KB_STALE", retryable: true });
    expect(blocking?.fix).toEqual(fixForCode("KB_STALE"));
  });

  it("falls back to the failed acceptance criterion", () => {
    const blocking = blockingFor({
      outcome: "PARTIAL",
      errors: [],
      missingInformation: [],
      acceptance: acceptance(false),
    });
    expect(blocking).toMatchObject({ kind: "acceptance", code: "ACCEPTANCE_FAILED" });
  });
});