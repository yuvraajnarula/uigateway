import { describe, expect, it } from "vitest";
import fc from "fast-check";
import { parseScaffold, isHtmlTag, packageRoot } from "./ast";
import { buildScaffold, deriveProps } from "@uigw/matcher";
import type { ComponentEntry } from "@uigw/kb";
import type { Intent } from "@uigw/protocol";
import type { CompiledDesign } from "@uigw/design-md";
import type { Wireframe, WireframeNode, LayerTree, ComponentInstance, LayerOperation } from "@uigw/protocol";
import { buildLayerTree, applyLayerOperations, resolveComponentRefs, selectLayers } from "@uigw/gateway";
import { createSkillLayerContext } from "@uigw/profile";
import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";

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

  describe("Layer operations - property-based tests", () => {
    function makeWireframe(nodeCount: number): Wireframe {
      const children: WireframeNode[] = [];
      for (let i = 0; i < nodeCount; i++) {
        children.push({
          id: `node-${i}`,
          kind: "element",
          label: `Element ${i}`,
        });
      }
      return {
        root: {
          id: "page-root",
          kind: "page",
          label: "Page",
          children,
        },
        notes: [],
      };
    }

    it("buildLayerTree preserves all nodes and hierarchy", () => {
      fc.assert(
        fc.property(fc.integer({ min: 1, max: 50 }), (nodeCount) => {
          const wireframe = makeWireframe(nodeCount);
          const layerTree = buildLayerTree(wireframe);
          expect(layerTree.nodes.length).toBe(nodeCount + 1); // +1 for root
          expect(layerTree.rootId).toBe("page-root");
          for (const node of layerTree.nodes) {
            expect(node.id).toBeDefined();
            expect(node.depth).toBeGreaterThanOrEqual(0);
            expect(node.order).toBeGreaterThanOrEqual(0);
            expect(typeof node.locked).toBe("boolean");
            expect(typeof node.visible).toBe("boolean");
            expect(["page", "section", "region", "element", "component"]).toContain(node.kind);
          }
        }),
        { numRuns: 100 },
      );
    });

    it("applyLayerOperations - group/ungroup is idempotent", () => {
      fc.assert(
        fc.property(fc.integer({ min: 2, max: 20 }), (nodeCount) => {
          const wireframe = makeWireframe(nodeCount);
          const layerTree = buildLayerTree(wireframe);
          const nodeIds = layerTree.nodes.slice(1, 3).map((n) => n.id); // skip root
          if (nodeIds.length < 2) return;

          const ops = [
            { type: "group" as const, nodeIds, groupId: "test-group", parentId: "page-root" },
            { type: "ungroup" as const, groupId: "test-group" },
          ];
          const result = applyLayerOperations(layerTree, ops);
          // After group then ungroup, nodes should have no groupId
          for (const node of result.nodes) {
            if (nodeIds.includes(node.id)) {
              expect(node.groupId).toBeUndefined();
            }
          }
        }),
        { numRuns: 50 },
      );
    });

    it("applyLayerOperations - lock/unlock toggles correctly", () => {
      fc.assert(
        fc.property(fc.integer({ min: 1, max: 20 }), (nodeCount) => {
          const wireframe = makeWireframe(nodeCount);
          const layerTree = buildLayerTree(wireframe);
          const nodeId = layerTree.nodes[1]?.id;
          if (!nodeId) return;

          const lockOps = [{ type: "lock" as const, nodeIds: [nodeId], locked: true }];
          const lockedTree = applyLayerOperations(layerTree, lockOps);
          expect(lockedTree.nodes.find((n) => n.id === nodeId)?.locked).toBe(true);

          const unlockOps = [{ type: "lock" as const, nodeIds: [nodeId], locked: false }];
          const unlockedTree = applyLayerOperations(lockedTree, unlockOps);
          expect(unlockedTree.nodes.find((n) => n.id === nodeId)?.locked).toBe(false);
        }),
        { numRuns: 50 },
      );
    });

    it("applyLayerOperations - visibility toggles correctly", () => {
      fc.assert(
        fc.property(fc.integer({ min: 1, max: 20 }), (nodeCount) => {
          const wireframe = makeWireframe(nodeCount);
          const layerTree = buildLayerTree(wireframe);
          const nodeId = layerTree.nodes[1]?.id;
          if (!nodeId) return;

          const hideOps = [{ type: "visibility" as const, nodeIds: [nodeId], visible: false }];
          const hiddenTree = applyLayerOperations(layerTree, hideOps);
          expect(hiddenTree.nodes.find((n) => n.id === nodeId)?.visible).toBe(false);

          const showOps = [{ type: "visibility" as const, nodeIds: [nodeId], visible: true }];
          const shownTree = applyLayerOperations(hiddenTree, showOps);
          expect(shownTree.nodes.find((n) => n.id === nodeId)?.visible).toBe(true);
        }),
        { numRuns: 50 },
      );
    });

    it("selectLayers - ID selector returns correct node", () => {
      fc.assert(
        fc.property(fc.integer({ min: 1, max: 20 }), (nodeCount) => {
          const wireframe = makeWireframe(nodeCount);
          const layerTree = buildLayerTree(wireframe);
          const targetNode = layerTree.nodes[1];
          if (!targetNode) return;

          const selected = selectLayers(layerTree, `#${targetNode.id}`);
          expect(selected.length).toBe(1);
          expect(selected[0]?.id).toBe(targetNode.id);
        }),
        { numRuns: 50 },
      );
    });

    it("selectLayers - kind selector returns matching nodes", () => {
      fc.assert(
        fc.property(fc.integer({ min: 1, max: 20 }), (nodeCount) => {
          const wireframe = makeWireframe(nodeCount);
          const layerTree = buildLayerTree(wireframe);
          const selected = selectLayers(layerTree, "element");
          // All non-root nodes should be "element" kind
          expect(selected.length).toBe(nodeCount);
          for (const node of selected) {
            expect(node.kind).toBe("element");
          }
        }),
        { numRuns: 50 },
      );
    });

    it("selectLayers - component selector returns nodes with componentRef", () => {
      const kb = buildKnowledgeBase({ adapters: createDefaultAdapters() });
      fc.assert(
        fc.property(fc.integer({ min: 1, max: 10 }), (nodeCount) => {
          const wireframe = makeWireframe(nodeCount);
          const layerTree = buildLayerTree(wireframe);
          // Add componentRef to first node
          if (layerTree.nodes[1]) {
            layerTree.nodes[1].componentRef = "shadcn/button";
            layerTree.nodes[1].componentInstanceId = "inst-1";
          }
          const componentInstances = resolveComponentRefs(layerTree, kb);
          const context = createSkillLayerContext(layerTree, componentInstances);
          const selected = context.selectLayers(".component");
          expect(selected.length).toBe(1);
          expect(selected[0]?.componentRef).toBe("shadcn/button");
        }),
        { numRuns: 20 },
      );
    });

    it("SkillLayerContext - isLocked returns true for locked nodes", () => {
      const kb = buildKnowledgeBase({ adapters: createDefaultAdapters() });
      fc.assert(
        fc.property(fc.integer({ min: 1, max: 10 }), (nodeCount) => {
          const wireframe = makeWireframe(nodeCount);
          const layerTree = buildLayerTree(wireframe);
          const nodeId = layerTree.nodes[1]?.id;
          if (!nodeId) return;

          const lockOps = [{ type: "lock" as const, nodeIds: [nodeId], locked: true }];
          const lockedTree = applyLayerOperations(layerTree, lockOps);
          const componentInstances = resolveComponentRefs(lockedTree, kb);
          const context = createSkillLayerContext(lockedTree, componentInstances);
          expect(context.isLocked(nodeId)).toBe(true);
          expect(context.isLocked("non-existent")).toBe(false);
        }),
        { numRuns: 20 },
      );
    });

    it("SkillLayerContext - isVisible returns false for hidden nodes", () => {
      const kb = buildKnowledgeBase({ adapters: createDefaultAdapters() });
      fc.assert(
        fc.property(fc.integer({ min: 1, max: 10 }), (nodeCount) => {
          const wireframe = makeWireframe(nodeCount);
          const layerTree = buildLayerTree(wireframe);
          const nodeId = layerTree.nodes[1]?.id;
          if (!nodeId) return;

          const hideOps = [{ type: "visibility" as const, nodeIds: [nodeId], visible: false }];
          const hiddenTree = applyLayerOperations(layerTree, hideOps);
          const componentInstances = resolveComponentRefs(hiddenTree, kb);
          const context = createSkillLayerContext(hiddenTree, componentInstances);
          expect(context.isVisible(nodeId)).toBe(false);
        }),
        { numRuns: 20 },
      );
    });

    it("SkillLayerContext - getNodePath returns correct ancestry", () => {
      fc.assert(
        fc.property(fc.integer({ min: 2, max: 10 }), (nodeCount) => {
          const wireframe = makeWireframe(nodeCount);
          const layerTree = buildLayerTree(wireframe);
          const childNode = layerTree.nodes.find((n) => n.parentId === "page-root");
          if (!childNode) return;

          const kb = buildKnowledgeBase({ adapters: createDefaultAdapters() });
          const componentInstances = resolveComponentRefs(layerTree, kb);
          const context = createSkillLayerContext(layerTree, componentInstances);
          const path = context.getNodePath(childNode.id);
          expect(path.length).toBe(2); // root + child
          expect(path[0].id).toBe("page-root");
          expect(path[1].id).toBe(childNode.id);
        }),
        { numRuns: 50 },
      );
    });
  });
});