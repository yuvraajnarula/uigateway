import type {
  Handoff,
  ImportSpec,
  IntentResult,
  PageAsset,
  PageProvider,
  PageRegionComposition,
  PageResponsiveBehavior,
  PageScaffold,
} from "@uigw/protocol";

export type PageResponsiveMode = "tailwind" | "mui" | "chakra" | "mantine" | "html";

export interface ComposePageOptions {
  /** Styling surface used when per-region inference is not provided. */
  responsiveMode?: PageResponsiveMode;
  /** Choose a mode from the libraries mapped inside one region. */
  responsiveModeFor?: (libraries: string[]) => PageResponsiveMode;

  /**
   * Branded components for required states, keyed by state name. Each entry is
   * a KB-declared component the composer renders for that state instead of the
   * plain semantic fallback. Nothing here is invented by the composer.
   */
  stateComponents?: Record<string, { tag: string; module: string; names: string[] }>;
}

interface RegionShell {
  tag: "section" | "Box";
  attributes: string;
  usesBox: boolean;
  css: string;
  notes: string[];
}

interface RegionLike {
  id: string;
  label: string;
}
/**
 * Compose mapped intent scaffolds into a semantic page shell. This is code
 * returned to the caller, not a file write: the gateway never touches disk.
 */
export function composePage(
  handoff: Handoff,
  intents: IntentResult[],
  options: ComposePageOptions = {},
): PageScaffold | undefined {
  if (handoff.scaffold_mode !== "page" || !handoff.page_plan) return undefined;

  const fallbackMode = options.responsiveMode ?? "html";
  const usedModes = new Set<PageResponsiveMode>();
  const byIntent = new Map(intents.map((intent) => [intent.intent_id, intent]));
  const regions = [...handoff.page_plan.regions].sort((a, b) => a.order - b.order);
  const imports = new Map<string, Set<string>>();
  const regionOrder: PageRegionComposition[] = [];
  const sections: string[] = [];
  const missing = new Set<string>();
  const css: string[] = [];
  const notes = ["Region order follows page_plan.regions.order."];

  for (const region of regions) {
    const results = region.intent_ids.map((id) => byIntent.get(id));
    const mapped = results.filter(
      (result): result is IntentResult =>
        Boolean(result && result.status === "mapped" && result.scaffold),
    );
    const status: PageRegionComposition["status"] =
      mapped.length === region.intent_ids.length
        ? "mapped"
        : mapped.length === 0
          ? results.some((result) => result?.status === "error")
            ? "error"
            : "unmapped"
          : "partial";

    regionOrder.push({
      id: region.id,
      label: region.label,
      intent_ids: region.intent_ids,
      order: region.order,
      status,
      component_ids: mapped.flatMap((result) =>
        result.mappings.map((mapping) => mapping.component_id),
      ),
    });

    const children = region.intent_ids.map((intentId) => {
      const result = byIntent.get(intentId);
      if (!result || result.status !== "mapped" || !result.scaffold) {
        missing.add(intentId);
        return `        {/* ${intentId}: ${result?.status ?? "missing"} */}`;
      }
      const name = componentName(intentId);
      addImport(imports, importModule(handoff.page_import_prefix, fileBase(intentId)), name);
      return `        <${name} />`;
    });

    const specificRules = handoff.page_plan.responsive.filter(
      (rule) => rule.region_id === region.id,
    );
    const rules =
      specificRules.length > 0
        ? specificRules
        : handoff.page_plan.responsive.filter((rule) => !rule.region_id);
    const regionLibraries = mapped.flatMap((result) =>
      result.mappings.map((mapping) => mapping.library),
    );
    const mode = options.responsiveModeFor
      ? options.responsiveModeFor(regionLibraries)
      : fallbackMode;
    usedModes.add(mode);
    const shell = renderShell(region, rules, mode);
    if (shell.usesBox) {
      const boxModule = boxImport(mode);
      if (boxModule) addImport(imports, boxModule, "Box");
    }
    if (shell.css) css.push(shell.css);
    notes.push(...shell.notes);

    const collapse = rules.some((rule) => rule.strategy === "collapse");
    const collapseRule = rules.find((rule) => rule.strategy === "collapse");
    const disclosureClass = `page-disclosure-${safeClassName(region.id)}`;
    if (collapse) {
      const breakpoint = collapseRule?.breakpoint ?? "md";
      css.push(disclosureCss(disclosureClass, breakpoint));
      if (!notes.some((note) => note.startsWith('"collapse"'))) {
        notes.push(
          '"collapse" renders a checkbox/label disclosure: collapsed below its breakpoint, expanded at and above it. Keep or replace the label text when you adapt the page.',
        );
      }
    }

    sections.push(
      [
        ...(collapse
          ? [
              `      <input type="checkbox" id="${disclosureClass}-toggle" aria-controls="${disclosureClass}-content" className="page-disclosure-toggle ${disclosureClass}-toggle" />`,
              `      <label htmlFor="${disclosureClass}-toggle" className="page-disclosure-label ${disclosureClass}-label">${escapeText(region.label)}</label>`,
              `      <div id="${disclosureClass}-content" className="page-disclosure-content ${disclosureClass}-content">`,
            ]
          : []),
        `      <${shell.tag} id="${escapeAttribute(region.id)}" aria-labelledby="${escapeAttribute(region.id)}-heading"${shell.attributes}>`,
        `        <h2 id="${escapeAttribute(region.id)}-heading">${escapeText(region.label)}</h2>`,
        ...children,
        `      </${shell.tag}>`,
        ...(collapse ? ["      </div>"] : []),
      ].join("\n"),
    );
  }

  const navLinks = handoff.page_plan.nav_targets.map(
    (target) =>
      `            <a href="${escapeAttribute(target.target)}">${escapeText(target.label)}</a>`,
  );

  for (const stateComponent of Object.values(options.stateComponents ?? {})) {
    const names = imports.get(stateComponent.module) ?? new Set<string>();
    for (const name of stateComponent.names) names.add(name);
    imports.set(stateComponent.module, names);
  }

  const importSpecs: ImportSpec[] = [...imports.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([module, names]) => ({ module, names: [...names].sort() }));
  const cssFile: PageAsset[] =
    css.length > 0
      ? [{ filename: "page.css", language: "css", code: `${css.join("\n")}\n` }]
      : [];
  const importLines = [
    ...(cssFile.length > 0 ? ['import "./page.css";', ""] : []),
    ...importSpecs.map(
      (spec) => `import { ${spec.names.join(", ")} } from "${spec.module}";`,
    ),
  ];
  const providers = usedModes.size > 0 ? providerHints(usedModes) : [];

  const states = [...new Set(handoff.page_plan.required_states)];
  const hideStates = states.filter((state) =>
    ["loading", "empty", "error"].includes(state),
  );
  const stateAlias = states.length > 0
    ? [`type PageState = ${["ready", ...states].map((state) => `"${state}"`).join(" | ")};`, ""]
    : [];
  const pageSignature = states.length > 0
    ? '({ state = "ready" }: { state?: PageState })'
    : "()";
  const stateMessages = stateMessagesFor(states, options.stateComponents);
  const contentOpen = hideStates.length > 0
    ? [`      <div hidden={${hideStates.map((state) => `state === "${state}"`).join(" || ")}}>`]
    : [];
  const contentClose = hideStates.length > 0 ? ["      </div>"] : [];
  const mainOpen = hideStates.includes("loading")
    ? ['    <main aria-busy={state === "loading"}>']
    : ["    <main>"];

  const code = [
    ...importLines,
    "",
    ...stateAlias,
    `export default function Page${pageSignature} {`,
    "  return (",
    ...mainOpen,
    ...stateMessages,
    ...(navLinks.length > 0
      ? [
          "      <header>",
          '        <nav aria-label="Page navigation">',
          ...navLinks,
          "        </nav>",
          "      </header>",
        ]
      : []),
    ...contentOpen,
    ...sections,
    ...contentClose,
    "    </main>",
    "  );",
    "}",
    "",
  ].join("\n");

  notes.push(
    handoff.page_import_prefix
      ? `Page imports use the configured prefix "${handoff.page_import_prefix}"; write the intent scaffolds at that location.`
      : "Write this file next to the intent scaffolds and adjust relative imports if your project uses a different folder.",
    "The page shell uses semantic main/header/nav/section elements; replace them with the project's layout component only if it preserves the same landmarks.",
    ...(cssFile.length > 0
      ? ["Scoped page CSS is returned in page.css; import it from Page.tsx instead of inlining a <style> block."]
      : []),
    ...(providers.length > 0
      ? [
          `Page providers: wrap the page in ${providers.map((provider) => provider.component).join(", ")} when the app does not already provide them.`,
        ]
      : []),
    ...(usedModes.size > 1
      ? [
          `Mixed-library page: responsive modes are selected per region (${[...usedModes]
            .sort()
            .join(", ")}); keep each region's library provider in the page tree.`,
        ]
      : []),
  );

  return {
    filename: "Page.tsx",
    code,
    region_order: regionOrder,
    imports: importSpecs,
    missing_intents: [...missing].sort(),
    notes,
    files: cssFile,
    providers,
  };
}

