import type { Handoff, IntentResult } from "@uigw/protocol";
import { describe, expect, it } from "vitest";
import { aggregateOutcome, type IntentOutcome } from "./outcome";

const handoff = (strict: boolean): Handoff => ({ strict }) as Handoff;
const outcome = (kind: IntentOutcome["kind"]): IntentOutcome => ({ intentId: "i", kind });
const unmappedNeedsInput = {
  status: "unmapped",
  interpretation: { missing_information: ["which library?"] },
} as unknown as IntentResult;

describe("aggregateOutcome", () => {
  it("is COMPLETED only when every intent mapped", () => {
    expect(aggregateOutcome(handoff(false), [outcome("mapped"), outcome("mapped")], [])).toBe(
      "COMPLETED",
    );
  });

  it("is PARTIAL when some mapped, or FAILED in strict mode", () => {
    expect(aggregateOutcome(handoff(false), [outcome("mapped"), outcome("error")], [])).toBe(
      "PARTIAL",
    );
    expect(aggregateOutcome(handoff(true), [outcome("mapped"), outcome("error")], [])).toBe(
      "FAILED",
    );
  });

  it("is NEEDS_INPUT when nothing mapped and any intent needs input", () => {
    expect(aggregateOutcome(handoff(false), [outcome("needs_input")], [])).toBe("NEEDS_INPUT");
  });

  it("is NEEDS_INPUT when all intents are unmapped with missing information", () => {
    expect(aggregateOutcome(handoff(false), [outcome("error")], [unmappedNeedsInput])).toBe(
      "NEEDS_INPUT",
    );
  });

  it("is AMBIGUOUS when nothing mapped and any intent is ambiguous", () => {
    expect(aggregateOutcome(handoff(false), [outcome("ambiguous")], [])).toBe("AMBIGUOUS");
  });

  it("falls back to FAILED", () => {
    expect(aggregateOutcome(handoff(false), [outcome("error")], [])).toBe("FAILED");
  });
});