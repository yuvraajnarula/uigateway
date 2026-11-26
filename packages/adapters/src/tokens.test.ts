import { describe, expect, it } from "vitest";
import { compileDesignMd } from "@uigw/design-md";
import { defaultDesign } from "../../../test/helpers";
import { createDefaultAdapters } from "./registry";
import { projectDesignTokens } from "./tokens";

const adapters = createDefaultAdapters().filter(
  (adapter) => adapter.capabilities.library === "mui" || adapter.capabilities.library === "shadcn",
);
const design = compileDesignMd(defaultDesign());

describe("projectDesignTokens", () => {
  it("projects tokens for each target adapter that supports them", () => {
    const projections = projectDesignTokens(design, adapters);
    expect(projections.map((projection) => projection.library).sort()).toEqual(["mui", "shadcn"]);
  });

  it("emits a createTheme file with a numeric shape radius", () => {
    const mui = projectDesignTokens(design, adapters).find((projection) => projection.library === "mui");
    expect(mui?.strategy).toBe("theme-object");
    expect(mui?.files[0]?.filename).toBe("theme.mui.ts");
    expect(mui?.files[0]?.code).toContain('export const designThemeOverrides =');
    expect(mui?.files[0]?.code).toContain("createTheme(designThemeOverrides);");
    expect(mui?.tokens["shape.borderRadius"]).toMatch(/^\d/);
    expect(mui?.files[0]?.code).toContain('"borderRadius": 8');
    expect(mui?.merge?.filename).toBe("theme.mui.merge.ts");
    expect(mui?.merge?.code).toContain("mergeDesignTheme(existing: Theme)");
  });

  it("emits CSS variables for shadcn", () => {
    const shadcn = projectDesignTokens(design, adapters).find(
      (projection) => projection.library === "shadcn",
    );
    expect(shadcn?.strategy).toBe("css-variables");
    expect(shadcn?.files[0]?.filename).toBe("design-tokens.css");
    expect(shadcn?.files[0]?.code).toContain(":root {");
    expect(shadcn?.files[0]?.code).toContain("--background:");
  });

  it("keeps Mantine color tuples as arrays", () => {
    const mantineAdapter = createDefaultAdapters().find(
      (adapter) => adapter.capabilities.library === "mantine",
    );
    const mantine = projectDesignTokens(design, mantineAdapter ? [mantineAdapter] : []).find(
      (projection) => projection.library === "mantine",
    );
    expect(mantine?.files[0]?.code).toContain('from "@mantine/core"');
    expect(mantine?.files[0]?.code).toContain("createTheme(");
    expect(mantine?.files[0]?.code).toContain('"blue": [');
    expect(mantine?.files[0]?.code).toMatch(/"blue": \[\s*(null,\s*)*"#0f172a"/);
    expect(mantine?.files[0]?.code).toMatch(/"white": "#ffffff"/);
  });

  it("emits a native Chakra extendTheme override", () => {
    const chakraAdapter = createDefaultAdapters().find(
      (adapter) => adapter.capabilities.library === "chakra",
    );
    const chakra = projectDesignTokens(design, chakraAdapter ? [chakraAdapter] : []).find(
      (projection) => projection.library === "chakra",
    );
    expect(chakra?.files[0]?.code).toContain('from "@chakra-ui/react"');
    expect(chakra?.files[0]?.code).toContain("extendTheme(");
    expect(chakra?.files[0]?.code).toContain('"blue": {');
    expect(chakra?.files[0]?.code).toMatch(/"500": "#0f172a"/);
  });
});
