import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { parseScaffold, isHtmlTag, packageRoot } from "./ast";
import { buildScaffold, deriveProps } from "@uigw/matcher";
import type { ComponentEntry } from "@uigw/kb";
import type { Intent } from "@uigw/protocol";
import type { CompiledDesign } from "@uigw/design-md";

function makeEntry(overrides: Partial<ComponentEntry> = {}): ComponentEntry {
  return {
    component_id: "shadcn/button",
    library: "shadcn",
    name: "Button",
    description: "A button component",
    roles: ["action", "button"],
    availability: "catalog",
    source_tier: "B",
    verification_level: "derived",
    license: "MIT",
    package_name: "",
    imports: [{ module: "@/components/ui/button", names: ["Button"] }],
    intent_types: ["action"],
    props: [
      { name: "variant", type: "string", required: false, values: ["default", "destructive", "outline", "secondary", "ghost", "link"], default: "default" },
      { name: "size", type: "string", required: false, values: ["default", "sm", "lg", "icon"], default: "default" },
      { name: "disabled", type: "boolean", required: false, values: [], default: false },
      { name: "type", type: "string", required: false, values: ["button", "submit", "reset"], default: "button" },
      { name: "asChild", type: "boolean", required: false, values: [], default: false },
    ],
    variants: [
      { name: "variant", values: ["default", "destructive", "outline", "secondary", "ghost", "link"], default: "default" },
      { name: "size", values: ["default", "sm", "lg", "icon"], default: "default" },
    ],
    parts: [],
    slots: ["children"],
    a11y: [],
    source_url: undefined,
    ...overrides,
  };
}

function makeIntent(overrides: Partial<Intent> = {}): Intent {
  return {
    id: "test-intent",
    intent_type: "action",
    description: "Test button",
    wireframe_node_id: "node-1",
    elements: ["submit-button"],
    attributes: {
      blocking: false,
      content_size: "small",
      interaction: "click",
      required: true,
    },
    preferred_components: [],
    ...overrides,
  };
}

function makeDesign(overrides: Partial<CompiledDesign> = {}): CompiledDesign {
  return {
    tokens: { "color.primary": { name: "color.primary", value: "hsl(220 90% 50%)", kind: "color", line: 1 } },
    token_definitions: [{ name: "color.primary", value: "hsl(220 90% 50%)", kind: "color", line: 1 }],
    preferred_libraries: ["shadcn"],
    hard: [],
    soft: [],
    policy: { reuse_order: ["local", "installed", "new"], new_dependencies: "ask", on_conflict: "ask" },
    policy_sources: { reuse_order: "default", new_dependencies: "default", on_conflict: "default" },
    errors: [],
    normalizations: [],
    warnings: [],
    title: undefined,
    ...overrides,
  };
}