function renderShell(
  region: RegionLike,
  rules: PageResponsiveBehavior[],
  mode: PageResponsiveMode,
): RegionShell {
  const hasCollapse = rules.some((rule) => rule.strategy === "collapse");
  const stylingRules = hasCollapse ? [] : rules;
  if (stylingRules.length === 0) {
    return { tag: "section", attributes: "", usesBox: false, css: "", notes: [] };
  }

  if (mode === "tailwind") {
    const classes = [...new Set(stylingRules.flatMap(tailwindClasses))];
    return {
      tag: "section",
      attributes: ` className="${classes.join(" ")}"`,
      usesBox: false,
      css: "",
      notes: [
        `Responsive rules were translated to Tailwind classes (${breakpointList(stylingRules)}).`,
      ],
    };
  }

  if (mode === "mui") {
    return {
      tag: "Box",
      attributes: ` component="section" sx={${renderJsxValue(muiSx(stylingRules))}}`,
      usesBox: true,
      css: "",
      notes: [`Responsive rules were translated to MUI sx breakpoints (${breakpointList(stylingRules)}).`],
    };
  }

  if (mode === "chakra") {
    return {
      tag: "Box",
      attributes: ` as="section" ${renderChakraAttributes(chakraProps(stylingRules))}`,
      usesBox: true,
      css: "",
      notes: [`Responsive rules were translated to Chakra responsive props (${breakpointList(stylingRules)}).`],
    };
  }

  const className = `page-region-${safeClassName(region.id).replace(/^region-/, "")}`;
  return {
    tag: mode === "mantine" ? "Box" : "section",
    attributes: `${mode === "mantine" ? ' component="section"' : ""} className="${className}"`,
    usesBox: mode === "mantine",
    css: scopedCss(className, stylingRules),
    notes: ["Responsive rules were translated to scoped CSS classes in Page.tsx."],
  };
}

