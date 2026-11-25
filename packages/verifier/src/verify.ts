import type { CompiledDesign } from "@uigw/design-md";
import { entryAttributeNames, variantValues, type ComponentEntry, type KnowledgeBase } from "@uigw/kb";
import type {
  Coverage,
  Intent,
  Mapping,
  VerificationCheck,
  VerificationReport,
} from "@uigw/protocol";
import { isHtmlTag, parseScaffold, type ParsedScaffold } from "./ast";
import { computeCoverage } from "./coverage";
import { lintScaffold } from "./lint";
import { runRenderAxeSync, type RenderAxeOptions } from "./render-axe";

export interface VerifyScaffoldInput {
  code: string;
  entry: ComponentEntry;
  mapping: Mapping;
  intent: Intent;
  design: CompiledDesign;
  kb: KnowledgeBase;
  adapter_checks?: VerificationCheck[];
  /** Options for the optional render + axe check (Phase 8). */
  renderAxeOptions?: RenderAxeOptions;
}

export interface VerifyScaffoldResult {
  passed: boolean;
  report: VerificationReport;
  coverage: Coverage;
  parsed: ParsedScaffold;
  failures: string[];
}

/**
 * Deterministic verification of a scaffold. Every check is code, never model
 * opinion: the schema, KB existence, import roots, AST props and variants,
 * Design MD lint rules, and two-way coverage.
 */