describe("AST parser - property-based tests", () => {
  describe("isHtmlTag", () => {
    it("returns true for all known HTML tags", () => {
      fc.assert(
        fc.property(fc.string(), (tag) => {
          const result = isHtmlTag(tag);
          if (["div", "span", "button", "input", "a", "section", "article", "p", "img", "ul", "li"].includes(tag.toLowerCase())) {
            expect(result).toBe(true);
          }
        }),
        { numRuns: 1000 },
      );
    });

    it("returns false for component-like PascalCase tags (length > 1)", () => {
      fc.assert(
        fc.property(
          fc.string({ minLength: 3, maxLength: 20 }).filter((s) => /^[A-Z][a-z]+[A-Z][a-z]+$/.test(s)),
          (tag) => {
            expect(isHtmlTag(tag)).toBe(false);
          },
        ),
        { numRuns: 1000 },
      );
    });
  });

  describe("packageRoot", () => {
    it("returns null for relative imports", () => {
      fc.assert(
        fc.property(fc.string().filter((s) => s.startsWith(".") || s.startsWith("@/")), (specifier) => {
          expect(packageRoot(specifier)).toBeNull();
        }),
        { numRuns: 1000 },
      );
    });

    it("returns package name for scoped packages", () => {
      fc.assert(
        fc.property(
          fc.tuple(fc.string({ minLength: 1 }).filter((s) => !s.includes("/")), fc.string({ minLength: 1 }).filter((s) => !s.includes("/"))),
          ([scope, name]) => {
            const specifier = `@${scope}/${name}/extra`;
            expect(packageRoot(specifier)).toBe(`@${scope}/${name}`);
          },
        ),
        { numRuns: 500 },
      );
    });

    it("returns first segment for regular packages", () => {
      fc.assert(
        fc.property(
          fc.tuple(fc.string({ minLength: 1 }).filter((s) => !s.includes("/") && !s.startsWith(".") && !s.startsWith("@")), fc.string({ minLength: 1 }).filter((s) => !s.includes("/"))),
          ([pkg, rest]) => {
            const specifier = `${pkg}/${rest}`;
            expect(packageRoot(specifier)).toBe(pkg);
          },
        ),
        { numRuns: 500 },
      );
    });

    it("returns 'react' for react", () => {
      expect(packageRoot("react")).toBe("react");
      // react-dom returns 'react-dom' per implementation (first segment)
      expect(packageRoot("react-dom")).toBe("react-dom");
    });
  });

  describe("parseScaffold - roundtrip and invariants", () => {
    it("parses valid TSX without syntax errors", () => {
      fc.assert(
        fc.property(
          fc.string().filter((s) => !s.includes(">") && !s.includes("<") && !s.includes("{") && !s.includes("}")),
          (s) => {
            const code = `export function Test() { return <div>${s}</div>; }`;
            const parsed = parseScaffold(code);
            expect(parsed.ok).toBe(true);
            expect(parsed.syntax_errors).toHaveLength(0);
          },
        ),
        { numRuns: 200 },
      );
    });

    it("detects syntax errors in malformed TSX", () => {
      fc.assert(
        fc.property(
          fc.string().filter((s) => s.includes("=") && !s.includes(">") && !s.includes("<")),
          (s) => {
            const code = `export function Test() { return <div ${s}="unclosed>; }`;
            const parsed = parseScaffold(code);
            expect(parsed.ok).toBe(false);
            expect(parsed.syntax_errors.length).toBeGreaterThan(0);
          },
        ),
        { numRuns: 100 },
      );
    });

it("extracts imports correctly", () => {
      fc.assert(
        fc.property(
          fc.tuple(
            fc.array(fc.string({ minLength: 2 }).filter((s) => /^[a-zA-Z][a-zA-Z0-9@_-]*$/.test(s)), { minLength: 0, maxLength: 5 }),
            fc.array(fc.string({ minLength: 1 }).filter((s) => /^[a-zA-Z][a-zA-Z0-9_]*$/.test(s)), { minLength: 0, maxLength: 5 }),
          ),
          ([modules, names]) => {
            const imports = modules.map((m, i) => `import { ${names[i] ?? "X"} } from "${m}";`).join("\n");
            const code = `${imports}\nexport function Test() { return <div />; }`;
            const parsed = parseScaffold(code);
            expect(parsed.imports.length).toBe(modules.length);
            for (let i = 0; i < modules.length; i++) {
              expect(parsed.imports[i]?.module).toBe(modules[i]);
            }
          },
        ),
        { numRuns: 200 },
      );
    });

    it("extracts JSX elements correctly", () => {
      fc.assert(
        fc.property(
          fc.array(fc.string({ minLength: 1 }).filter((s) => /^[a-zA-Z][a-zA-Z0-9]*$/.test(s)), { minLength: 0, maxLength: 10 }),
          (tags) => {
            const jsx = tags.map((t) => `<${t} />`).join("\n");
            const code = `export function Test() { return (\n${jsx}\n); }`;
            const parsed = parseScaffold(code);
            expect(parsed.jsx.length).toBe(tags.length);
            for (let i = 0; i < tags.length; i++) {
              expect(parsed.jsx[i]?.tag).toBe(tags[i]);
            }
          },
        ),
        { numRuns: 200 },
      );
    });

    it("extracts data-element attributes", () => {
      fc.assert(
        fc.property(
          fc.array(fc.string({ minLength: 1 }).filter((s) => /^[a-zA-Z][a-zA-Z0-9_-]*$/.test(s)), { minLength: 0, maxLength: 5 }).filter((arr) => new Set(arr).size === arr.length),
          (elements) => {
            const jsx = elements.map((e) => `<span data-element="${e}" />`).join("\n");
            const code = `export function Test() { return (\n${jsx}\n); }`;
            const parsed = parseScaffold(code);
            expect(parsed.data_elements.sort()).toEqual(elements.sort());
          },
        ),
        { numRuns: 200 },
      );
    });

    it("counts exports correctly", () => {
      fc.assert(
        fc.property(
          fc.nat({ max: 5 }),
          (count) => {
            const exports = Array.from({ length: count }, (_, i) => `export function Fn${i}() {}`).join("\n");
            const code = `${exports}\nexport function Test() { return <div />; }`;
            const parsed = parseScaffold(code);
            expect(parsed.export_count).toBe(count + 1);
          },
        ),
        { numRuns: 100 },
      );
    });
  });
});

