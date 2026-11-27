import { describe, expect, it } from "vitest";
import { compileScaffolds } from "./tsc";

const page = (imports: string) => `import "./page.css";
${imports}
export default function Page() {
  return (
    <main>
      <section id="orders">Orders</section>
    </main>
  );
}
`;

describe("compileScaffolds", () => {
  it("stubs library specifiers instead of resolving the host project's packages", () => {
    // "@mui/material" is installed in this repository. If the sandbox touched
    // it, this fabricated export would fail; a stub accepts any name.
    const result = compileScaffolds([
      {
        name: "Page",
        code: `import { FabricatedPart } from "@mui/material";
import "./page.css";
export default function Page() {
  return (
    <main>
      <FabricatedPart />
    </main>
  );
}
`,
      },
    ]);
    expect(result.compiled, result.diagnostics.join("; ")).toBe(true);
  });

  it("reports a timeout with the process output instead of an empty diagnostic", () => {
    const result = compileScaffolds([{ name: "Page", code: page("") }], { timeoutMs: 1 });
    expect(result.compiled).toBe(false);
    expect(result.detail).toContain("timed out");
    expect(result.diagnostics.length).toBeGreaterThan(0);
    expect(result.diagnostics.join(" ")).toMatch(/timed out|ETIMEDOUT/i);
  });

  it("installs real packages and typechecks against published .d.ts instead of stubs", () => {
    // @mui/material is installed in this repository. When installPackages is
    // provided, tsc resolves from the real package and rejects importing a
    // member that does not exist on it.
    const result = compileScaffolds(
      [
        {
          name: "Page",
          code: `import { TotallyNotAComponent } from "@mui/material";
export default function Page() {
  return (
    <main>
      <TotallyNotAComponent />
    </main>
  );
}
`,
        },
      ],
      { installPackages: { "@mui/material": "^6.5.0" } },
    );
    expect(result.compiled).toBe(false);
    expect(result.detail).toContain("reported errors");
  });

  it("accepts valid props against real library types", () => {
    const result = compileScaffolds(
      [
        {
          name: "Page",
          code: `import { Button } from "@mui/material";
export default function Page() {
  return (
    <main>
      <Button variant="contained" color="primary" disabled={false} />
    </main>
  );
}
`,
        },
      ],
      { installPackages: { "@mui/material": "^6.5.0" } },
    );
    expect(result.compiled, result.diagnostics.join("; ")).toBe(true);
  });

  it("stubs packages not in installPackages even when some are installed", () => {
    // @mui/material is installed, but @chakra-ui/react is NOT in installPackages,
    // so its fabricated export is stubbed and accepted.
    const result = compileScaffolds(
      [
        {
          name: "Page",
          code: `import { FabricatedChakraPart } from "@chakra-ui/react";
export default function Page() {
  return (
    <main>
      <FabricatedChakraPart />
    </main>
  );
}
`,
        },
      ],
      { installPackages: { "@mui/material": "^6.5.0" } },
    );
    expect(result.compiled, result.diagnostics.join("; ")).toBe(true);
  });

  it("rejects corrupted KB entries against real library types", () => {
    // A scaffold importing @mui/material with an invalid prop (color={false}: boolean not assignable to string union)
    // that real .d.ts files reject. @mui/types is also installed so OverridableStringUnion resolves to real types.
    const result = compileScaffolds(
      [
        {
          name: "Page",
          code: `import { Button } from "@mui/material";
export default function Page() {
  return (
    <main>
      <Button color={false} />
    </main>
  );
}
`,
        },
      ],
      { installPackages: { "@mui/material": "^6.5.0", "@mui/types": "^7.2.0" } },
    );
    expect(result.compiled).toBe(false);
    expect(result.detail).toContain("reported errors");
  });
});
