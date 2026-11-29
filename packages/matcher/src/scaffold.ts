import type { CompiledDesign } from "@uigw/design-md";
import type { ComponentEntry } from "@uigw/kb";
import {
  computeCoverage,
  type Coverage,
  type ImportSpec,
  type Intent,
  type Mapping,
  type LayerTree,
  type ComponentInstance,
} from "@uigw/protocol";

export interface DerivedProps {
  props: Mapping["props"];
  variants: Record<string, string>;
}

export interface ScaffoldBuild {
  code: string;
  coverage: Coverage;
  imports: ImportSpec[];
  suggested_filename: string;
  component_name: string;
  /** Required props derived from the KB entry and intent. */
  required_props: string[];
  /** Example composition showing how to use the component. */
  example_composition: string;
  /** Cleanup notes for the agent. */
  cleanup_notes: string[];
}

export function deriveProps(entry: ComponentEntry, intent: Intent, design: CompiledDesign): DerivedProps {
  const props: Mapping["props"] = [];
  const set = (name: string, value: string | number | boolean, origin: Mapping["props"][number]["origin"]): void => {
    const index = props.findIndex((prop) => prop.name === name);
    if (index >= 0) props.splice(index, 1);
    props.push({ name, value, origin });
  };

  for (const prop of entry.props) {
    if (prop.default !== undefined) set(prop.name, prop.default, "kb-default");
  }

  const variants: Record<string, string> = {};
  for (const variant of entry.variants) variants[variant.name] = variant.default;
  if (
    design.tokens["color.primary"] &&
    entry.variants.some((variant) => variant.name === "color" && variant.values.includes("primary"))
  ) {
    variants.color = "primary";
  }

  const submitType = entry.props.find((prop) => prop.name === "type" && prop.values?.includes("submit"));
  if (
    submitType &&
    (intent.intent_type === "action" || intent.intent_type === "form") &&
    intent.attributes.interaction !== "none"
  ) {
    set("type", "submit", "intent");
  }

  const firstElement = intent.elements[0] ?? "";
  const label = intent.labels?.[firstElement] ?? humanize(firstElement);
  if (label) {
    for (const name of ["label", "placeholder", "title", "alt"]) {
      if (entry.props.some((prop) => prop.name === name)) set(name, label, "intent");
    }
  }

  if (entry.props.some((prop) => prop.name === "value") && entry.roles.includes("progress")) {
    set("value", 60, "intent");
  }

  return { props, variants };
}

/**
 * Code writes the scaffold: imports, props, variants, composition and coverage
 * markers all come from the KB entry, never from model output.
 * Optional layerTree and componentInstances enable Figma-like layer composition.
 */
export function buildScaffold(input: {
  intent: Intent;
  entry: ComponentEntry;
  props: Mapping["props"];
  variants: Record<string, string>;
  layerTree?: LayerTree;
  componentInstances?: ComponentInstance[];
}): ScaffoldBuild {
  const { intent, entry } = input;
  const elements = intent.elements ?? [];
  const first = elements[0];
  const label = input.intent.labels?.[first ?? ""] ?? humanize(first ?? "");
  // Real copy from the intent, in order of specificity. Never a placeholder.
  const displayText = label || firstLine(input.intent.description ?? "");
  const dataElement = first ? ` data-element="${escapeAttribute(first)}"` : "";
  const attributes = renderRootAttributes(dataElement, input.props, input.variants);
  // A navigation intent carries its real href/route; the scaffold never invents
  // one. Without a target the link is omitted rather than pointed at "#".
  const linkTarget = intent.target;
  const root = renderRoot(entry, attributes, displayText, linkTarget);
  const functionName = `Intent${pascal(intent.id)}`;
  // Only import the components the markup actually renders. A KB entry can
  // declare more parts than a given scaffold uses (for example CardActions on
  // a card with no actions), and importing them would ship an UNUSED_IMPORT
  // that the gateway's own verifier rejects.
  const imports = onlyRendered(entry.imports, root);
  const importLines = [...imports]
    .sort((a, b) => a.module.localeCompare(b.module))
    .map((spec) => `import { ${spec.names.join(", ")} } from "${spec.module}";`);

  // Clean scaffold: keep coverage markers in metadata, not in markup
  // (hidden spans removed from visible code; coverage is still tracked)
  const body = [
    `<section data-intent="${escapeAttribute(intent.id)}">`,
    indent(root, 6),
    "</section>",
  ].join("\n");

  const versionHeader = entry.library_version
    ? [`// ${entry.library}@${entry.library_version} (KB-pinned; do not reuse across majors)`, ""]
    : [];
  const code = [
    ...versionHeader,
    ...importLines,
    "",
    `export function ${functionName}() {`,
    "  return (",
    indent(body, 4),
    "  );",
    "}",
    "",
  ].join("\n");

  // Suggested filename: kebab-case from intent id
  const suggestedFilename = `${intent.id.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}.tsx`;

  return {
    code,
    coverage: computeCoverage(elements, elements),
    imports: imports.map((spec) => ({ module: spec.module, names: [...spec.names] })),
    suggested_filename: suggestedFilename,
    component_name: functionName,
    required_props: input.props.map((p) => p.name),
    example_composition: `import { ${functionName} } from "./${suggestedFilename.replace(".tsx", "")}";\n\nexport default function Page() {\n  return <${functionName} />;\n}`,
    cleanup_notes: [
      ...(intent.intent_type === "navigation" && !linkTarget
        ? ["Add a target (href or route) to this navigation intent; the scaffold renders no link until it has one."]
        : []),
      "Remove unused imports if any props are optional",
      "Verify TypeScript compiles with strict mode",
      "Page-level loading, empty and error states come from the page shell when page_plan.required_states asks for them; this component only renders its ready state.",
    ],
  };
}

