import type { CompiledDesign } from "@uigw/design-md";
import type { ComponentEntry, KnowledgeBase } from "@uigw/kb";
import type { ProjectProfile } from "@uigw/protocol";
import type { LibraryAdapter } from "./types";

export interface ConformanceCheck {
  name: string;
  passed: boolean;
  detail: string;
}

export interface ConformanceReport {
  adapter: string;
  passed: boolean;
  checks: ConformanceCheck[];
}

export interface ConformanceInput {
  kb: KnowledgeBase;
  design: CompiledDesign;
  profile: ProjectProfile;
}

/**
 * One suite, every adapter. If a second library needs an interface change to
 * pass this, the interface changes before more adapters are added.
 */
export function runConformance(adapter: LibraryAdapter, input: ConformanceInput): ConformanceReport {
  const checks: ConformanceCheck[] = [];
  const library = adapter.capabilities.library;
  const entries = input.kb.libraryEntries(library);

  checks.push({
    name: "capabilities_declared",
    passed:
      Boolean(adapter.capabilities.id) &&
      Boolean(library) &&
      adapter.capabilities.frameworks.length > 0 &&
      adapter.capabilities.styling.length > 0 &&
      ["A", "B", "C", "D"].includes(adapter.capabilities.tier),
    detail: `id=${adapter.capabilities.id} library=${library} tier=${adapter.capabilities.tier}`,
  });

  const detection = adapter.detect(input.profile);
  const expectedInstalled =
    library === "local"
      ? input.profile.local_components.value.length > 0
      : input.profile.libraries.value.some((found) => found.id === library);
  checks.push({
    name: "detect_contract",
    passed:
      typeof detection.installed === "boolean" &&
      detection.confidence >= 0 &&
      detection.confidence <= 1 &&
      Array.isArray(detection.usage) &&
      detection.installed === expectedInstalled,
    detail: `installed=${detection.installed} confidence=${detection.confidence}`,
  });

  const sources = adapter.ingest({ profile: input.profile });
  checks.push({
    name: "ingest_manifest",
    passed:
      sources.length > 0 &&
      sources.every((source) => source.manifest.library === library && source.manifest.entries.length > 0),
    detail: `${sources.length} source(s) ingested`,
  });

  checks.push({
    name: "kb_entries_present",
    passed: entries.length > 0,
    detail: `${entries.length} entries for ${library}`,
  });

  const modules = new Set(input.kb.allowedModules(library));
  const importProblems = entries.filter(
    (entry) =>
      entry.imports.some((spec) => !modules.has(spec.module)) ||
      !entry.imports.some(
        (spec) =>
          spec.names.includes(entry.name.split(".")[0]) || spec.names.includes("default"),
      ),
  );
  checks.push({
    name: "entries_importable",
    passed: importProblems.length === 0,
    detail:
      importProblems.length === 0
        ? "every entry imports the component it declares"
        : importProblems.map((entry) => entry.component_id).join(", "),
  });

  const mapping = adapter.tokenMap(input.design);
  const tokenCheck = adapter.capabilities.token_mapping
    ? Object.keys(input.design.tokens).length === 0 || Object.keys(mapping.tokens).length > 0
    : mapping.strategy === "project-tokens";
  checks.push({
    name: "token_map_contract",
    passed: tokenCheck && mapping.library === library,
    detail: `strategy=${mapping.strategy} mapped=${Object.keys(mapping.tokens).length}`,
  });

  const rules = adapter.scaffoldRules();
  checks.push({
    name: "scaffold_rules_contract",
    passed: rules.import_style === "named" && rules.wrapper === "section" && typeof rules.allow_children === "boolean",
    detail: `${rules.import_style} imports, ${rules.wrapper} wrapper`,
  });

  const first = entries[0];
  const accepted = first ? verifySample(adapter, input.kb, input.design, first) : false;
  checks.push({
    name: "verifier_accepts_own_scaffold",
    passed: accepted,
    detail: accepted ? "adapter verifier accepts a KB-built scaffold" : "adapter verifier rejected its own scaffold",
  });

  const rejected = verifyForeign(adapter, modules, input.design);
  checks.push({
    name: "verifier_rejects_foreign_import",
    passed: rejected,
    detail: rejected ? "foreign import rejected" : "adapter verifier accepted a foreign import",
  });

  return {
    adapter: adapter.capabilities.id,
    passed: checks.every((check) => check.passed),
    checks,
  };
}

function verifySample(
  adapter: LibraryAdapter,
  kb: KnowledgeBase,
  design: CompiledDesign,
  entry: ComponentEntry,
): boolean {
  const imports = entry.imports
    .map((spec) => {
      if (spec.names.includes("default")) {
        return `import ${entry.name} from "${spec.module}";`;
      }
      return `import { ${spec.names.join(", ")} } from "${spec.module}";`;
    })
    .join("\n");
  const code = [
    imports,
    `export function Generated() {\n  return <${entry.name} />;\n}`,
  ].join("\n");
  const result = adapter.verify({
    code,
    entries: [entry],
    allowed_modules: kb.allowedModules(entry.library),
    design,
  });
  return result.checks.length > 0 && result.checks.every((check) => check.passed);
}

function verifyForeign(adapter: LibraryAdapter, modules: Set<string>, design: CompiledDesign): boolean {
  const code = 'import { Button } from "left-pad";\nexport function Demo() {\n  return <Button />;\n}\n';
  const result = adapter.verify({
    code,
    entries: [],
    allowed_modules: [...modules],
    design,
  });
  return result.checks.length > 0 && result.checks.some((check) => !check.passed);
}
