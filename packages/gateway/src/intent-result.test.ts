import { describe, expect, it } from "vitest";
import { sampleHandoff } from "../../../test/helpers";
import { noMatchFailure, unmappedIntentResult } from "./intent-result";

const intent = sampleHandoff().intents[0]!;

describe("unmappedIntentResult", () => {
  it("builds an unmapped result with no mappings and a summary", () => {
    const result = unmappedIntentResult(intent, [], [], []);
    expect(result.status).toBe("unmapped");
    expect(result.mappings).toEqual([]);
    expect(result.scaffold).toBeNull();
    expect(result.interpretation.summary).toContain("could not be mapped");
    expect(result.confidence).toBeGreaterThanOrEqual(0);
  });

  it("carries alternatives and missing information through", () => {
    const alternatives = [
      { component_id: "shadcn/button", library: "shadcn", score: 0.4, reason: "role overlap" },
    ];
    const result = unmappedIntentResult(intent, [], alternatives, ["which library?"]);
    expect(result.alternatives).toEqual(alternatives);
    expect(result.interpretation.missing_information).toEqual(["which library?"]);
  });

  it("turns semantic issues into a typed INVALID_HANDOFF error", () => {
    const result = unmappedIntentResult(intent, [{ message: "bad token" }], [], []);
    expect(result.error?.code).toBe("INVALID_HANDOFF");
    expect(result.error?.message).toContain("bad token");
  });

  it("notes verifier failures in assumed", () => {
    const result = unmappedIntentResult(intent, [], [], [], undefined, ["missing prop", "bad variant"]);
    expect(result.interpretation.assumed.join(" ")).toContain("verifier rejected every candidate");
  });
});

describe("noMatchFailure", () => {
  it("names the closest candidate and a suggested fix", () => {
    const match = {
      candidates: [
        { entry: { component_id: "shadcn/button" }, reasons: ["role overlap", "name mention"] },
      ],
    } as never;
    const error = noMatchFailure(intent, match, ["missing prop"], ["shadcn/card"], 2);
    expect(error.code).toBe("NO_MATCH");
    expect(error.message).toContain("shadcn/button");
    expect(error.message).toContain("missing prop");
    expect((error.details?.suggested_fix as string[] | undefined)?.[0]).toContain(
      "Make shadcn/button pass verification",
    );
  });

  it("suggests a local component when nothing was close", () => {
    const error = noMatchFailure(intent, undefined, [], [], 1);
    expect(error.message).toContain("no candidate was close enough");
    expect((error.details?.suggested_fix as string[] | undefined)?.[0]).toContain(
      "Add a local component",
    );
  });
});