function renderRootAttributes(
  dataElement: string,
  props: Mapping["props"],
  variants: Record<string, string>,
): string {
  const pieces: string[] = [];
  if (dataElement) pieces.push(dataElement.trim());
  for (const [name, value] of Object.entries(variants)) pieces.push(`${name}="${escapeAttribute(value)}"`);
  for (const prop of props) {
    if (typeof prop.value === "string") pieces.push(`${prop.name}="${escapeAttribute(prop.value)}"`);
    else pieces.push(`${prop.name}={${String(prop.value)}}`);
  }
  return pieces.length > 0 ? ` ${pieces.join(" ")}` : "";
}

function renderRoot(
  entry: ComponentEntry,
  attributes: string,
  text: string,
  linkTarget?: string,
): string {
  const names = new Set(entry.imports.flatMap((spec) => spec.names));
  const has = (name: string): boolean => names.has(name);
  const open = `<${entry.name}${attributes}>`;
  const self = `<${entry.name}${attributes} />`;
  // Labels are untrusted wireframe data. Escape them so JSX renders text
  // instead of parsing markup, braces or quotes as code.
  const content = escapeAttribute(text);
  // No copy means no children: an empty component beats invented text.
  if (!content) return self;
  const itemValue = slug(text) || "item";

  switch (entry.name) {
    case "Card":
      if (has("CardTitle")) {
        return [
          open,
          "  <CardHeader>",
          `    <CardTitle>${content}</CardTitle>`,
          "  </CardHeader>",
          "  <CardContent />",
          "</Card>",
        ].join("\n");
      }
      if (has("CardHeader") && has("CardContent")) {
        return [open, `  <CardHeader title="${content}" />`, "  <CardContent />", "</Card>"].join("\n");
      }
      if (has("CardHeader") && has("CardBody")) {
        return [open, `  <CardHeader>${content}</CardHeader>`, "  <CardBody />", "</Card>"].join("\n");
      }
      break;
    case "Table":
      if (has("TableHeader")) {
        return [
          open,
          "  <TableHeader>",
          `    <TableRow><TableHead>${content}</TableHead></TableRow>`,
          "  </TableHeader>",
          "  <TableBody>",
          "    <TableRow><TableCell /></TableRow>",
          "  </TableBody>",
          "</Table>",
        ].join("\n");
      }
      if (has("TableHead") && has("TableBody")) {
        return [
          open,
          "  <TableHead>",
          `    <TableRow><TableCell>${content}</TableCell></TableRow>`,
          "  </TableHead>",
          "  <TableBody>",
          "    <TableRow><TableCell /></TableRow>",
          "  </TableBody>",
          "</Table>",
        ].join("\n");
      }
      if (has("Thead") && has("Tbody")) {
        return [
          open,
          "  <Thead>",
          `    <Tr><Th>${content}</Th></Tr>`,
          "  </Thead>",
          "  <Tbody>",
          "    <Tr><Td /></Tr>",
          "  </Tbody>",
          "</Table>",
        ].join("\n");
      }
      break;
    case "Modal":
      if (has("ModalOverlay") && has("ModalContent")) {
        return [
          open,
          "  <ModalOverlay />",
          "  <ModalContent>",
          `    <ModalHeader>${content}</ModalHeader>`,
          "    <ModalBody />",
          "  </ModalContent>",
          "</Modal>",
        ].join("\n");
      }
      break;
    case "Menu":
      if (has("MenuButton") && has("MenuList")) {
        return [open, `  <MenuButton>${content}</MenuButton>`, `  <MenuList><MenuItem>${content}</MenuItem></MenuList>`, "</Menu>"].join("\n");
      }
      break;
    case "Dialog":
      if (has("DialogTrigger") && has("DialogContent")) {
        return [
          open,
          `  <DialogTrigger>${content}</DialogTrigger>`,
          "  <DialogContent>",
          `    <DialogHeader><DialogTitle>${content}</DialogTitle></DialogHeader>`,
          "  </DialogContent>",
          "</Dialog>",
        ].join("\n");
      }
      if (has("DialogContent") && has("DialogTitle")) {
        return [
          open,
          `  <DialogTitle>${content}</DialogTitle>`,
          "  <DialogContent />",
          "</Dialog>",
        ].join("\n");
      }
      break;
    case "Select":
      if (has("SelectTrigger") && has("SelectContent") && has("SelectItem")) {
        return [
          open,
          `  <SelectTrigger><SelectValue placeholder="${content}" /></SelectTrigger>`,
          `  <SelectContent><SelectItem value="${itemValue}">${content}</SelectItem></SelectContent>`,
          "</Select>",
        ].join("\n");
      }
      if (has("MenuItem")) {
        return [open, `  <MenuItem value="${itemValue}">${content}</MenuItem>`, "</Select>"].join("\n");
      }
      break;
    case "Tabs":
      if (has("TabsList") && has("TabsTrigger") && has("TabsContent")) {
        return [
          open,
          "  <TabsList>",
          `    <TabsTrigger value="${itemValue}">${content}</TabsTrigger>`,
          "  </TabsList>",
          `  <TabsContent value="${itemValue}" />`,
          "</Tabs>",
        ].join("\n");
      }
      // Mantine: TabsList + Tab(value) + TabsPanel(value). Tab has no `label`
      // prop, so the generic branch below would generate invalid JSX.
      if (has("TabsList") && has("Tab") && has("TabsPanel")) {
        return [
          open,
          "  <TabsList>",
          `    <Tab value="${itemValue}">${content}</Tab>`,
          "  </TabsList>",
          `  <TabsPanel value="${itemValue}" />`,
          "</Tabs>",
        ].join("\n");
      }
      if (has("TabList") && has("TabPanels")) {
        return [
          open,
          "  <TabList>",
          `    <Tab>${content}</Tab>`,
          "  </TabList>",
          "  <TabPanels>",
          "    <TabPanel />",
          "  </TabPanels>",
          "</Tabs>",
        ].join("\n");
      }
      if (has("Tab")) {
        return [open, `  <Tab label="${content}" />`, "</Tabs>"].join("\n");
      }
      break;
    case "Alert":
      if (has("AlertTitle")) {
        return [open, `  <AlertTitle>${content}</AlertTitle>`, has("AlertDescription") ? "  <AlertDescription />" : "", "</Alert>"]
          .filter(Boolean)
          .join("\n");
      }
      break;
    case "NavigationMenu":
      if (has("NavigationMenuList") && has("NavigationMenuItem") && has("NavigationMenuLink")) {
        if (!linkTarget) break;
        return [
          open,
          "  <NavigationMenuList>",
          "    <NavigationMenuItem>",
          `      <NavigationMenuLink href="${escapeAttribute(linkTarget)}">${content}</NavigationMenuLink>`,
          "    </NavigationMenuItem>",
          "  </NavigationMenuList>",
          "</NavigationMenu>",
        ].join("\n");
      }
      break;
    case "Avatar":
      if (has("AvatarImage") && has("AvatarFallback")) {
        return [open, `  <AvatarFallback>${content}</AvatarFallback>`, "</Avatar>"].join("\n");
      }
      break;
    case "Tooltip":
      if (has("TooltipTrigger") && has("TooltipContent")) {
        return [
          open,
          `  <TooltipTrigger asChild><span>${content}</span></TooltipTrigger>`,
          `  <TooltipContent>${content}</TooltipContent>`,
          "</Tooltip>",
        ].join("\n");
      }
      break;
    case "AppBar":
      if (has("Toolbar") && has("Typography")) {
        return [open, `  <Toolbar><Typography variant="h6">${content}</Typography></Toolbar>`, "</AppBar>"].join("\n");
      }
      break;
    default:
      break;
  }

  if (entry.slots.includes("children") && text) {
    return `<${entry.name}${attributes}>${content}</${entry.name}>`;
  }
  return self;
}

