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
});