function tailwindClasses(rule: PageResponsiveBehavior): string[] {
  const bp = rule.breakpoint ?? "md";
  switch (rule.strategy) {
    case "stack":
      return ["flex", "flex-col", "gap-4", `${bp}:flex-row`, `${bp}:items-start`];
    case "cards":
      return ["grid", "grid-cols-1", "gap-4", `${bp}:grid-cols-2`];
    case "scroll":
      return ["overflow-x-auto", `${bp}:overflow-visible`];
    case "hide":
      return ["hidden", `${bp}:block`];
    case "collapse":
      return [];
    case "reflow":
      return ["flex", "flex-wrap", "gap-4"];
  }
}

function muiSx(rules: PageResponsiveBehavior[]): Record<string, unknown> {
  const sx: Record<string, unknown> = {};
  for (const rule of rules) {
    const bp = rule.breakpoint ?? "md";
    switch (rule.strategy) {
      case "stack":
        sx.display = "flex";
        mergeResponsive(sx, "flexDirection", "column", "row", bp, "xs");
        sx.gap = 2;
        break;
      case "cards":
        sx.display = "grid";
        mergeResponsive(sx, "gridTemplateColumns", "minmax(0, 1fr)", "repeat(2, minmax(0, 1fr))", bp, "xs");
        sx.gap = 2;
        break;
      case "scroll":
        mergeResponsive(sx, "overflowX", "auto", "visible", bp, "xs");
        break;
      case "hide":
        mergeResponsive(sx, "display", "none", "block", bp, "xs");
        break;
      case "reflow":
        sx.display = "flex";
        sx.flexWrap = "wrap";
        sx.gap = 2;
        break;
    }
  }
  return sx;
}

