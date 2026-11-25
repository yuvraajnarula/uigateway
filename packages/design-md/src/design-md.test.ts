import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { checkSatisfiability, compileDesignMd } from "@uigw/design-md";
import { defaultDesign, existingMuiDesign, greenfieldProfile } from "../../../test/helpers";

describe("Design MD compiler", () => {
  it("compiles the default design with recorded normalizations", () => {
    const design = compileDesignMd(defaultDesign());
    expect(design.errors).toEqual([]);
    expect(design.tokens["color.primary"]?.value).toBe("#0f172a");
    expect(design.tokens["radius.md"]?.value).toBe("8px");
    expect(design.preferred_libraries).toEqual(["shadcn"]);
    expect(design.policy.reuse_order).toEqual(["local", "installed", "new"]);
    expect(design.policy.new_dependencies).toBe("allow");
    expect(design.policy_sources.new_dependencies).toBe("design");
    expect(design.normalizations.some((entry) => entry.includes("#0F172A") || entry.includes("lowercase"))).toBe(true);
  });

  it("refuses unknown sections, keys and unenforceable patterns", () => {
    const unknownSection = compileDesignMd("# X\n\n## Colours\n- color.primary: #fff\n");
    expect(unknownSection.errors.some((error) => error.code === "UNKNOWN_SECTION")).toBe(true);

    const unknownKey = compileDesignMd("# X\n\n## Hard constraints\n- no_rounded_corners: true\n");
    expect(unknownKey.errors.some((error) => error.code === "UNKNOWN_KEY")).toBe(true);

    const pattern = compileDesignMd("# X\n\n## Hard constraints\n- forbid_pattern: drop-shadow\n");
    expect(pattern.errors.some((error) => error.code === "INVALID_VALUE")).toBe(true);

    const badColor = compileDesignMd("# X\n\n## Tokens\n- color.primary: blue\n");
    expect(badColor.errors.some((error) => error.code === "INVALID_VALUE")).toBe(true);
  });

  it("detects contradictions and names both sides", () => {
    const design = compileDesignMd(
      "# X\n\n## Preferences\n- preferred_libraries: shadcn\n\n## Hard constraints\n- forbid_library: shadcn\n",
    );
    const result = checkSatisfiability({ design, supportedLibraries: ["shadcn", "mui"], mode: "greenfield" });
    expect(result.satisfiable).toBe(false);
    const contradiction = result.contradictions.find((entry) => entry.code === "FORBIDDEN_PREFERRED_LIBRARY");
    expect(contradiction?.a).toContain("shadcn");
    expect(contradiction?.b).toContain("shadcn");
  });

  it("detects conflicting tokens, missing required tokens and unsupported libraries", () => {
    const conflicting = compileDesignMd(
      "# X\n\n## Tokens\n- color.primary: #000000\n- color.primary: #ffffff\n",
    );
    const conflict = checkSatisfiability({ design: conflicting, supportedLibraries: ["shadcn"] });
    expect(conflict.contradictions.some((entry) => entry.code === "CONFLICTING_TOKEN")).toBe(true);

    const missing = compileDesignMd("# X\n\n## Hard constraints\n- require_token: color.brand\n");
    const missingResult = checkSatisfiability({ design: missing, supportedLibraries: ["shadcn"] });
    expect(missingResult.contradictions.some((entry) => entry.code === "MISSING_REQUIRED_TOKEN")).toBe(true);

    const unsupported = compileDesignMd("# X\n\n## Preferences\n- preferred_libraries: chakra\n");
    const unsupportedResult = checkSatisfiability({ design: unsupported, supportedLibraries: ["shadcn", "mui"] });
    expect(unsupportedResult.unsupported[0]?.library).toBe("chakra");
  });

  it("refuses reuse-only designs when nothing preferred is installed", () => {
    const design = compileDesignMd(
      "# X\n\n## Preferences\n- preferred_libraries: shadcn\n\n## Hard constraints\n- max_new_dependencies: 0\n",
    );
    const result = checkSatisfiability({
      design,
      supportedLibraries: ["shadcn"],
      mode: "existing",
      installedLibraries: ["mui"],
    });
    expect(result.contradictions.some((entry) => entry.code === "NO_INSTALLED_PROVIDER")).toBe(true);
  });

  it("is satisfiable for the existing-MUI fixture", () => {
    const design = compileDesignMd(existingMuiDesign());
    expect(design.errors).toEqual([]);
    expect(design.policy.new_dependencies).toBe("forbid");
    const result = checkSatisfiability({
      design,
      supportedLibraries: ["shadcn", "mui"],
      mode: "existing",
      installedLibraries: ["mui"],
      profile: greenfieldProfile(),
    });
    expect(result.contradictions).toEqual([]);
  });

  it("fuzzes contradictions: any preferred library that is also forbidden is always caught", () => {
    const libraries = ["shadcn", "mui", "chakra", "antd", "local", "bootstrap"] as const;
    fc.assert(
      fc.property(fc.constantFrom(...libraries), (library) => {
        const design = compileDesignMd(
          `# X\n\n## Preferences\n- preferred_libraries: ${library}\n\n## Hard constraints\n- forbid_library: ${library}\n`,
        );
        const result = checkSatisfiability({ design, supportedLibraries: [...libraries] });
        expect(result.satisfiable).toBe(false);
        expect(
          result.contradictions.some(
            (entry) => entry.code === "FORBIDDEN_PREFERRED_LIBRARY" && entry.a.includes(library) && entry.b.includes(library),
          ),
        ).toBe(true);
      }),
      { numRuns: 20 },
    );
  });
});
