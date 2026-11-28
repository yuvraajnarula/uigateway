import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { compileDesignMd } from "./compile";
import { parseDesignMd } from "./parse";

describe("Design MD parser properties", () => {
  it("never throws on arbitrary input", () => {
    fc.assert(
      fc.property(fc.string(), (input) => {
        expect(() => parseDesignMd(input)).not.toThrow();
        expect(() => compileDesignMd(input)).not.toThrow();
      }),
      { numRuns: 500 },
    );
  });

  it("never throws on structured near-miss input", () => {
    const heading = fc.constantFrom(
      "## Tokens",
      "## Preferences",
      "## Hard constraints",
      "## Soft constraints",
      "## Unknown",
      "# Title",
      "### Deep",
    );
    const key = fc.stringOf(fc.constantFrom(..."abc-_ :#\n\t".split("")), { maxLength: 40 });
    fc.assert(
      fc.property(fc.array(fc.tuple(heading, key), { maxLength: 40 }), (lines) => {
        const text = lines.map(([head, body]) => `${head}\n- ${body}`).join("\n");
        const parsed = parseDesignMd(text);
        const compiled = compileDesignMd(text);
        expect(Array.isArray(parsed.errors)).toBe(true);
        expect(Array.isArray(compiled.errors)).toBe(true);
        expect(typeof compiled.policy.new_dependencies).toBe("string");
      }),
      { numRuns: 300 },
    );
  });

  it("is deterministic for the same input", () => {
    fc.assert(
      fc.property(fc.string(), (input) => {
        expect(JSON.stringify(compileDesignMd(input))).toBe(JSON.stringify(compileDesignMd(input)));
      }),
      { numRuns: 200 },
    );
  });
});