type ChakraValue = string | number | Record<string, string>;

function chakraProps(rules: PageResponsiveBehavior[]): Record<string, ChakraValue> {
  const props: Record<string, ChakraValue> = {};
  for (const rule of rules) {
    const bp = rule.breakpoint ?? "md";
    switch (rule.strategy) {
      case "stack":
        props.display = "flex";
        mergeResponsive(props, "flexDirection", "column", "row", bp);
        props.gap = 4;
        break;
      case "cards":
        props.display = "grid";
        mergeResponsive(props, "gridTemplateColumns", "minmax(0, 1fr)", "repeat(2, minmax(0, 1fr))", bp);
        props.gap = 4;
        break;
      case "scroll":
        mergeResponsive(props, "overflowX", "auto", "visible", bp);
        break;
      case "hide":
        mergeResponsive(props, "display", "none", "block", bp);
        break;
      case "reflow":
        props.display = "flex";
        props.flexWrap = "wrap";
        props.gap = 4;
        break;
    }
  }
  return props;
}

function mergeResponsive(
  target: Record<string, unknown>,
  key: string,
  base: string,
  at: string,
  breakpoint: string,
  baseKey = "base",
): void {
  const existing = target[key];
  if (existing && typeof existing === "object" && !Array.isArray(existing)) {
    target[key] = { ...(existing as Record<string, string>), [breakpoint]: at };
    return;
  }
  target[key] = { [baseKey]: base, [breakpoint]: at };
}

function renderChakraAttributes(props: Record<string, ChakraValue>): string {
  return Object.entries(props)
    .map(([key, value]) => {
      if (typeof value === "string") return `${key}="${value}"`;
      if (typeof value === "number") return `${key}={${value}}`;
      return `${key}={${renderJsxValue(value)}}`;
    })
    .join(" ");
}

