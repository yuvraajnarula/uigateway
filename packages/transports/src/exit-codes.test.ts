import { describe, expect, it } from "vitest";
import { outcomeExitCode } from "./exit-codes";

describe("outcome exit codes", () => {
  it("gives every outcome a distinct code, with success at 0", () => {
    const codes = {
      COMPLETED: outcomeExitCode("COMPLETED"),
      REJECTED: outcomeExitCode("REJECTED"),
      NEEDS_INPUT: outcomeExitCode("NEEDS_INPUT"),
      PARTIAL: outcomeExitCode("PARTIAL"),
      FAILED: outcomeExitCode("FAILED"),
      AMBIGUOUS: outcomeExitCode("AMBIGUOUS"),
      EXPIRED: outcomeExitCode("EXPIRED"),
    };

    expect(codes.COMPLETED).toBe(0);
    for (const outcome of ["REJECTED", "NEEDS_INPUT", "PARTIAL", "FAILED", "AMBIGUOUS", "EXPIRED"]) {
      expect(codes[outcome as keyof typeof codes], outcome).not.toBe(0);
    }
    expect(new Set(Object.values(codes)).size).toBe(Object.keys(codes).length);
    expect(codes.NEEDS_INPUT).toBe(3);
    expect(codes.PARTIAL).toBe(4);
    expect(codes.FAILED).toBe(5);
  });

  it("falls back to the internal-error code for an unknown outcome", () => {
    expect(outcomeExitCode("NOT_AN_OUTCOME")).toBe(2);
  });
});
