import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { compileDesignMd } from "./compile";
import { deriveDesignMd } from "./derive";

const fixtures = [
  "greenfield-react",
  "existing-shadcn",
  "existing-mui",
  "existing-chakra",
  "existing-mantine",
];

describe("deriveDesignMd", () => {
  for (const fixture of fixtures) {
    it(`derives a valid Design MD for ${fixture}`, () => {
      const dir = join(process.cwd(), "evals", "fixtures", "projects", fixture);
      const result = deriveDesignMd(dir, {
        supportedLibraries: ["shadcn", "mui", "chakra", "mantine"],
      });
      expect(result.design_md).toContain("## Tokens");
      expect(result.design_md).toContain("color.primary:");
      expect(result.errors).toEqual([]);
      expect(result.satisfiable).toBe(true);
      expect(result.ok).toBe(true);
      expect(compileDesignMd(result.design_md).errors).toEqual([]);
      expect(Array.isArray(result.questions)).toBe(true);
    });
  }

  it("asks precise questions for brand tokens it had to default", () => {
    const dir = join(process.cwd(), "evals", "fixtures", "projects", "greenfield-react");
    const result = deriveDesignMd(dir, { supportedLibraries: ["shadcn"] });
    expect(result.questions.length).toBeGreaterThan(0);
    expect(result.questions.some((question) => question.includes("color.primary"))).toBe(true);
  });
});