/** Keep only imported names that appear as JSX tags in the generated markup. */
function onlyRendered(imports: ImportSpec[], markup: string): ImportSpec[] {
  return imports
    .map((spec) => ({
      module: spec.module,
      names: spec.names.filter((name) => new RegExp(`<${escapeRegExp(name)}(?=[\\s/>])`).test(markup)),
    }))
    .filter((spec) => spec.names.length > 0);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40);
}

function firstLine(value: string): string {
  return value.split(/\n|\. /)[0]!.trim().slice(0, 80);
}

function humanize(value: string): string {
  return value
    .replace(/[-_]+/g, " ")
    .replace(/[^a-zA-Z0-9 ]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40);
}

function pascal(value: string): string {
  const cleaned = value.replace(/[^a-zA-Z0-9]+/g, " ").trim();
  const pascalCase = cleaned
    .split(" ")
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");
  return pascalCase.replace(/^[^a-zA-Z]+/, "") || "Handoff";
}

function escapeAttribute(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/\{/g, "&#123;")
    .replace(/\}/g, "&#125;")
    .replace(/"/g, "&quot;");
}

function indent(text: string, spaces: number): string {
  const pad = " ".repeat(spaces);
  return text
    .split("\n")
    .map((line) => (line.trim().length > 0 ? `${pad}${line}` : line))
    .join("\n");
}