export function verifyScaffold(input: VerifyScaffoldInput): VerifyScaffoldResult {
  const parsed = parseScaffold(input.code);
  const coverage = computeCoverage(input.intent.elements ?? [], parsed.data_elements);
  const checks: VerificationCheck[] = [];

  checks.push({
    name: "schema",
    passed: parsed.ok && parsed.export_count > 0 && parsed.jsx.length > 0,
    detail: parsed.ok
      ? `parsed ${parsed.jsx.length} JSX element(s), ${parsed.export_count} export(s)`
      : `syntax errors: ${parsed.syntax_errors.join("; ")}`,
  });

  const libraryEntries = input.kb.libraryEntries(input.entry.library);
  const kbEntry = input.kb.get(input.entry.component_id);
  const mappingImportProblems: string[] = [];
  if (!kbEntry) mappingImportProblems.push(`component ${input.entry.component_id} is not in the KB`);
  if (input.mapping.component_id !== input.entry.component_id) {
    mappingImportProblems.push("mapping component does not match the selected KB entry");
  }
  for (const spec of input.mapping.imports) {
    const declared = input.entry.imports.some(
      (candidate) => candidate.module === spec.module && spec.names.every((name) => candidate.names.includes(name)),
    );
    if (!declared) mappingImportProblems.push(`mapping import ${spec.module} does not match the KB entry`);
  }
  checks.push({
    name: "kb_existence",
    passed: mappingImportProblems.length === 0,
    detail: mappingImportProblems.length === 0 ? "mapping resolves to a KB entry" : mappingImportProblems.join("; "),
  });

  const allowedModules = new Set(input.kb.allowedModules(input.entry.library));
  const moduleNames = new Map<string, Set<string>>();
  for (const entry of libraryEntries) {
    for (const spec of entry.imports) {
      const names = moduleNames.get(spec.module) ?? new Set<string>();
      for (const name of spec.names) names.add(name);
      moduleNames.set(spec.module, names);
    }
  }

  const importProblems: string[] = [];
  for (const spec of parsed.imports) {
    if (!allowedModules.has(spec.module)) {
      importProblems.push(`"${spec.module}" is not a KB module for ${input.entry.library}`);
      continue;
    }
    const names = moduleNames.get(spec.module);
    for (const name of spec.names) {
      if (!names?.has(name)) importProblems.push(`"${name}" is not exported by "${spec.module}" in the KB`);
    }
    if (spec.default && !names?.has(spec.default)) {
      importProblems.push(`default import "${spec.default}" is not in the KB for "${spec.module}"`);
    }
  }
  checks.push({
    name: "imports",
    passed: importProblems.length === 0,
    detail: importProblems.length === 0 ? "all imports resolve to the pinned KB surface" : importProblems.join("; "),
  });

  const entryByName = new Map(libraryEntries.map((entry) => [entry.name, entry]));
  const partByName = new Map(
    libraryEntries.flatMap((entry) => entry.parts.map((part) => [part.name, part] as const)),
  );
  const propProblems: string[] = [];
  for (const node of parsed.jsx) {
    const matched = entryByName.get(node.tag);
    if (matched) {
      const allowed = entryAttributeNames(matched);
      for (const attribute of node.attributes) {
        if (attribute.name === "key" || attribute.name.startsWith("data-") || attribute.name.startsWith("aria-")) {
          continue;
        }
        if (!allowed.has(attribute.name)) {
          propProblems.push(`<${node.tag}> has prop "${attribute.name}", which is not in the KB`);
          continue;
        }
        const allowedValues = variantValues(matched, attribute.name);
        if (
          allowedValues &&
          typeof attribute.value === "string" &&
          !allowedValues.includes(attribute.value)
        ) {
          propProblems.push(
            `<${node.tag}> ${attribute.name}="${attribute.value}" is not one of ${allowedValues.join(", ")}`,
          );
        }
      }
    } else if (parsed.imported_components.includes(node.tag)) {
      const part = partByName.get(node.tag);
      if (!part) {
        propProblems.push(`<${node.tag}> is imported but the KB has no prop metadata for it`);
        continue;
      }
      const partProps = new Map(part.props.map((prop) => [prop.name, prop]));
      for (const attribute of node.attributes) {
        if (attribute.name === "key" || attribute.name.startsWith("data-") || attribute.name.startsWith("aria-")) {
          continue;
        }
        const prop = partProps.get(attribute.name);
        if (!prop) {
          propProblems.push(`composition part <${node.tag}> has prop "${attribute.name}", which is not in the KB`);
          continue;
        }
        if (prop.values && typeof attribute.value === "string" && !prop.values.includes(attribute.value)) {
          propProblems.push(
            `<${node.tag}> ${attribute.name}="${attribute.value}" is not one of ${prop.values.join(", ")}`,
          );
        }
      }
    } else if (!isHtmlTag(node.tag)) {
      propProblems.push(`<${node.tag}> is not imported from the KB`);
    }
  }
  checks.push({
    name: "prop_ast",
    passed: propProblems.length === 0,
    detail: propProblems.length === 0 ? "props and variants match the KB" : propProblems.join("; "),
  });

  const violations = lintScaffold({
    code: input.code,
    design: input.design,
    kb: input.kb,
    parsed,
  });
  checks.push({
    name: "constraints",
    passed: violations.length === 0,
    detail: violations.length === 0 ? "no Design MD violations" : violations.map((v) => v.detail).join("; "),
  });

  checks.push({
    name: "coverage",
    passed: coverage.missing_in_scaffold.length === 0 && coverage.extra_in_scaffold.length === 0,
    detail:
      coverage.missing_in_scaffold.length === 0 && coverage.extra_in_scaffold.length === 0
        ? "intent elements and scaffold elements match in both directions"
        : `missing: [${coverage.missing_in_scaffold.join(", ")}] extra: [${coverage.extra_in_scaffold.join(", ")}]`,
  });

  for (const check of input.adapter_checks ?? []) checks.push(check);

  if (input.renderAxeOptions !== undefined) {
    const axeResult = runRenderAxeSync(input.code, input.renderAxeOptions);
    checks.push(axeResult.check);
  }

  return {
    passed: checks.every((check) => check.passed),
    coverage,
    parsed,
    failures: checks.filter((check) => !check.passed).map((check) => `${check.name}: ${check.detail ?? ""}`),
    report: {
      level: input.entry.verification_level,
      checks,
      compiled: null,
    },
  };
}

export function withCompilation(report: VerificationReport, compiled: boolean | null, detail: string): VerificationReport {
  return {
    ...report,
    compiled,
    checks: [
      ...report.checks,
      {
        name: "compile",
        passed: compiled !== false,
        detail: compiled === null ? `compile check unavailable: ${detail}` : detail,
      },
    ],
  };
}