function renderJsxValue(value: unknown): string {
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") return String(value);
  if (Array.isArray(value)) return `[${value.map(renderJsxValue).join(", ")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value).map(([key, entry]) => {
      const property = /^[A-Za-z_$][\w$]*$/.test(key) ? key : JSON.stringify(key);
      return `${property}: ${renderJsxValue(entry)}`;
    });
    return `{ ${entries.join(", ")} }`;
  }
  return "undefined";
}

function scopedCss(className: string, rules: PageResponsiveBehavior[]): string {
  const base: string[] = [];
  const media = new Map<number, string[]>();
  for (const rule of rules) {
    const bp = breakpointPx(rule.breakpoint ?? "md");
    const declarations = media.get(bp) ?? [];
    switch (rule.strategy) {
      case "stack":
        base.push("display: flex;", "flex-direction: column;", "gap: 1rem;");
        declarations.push("flex-direction: row;", "align-items: flex-start;");
        break;
      case "cards":
        base.push("display: grid;", "grid-template-columns: minmax(0, 1fr);", "gap: 1rem;");
        declarations.push("grid-template-columns: repeat(2, minmax(0, 1fr));");
        break;
      case "scroll":
        base.push("overflow-x: auto;");
        declarations.push("overflow-x: visible;");
        break;
      case "hide":
        base.push("display: none;");
        declarations.push("display: block;");
        break;
      case "reflow":
        base.push("display: flex;", "flex-wrap: wrap;", "gap: 1rem;");
        break;
    }
    if (declarations.length > 0) media.set(bp, declarations);
  }
  const blocks = [`.${className} { ${[...new Set(base)].join(" ")} }`];
  for (const [bp, declarations] of [...media.entries()].sort(([a], [b]) => a - b)) {
    blocks.push(
      `@media (min-width: ${bp}px) { .${className} { ${[...new Set(declarations)].join(" ")} } }`,
    );
  }
  return blocks.join("\n");
}

function breakpointList(rules: PageResponsiveBehavior[]): string {
  return [...new Set(rules.map((rule) => rule.breakpoint ?? "md"))].join(", ");
}

function breakpointPx(breakpoint: string): number {
  const breakpoints: Record<string, number> = { sm: 640, md: 768, lg: 1024, xl: 1280 };
  return breakpoints[breakpoint] ?? 768;
}

function importModule(prefix: string | undefined, base: string): string {
  if (!prefix) return `./${base}`;
  const normalized = prefix.replace(/\/+$/, "");
  return normalized ? `${normalized}/${base}` : `./${base}`;
}

function providerHints(modes: Set<PageResponsiveMode>): PageProvider[] {
  const providers: PageProvider[] = [];
  for (const mode of [...modes].sort()) {
    if (mode === "mui") {
      providers.push({ library: "mui", module: "@mui/material/styles", component: "ThemeProvider" });
    }
    if (mode === "chakra") {
      providers.push({ library: "chakra", module: "@chakra-ui/react", component: "ChakraProvider" });
    }
    if (mode === "mantine") {
      providers.push({ library: "mantine", module: "@mantine/core", component: "MantineProvider" });
    }
  }
  return providers;
}

function boxImport(mode: PageResponsiveMode): string | undefined {
  if (mode === "mui") return "@mui/material";
  if (mode === "chakra") return "@chakra-ui/react";
  if (mode === "mantine") return "@mantine/core";
  return undefined;
}

function addImport(imports: Map<string, Set<string>>, module: string, name: string): void {
  const names = imports.get(module) ?? new Set<string>();
  names.add(name);
  imports.set(module, names);
}

function safeClassName(id: string): string {
  return id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "region";
}

function disclosureCss(className: string, breakpoint: string): string {
  const px = breakpointPx(breakpoint);
  return [
    `.${className}-toggle { position: absolute; width: 1px; height: 1px; opacity: 0; pointer-events: none; }`,
    `.${className}-label { display: inline-block; cursor: pointer; }`,
    `.${className}-content { display: none; }`,
    `.${className}-toggle:checked ~ .${className}-content { display: block; }`,
    `.${className}-toggle:focus-visible ~ .${className}-label { outline: 2px solid currentColor; outline-offset: 2px; }`,
    `@media (min-width: ${px}px) { .${className}-toggle { display: none; } .${className}-label { display: none; } .${className}-content { display: block; } }`,
  ].join("\n");
}

function stateMessagesFor(states: string[], stateComponents: Record<string, { tag: string; module: string; names: string[] }> = {}): string[] {
  const messages: string[] = [];

  const render = (state: string, fallback: string, label: string): string => {
    const component = stateComponents[state];
    if (!component) return fallback;
    return `      {state === "${state}" && <div role="status"><${component.tag} aria-label="${label}"/></div>}`;
  };
  if (states.includes("loading")) {
    messages.push(render("loading", '      {state === "loading" && <p role="status">Loading page…</p>}', "Loading page…"));
  }
  if (states.includes("empty")) {
    messages.push(render("empty", '      {state === "empty" && <p role="status">Nothing to show yet.</p>}', "Nothing to show yet."));
  }
  if (states.includes("error")) {
    messages.push(render("error", '      {state === "error" && <p role="alert">Could not load this page. Try again.</p>}', "Could not load this page. Try again."));
  }
  if (states.includes("disabled")) {
    messages.push(render("disabled", '      {state === "disabled" && <p role="status">This page is not available.</p>}', "This page is not available."));
  }
  return messages;
}

function componentName(intentId: string): string {
  const cleaned = intentId.replace(/[^a-zA-Z0-9]+/g, " ").trim();
  const pascal = cleaned
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
  return `Intent${pascal.replace(/^[^a-zA-Z]+/, "") || "Handoff"}`;
}

function fileBase(intentId: string): string {
  return intentId
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/[\r\n]+/g, " ");
}

function escapeText(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
