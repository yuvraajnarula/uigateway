import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { HandoffSchema, GatewayResultSchema, ErrorPayloadSchema } from "./schemas";

describe("handoff and result schema properties", () => {
  it("never throws on arbitrary JSON", () => {
    fc.assert(
      fc.property(fc.jsonValue(), (value) => {
        expect(() => HandoffSchema.safeParse(value)).not.toThrow();
        expect(() => GatewayResultSchema.safeParse(value)).not.toThrow();
        expect(() => ErrorPayloadSchema.safeParse(value)).not.toThrow();
      }),
      { numRuns: 500 },
    );
  });

  it("never throws on near-miss objects", () => {
    const arbitrary = fc.dictionary(
      fc.constantFrom(
        "schema_version",
        "handoff_id",
        "design_md",
        "intents",
        "wireframe",
        "acceptance_criteria",
        "outcome",
        "code",
        "message",
        "retryable",
      ),
      fc.jsonValue(),
      { maxKeys: 10 },
    );
    fc.assert(
      fc.property(arbitrary, (value) => {
        const parsed = HandoffSchema.safeParse(value);
        expect(typeof parsed.success).toBe("boolean");
        if (!parsed.success) expect(Array.isArray(parsed.error.issues)).toBe(true);
      }),
      { numRuns: 300 },
    );
  });
});
