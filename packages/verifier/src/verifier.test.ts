import { describe, expect, it } from "vitest";
import { createDefaultAdapters } from "@uigw/adapters";
import { compileDesignMd } from "@uigw/design-md";
import { matchIntent } from "@uigw/matcher";
import { PolicySchema } from "@uigw/protocol";
import { computeCoverage, parseScaffold, verifyPage, verifyScaffold } from "@uigw/verifier";
import { defaultDesign, defaultKb, greenfieldProfile, sampleHandoff } from "../../../test/helpers";

const adapters = createDefaultAdapters();
const profile = greenfieldProfile();
const kb = defaultKb(profile);
const design = compileDesignMd(defaultDesign());
const policy = PolicySchema.parse({ new_dependencies: "allow" });
const intent = sampleHandoff().intents[0]!;

async function scaffold() {
  const result = await matchIntent({ intent, kb, design, policy, adapters, profile });
  expect(result.status).toBe("selected");
  return {
    code: result.scaffold!,
    entry: result.candidate!.entry,
    mapping: result.mapping!,
  };
}

function verify(code: string, entry: Awaited<ReturnType<typeof scaffold>>["entry"], mapping: Awaited<ReturnType<typeof scaffold>>["mapping"], designOverride = design) {
  return verifyScaffold({ code, entry, mapping, intent, design: designOverride, kb });
}

describe("verifier", () => {
  it("parses imports, JSX and coverage markers", async () => {
    const built = await scaffold();
    const parsed = parseScaffold(built.code);
    expect(parsed.ok).toBe(true);
    expect(parsed.imports[0]).toEqual({ module: "@/components/ui/button", names: ["Button"] });
    expect(parsed.jsx.some((node) => node.tag === "Button")).toBe(true);
    expect(parsed.data_elements).toEqual(["submit-button"]);
    expect(computeCoverage(["a", "b"], ["a"]).missing_in_scaffold).toEqual(["b"]);
  });

  it("rejects a hallucinated prop", async () => {
    const built = await scaffold();
    const code = built.code.replace("<Button", '<Button madeUpProp="yes"');
    const result = verify(code, built.entry, built.mapping);
    expect(result.passed).toBe(false);
    expect(result.report.checks.find((check) => check.name === "prop_ast")?.passed).toBe(false);
  });

  it("rejects a hallucinated import or package", async () => {
    const built = await scaffold();
    const code = built.code.replace('"@/components/ui/button"', '"@evil/ui"');
    const failed = verify(code, built.entry, built.mapping);
    expect(failed.passed).toBe(false);
    expect(failed.report.checks.find((check) => check.name === "imports")?.passed).toBe(false);

    const extra = `${built.code}\nimport pack from "left-pad";\nvoid pack;\n`;
    const dependency = verify(extra, built.entry, built.mapping);
    expect(dependency.passed).toBe(false);
    expect(dependency.report.checks.find((check) => check.name === "constraints")?.passed).toBe(false);
  });

  it("rejects an unimported component", async () => {
    const built = await scaffold();
    const code = built.code.replace("</section>", "  <DatePicker />\n    </section>");
    const result = verify(code, built.entry, built.mapping);
    expect(result.passed).toBe(false);
    expect(result.report.checks.find((check) => check.name === "prop_ast")?.passed).toBe(false);
  });

  it("rejects dropped or invented elements through two-way coverage", async () => {
    const built = await scaffold();
    const dropped = built.code.replace(/ data-element="[^"]*"/g, "");
    expect(verify(dropped, built.entry, built.mapping).coverage.missing_in_scaffold).toEqual(["submit-button"]);

    const invented = built.code.replace(
      "</section>",
      '  <span data-element="invented-element" hidden />\n    </section>',
    );
    const result = verify(invented, built.entry, built.mapping);
    expect(result.passed).toBe(false);
    expect(result.coverage.extra_in_scaffold).toEqual(["invented-element"]);
  });

  it("rejects a scaffold that violates a hard constraint", async () => {
    const built = await scaffold();
    const code = `${built.code}\n// bg-gradient-to-r from-slate-900\n`;
    const result = verify(code, built.entry, built.mapping);
    expect(result.passed).toBe(false);
    expect(result.report.checks.find((check) => check.name === "constraints")?.passed).toBe(false);
  });

  it("rejects a variant value that is not in the KB", async () => {
    const built = await scaffold();
    const code = built.code.replace('variant="default"', 'variant="neon"');
    const result = verify(code, built.entry, built.mapping);
    expect(result.passed).toBe(false);
    expect(result.report.checks.find((check) => check.name === "prop_ast")?.passed).toBe(false);
  });

  it("rejects inline styles when the Design MD forbids them", async () => {
    const inlineDesign = compileDesignMd(
      "# X\n\n## Preferences\n- preferred_libraries: shadcn\n\n## Hard constraints\n- forbid_pattern: inline-style\n",
    );
    const built = await scaffold();
    const code = built.code.replace("<Button", '<Button style={{ color: "red" }}');
    const result = verify(code, built.entry, built.mapping, inlineDesign);
    expect(result.passed).toBe(false);
    expect(result.report.checks.find((check) => check.name === "constraints")?.passed).toBe(false);
  });

  it("fails a page that declares required_states it does not wire", () => {
    const pagePlan = {
      regions: [{ id: "main", order: 0, label: "Main", required: true }],
      nav_targets: [],
      required_states: ["loading", "empty", "error"],
    } as unknown as Parameters<typeof verifyPage>[0]["page_plan"];
    const bare = verifyPage({ code: "<main><p>hi</p></main>", page_plan: pagePlan });
    expect(bare.passed).toBe(false);
    expect(bare.checks.find((check) => check.name === "states")?.passed).toBe(false);
    expect(bare.issues.some((issue) => issue.code === "MISSING_STATE")).toBe(true);

    const wired = verifyPage({
      code:
        '<main aria-busy={state === "loading"}>' +
        '{state === "loading" && <p role="status">Loading…</p>}' +
        '{state === "empty" && <p role="status">Nothing yet.</p>}' +
        '{state === "error" && <p role="status">Error.</p>}' +
        "</main>",
      page_plan: pagePlan,
    });
    expect(wired.checks.find((check) => check.name === "states")?.passed).toBe(true);
  });
});