describe("Scaffolder - property-based tests", () => {
  const entry = makeEntry();
  const intent = makeIntent();
  const design = makeDesign();

  describe("deriveProps", () => {
    it("includes all KB defaults", () => {
      const { props } = deriveProps(entry, intent, design);
      const propNames = new Set(props.map((p) => p.name));
      for (const p of entry.props) {
        if (p.default !== undefined) {
          expect(propNames.has(p.name)).toBe(true);
        }
      }
    });

    it("includes all variant defaults", () => {
      const { variants } = deriveProps(entry, intent, design);
      for (const v of entry.variants) {
        expect(variants[v.name]).toBe(v.default);
      }
    });

    it("sets type=submit for action/form intents with interaction", () => {
      const actionIntent = makeIntent({ intent_type: "action", attributes: { ...intent.attributes, interaction: "click" } });
      const { props } = deriveProps(entry, actionIntent, design);
      const typeProp = props.find((p) => p.name === "type");
      expect(typeProp?.value).toBe("submit");
    });

    it("does not set type=submit for non-interactive intents", () => {
      const staticIntent = makeIntent({ intent_type: "content", attributes: { ...intent.attributes, interaction: "none" } });
      const { props } = deriveProps(entry, staticIntent, design);
      const typeProp = props.find((p) => p.name === "type");
      expect(typeProp?.value).toBe("button");
    });

    it("sets label/placeholder/title/alt from first element", () => {
      const { props } = deriveProps(entry, intent, design);
      const humanized = "submit button";
      for (const name of ["label", "placeholder", "title", "alt"]) {
        if (entry.props.some((p: { name: string }) => p.name === name)) {
          const prop = props.find((p) => p.name === name);
          expect(prop?.value).toBe(humanized);
        }
      }
    });

    it("sets value=60 for progress role with value prop", () => {
      const progressEntry = makeEntry({ name: "Progress", roles: ["progress"], props: [{ name: "value", type: "number", required: false, values: [], default: 0 }] });
      const { props } = deriveProps(progressEntry, intent, design);
      const valueProp = props.find((p) => p.name === "value");
      expect(valueProp?.value).toBe(60);
    });
  });

  describe("buildScaffold", () => {
    it("generates syntactically valid TSX", () => {
      const { code } = buildScaffold({ intent, entry, props: [], variants: {} });
      const parsed = parseScaffold(code);
      expect(parsed.ok).toBe(true);
    });

    it("includes all imports from entry", () => {
      const { code } = buildScaffold({ intent, entry, props: [], variants: {} });
      const parsed = parseScaffold(code);
      for (const spec of entry.imports) {
        const found = parsed.imports.find((imp) => imp.module === spec.module);
        expect(found).toBeDefined();
        for (const name of spec.names) {
          expect(found?.names).toContain(name);
        }
      }
    });

    it("includes data-element for first intent element", () => {
      const { code } = buildScaffold({ intent, entry, props: [], variants: {} });
      const parsed = parseScaffold(code);
      expect(parsed.data_elements).toContain("submit-button");
    });

    it("includes data-element for extra elements as hidden spans", () => {
      const multiIntent = makeIntent({ elements: ["first", "second", "third"] });
      const { code } = buildScaffold({ intent: multiIntent, entry, props: [], variants: {} });
      const parsed = parseScaffold(code);
      expect(parsed.data_elements).toContain("first");
      expect(parsed.data_elements).toContain("second");
      expect(parsed.data_elements).toContain("third");
    });

    it("renders variant attributes", () => {
      const { code } = buildScaffold({ intent, entry, props: [], variants: { variant: "destructive", size: "lg" } });
      const parsed = parseScaffold(code);
      const buttonNode = parsed.jsx.find((n) => n.tag === "Button");
      expect(buttonNode).toBeDefined();
      const variantAttr = buttonNode?.attributes.find((a) => a.name === "variant");
      expect(variantAttr?.value).toBe("destructive");
      const sizeAttr = buttonNode?.attributes.find((a) => a.name === "size");
      expect(sizeAttr?.value).toBe("lg");
    });

    it("renders props with correct value types", () => {
      const { code } = buildScaffold({
        intent,
        entry,
        props: [
          { name: "disabled", value: true, origin: "intent" },
          { name: "onClick", value: "handler", origin: "intent" },
        ],
        variants: {},
      });
      const parsed = parseScaffold(code);
      const buttonNode = parsed.jsx.find((n) => n.tag === "Button");
      expect(buttonNode).toBeDefined();
      const disabledAttr = buttonNode?.attributes.find((a) => a.name === "disabled");
      expect(disabledAttr?.value).toBe(true);
      const onClickAttr = buttonNode?.attributes.find((a) => a.name === "onClick");
      expect(onClickAttr?.value).toBe("handler");
    });

    it("wraps in section with data-intent", () => {
      const { code } = buildScaffold({ intent, entry, props: [], variants: {} });
      expect(code).toContain(`data-intent="${intent.id}"`);
      expect(code).toContain("<section");
      expect(code).toContain("</section>");
    });

    it("generates valid function name from intent id", () => {
      const specialIntent = makeIntent({ id: "submit-order-button" });
      const { code } = buildScaffold({ intent: specialIntent, entry, props: [], variants: {} });
      expect(code).toContain("export function IntentSubmitOrderButton");
    });
  });

  describe("Scaffold roundtrip invariants", () => {
    it("scaffold parses back to equivalent structure", () => {
      const { code, imports: scaffoldImports } = buildScaffold({ intent, entry, props: [], variants: {} });
      const parsed = parseScaffold(code);
      expect(parsed.ok).toBe(true);

      // Imports match
      expect(parsed.imports.length).toBe(scaffoldImports.length);
      for (const imp of scaffoldImports) {
        const found = parsed.imports.find((p) => p.module === imp.module);
        expect(found).toBeDefined();
        expect(found?.names.sort()).toEqual(imp.names.sort());
      }

      // JSX root is the component
      const rootNode = parsed.jsx.find((n) => n.tag === entry.name);
      expect(rootNode).toBeDefined();
    });

    it("coverage markers are preserved for all intent elements", () => {
      const multiIntent = makeIntent({ elements: ["a", "b", "c", "d", "e"] });
      const { code } = buildScaffold({ intent: multiIntent, entry, props: [], variants: {} });
      const parsed = parseScaffold(code);
      expect(parsed.data_elements.sort()).toEqual(multiIntent.elements.sort());
    });
  });
});