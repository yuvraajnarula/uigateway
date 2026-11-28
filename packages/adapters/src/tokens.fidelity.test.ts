import { describe, expect, it } from "vitest";
import { compileDesignMd } from "@uigw/design-md";
import { createDefaultAdapters } from "./registry";
import { projectDesignTokens } from "./tokens";

/**
 * Token fidelity: every token the Design MD declares must reach the emitted
 * theme file, in every adapter that claims token mapping. This is the guard the
 * page evals cannot give us, because they bundle code rather than compare
 * emitted values against the source tokens.
 */
const designMd = [
  "# Design MD: Token Fidelity",
  "",
  "## Tokens",
  "- color.primary: #13579b",
  "- color.surface: #fdfdfd",
  "- color.text: #101010",
  "- radius.md: 5px",
  "- font.sans: Inter",
  "",
  "## Preferences",
  "- preferred_libraries: shadcn",
  "- reuse_order: local, installed, new",
  "- new_dependencies: allow",
  "- on_conflict: ask",
  "",
].join("\n");

const design = compileDesignMd(designMd);
const projections = projectDesignTokens(design, createDefaultAdapters());

function emitted(projection: (typeof projections)[number]): string {
  return [projection.files, projection.merge ? [projection.merge] : []]
    .flat()
    .map((file) => file.code)
    .join("\n");
}

describe("token fidelity", () => {
  it("projects tokens for every default adapter", () => {
    expect(projections.map((projection) => projection.library).sort()).toEqual([
      "angular",
      "antd",
      "bootstrap",
      "chakra",
      "mantine",
      "mui",
      "nuxt-ui",
      "shadcn",
      "solid",
      "svelte",
      "vue",
    ]);
  });

  it("emits every projected token value in the generated theme code", () => {
    for (const projection of projections) {
      const code = emitted(projection);
      for (const [path, value] of Object.entries(projection.tokens)) {
        // Numeric theme scales store "5px" as 5; the value survives either way.
        const needle = value.replace(/px$/, "");
        expect(code, `${projection.library} drops ${path} (${value})`).toContain(needle);
      }
    }
  });

  it("projects every declared Design MD token into at least one adapter", () => {
    const declared = Object.keys(design.tokens);
    expect(declared.length).toBeGreaterThan(0);
    for (const token of declared) {
      const projected = projections.some((projection) =>
        Object.values(projection.tokens).some((value) => value === design.tokens[token]?.value),
      );
      expect(projected, `${token} is projected by no adapter`).toBe(true);
    }
  });

  it("keeps the declared primary color in every emitted theme", () => {
    const primary = design.tokens["color.primary"]?.value;
    expect(primary).toBe("#13579b");
    for (const projection of projections) {
      expect(emitted(projection).toLowerCase()).toContain(primary!.toLowerCase());
    }
  });
});
