#!/usr/bin/env tsx
/**
 * Generate KB snapshots from published .d.ts files.
 *
 * Hand-written manifests keep roles, intent types and a11y notes; this script
 * derives the exported component surface and prop names from the installed
 * library types, so a library release produces a reviewable diff instead of
 * silent drift. `--check` exits non-zero when the checked-in snapshots differ.
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import ts from "typescript";
import { createDefaultAdapters } from "../packages/adapters/src/index";
import type { ComponentEntry } from "../packages/kb/src/index";

interface SnapshotEntry {
  component_id: string;
  name: string;
  matched: boolean;
  exports: string[];
  props: string[];
  required_props: string[];
}

interface Snapshot {
  library: string;
  package_name: string;
  types_loaded: boolean;
  entries: SnapshotEntry[];
  unmatched: string[];
}

const outDir = join(process.cwd(), "evals", "fixtures", "kb-generated");
const check = process.argv.includes("--check");
const require = createRequire(join(process.cwd(), "package.json"));

const snapshots: Snapshot[] = [];
for (const adapter of createDefaultAdapters()) {
  const library = adapter.capabilities.library;
  if (library === "local") continue;
  const sources = adapter.ingest({});
  const entries = sources.flatMap((source) => source.manifest.entries as ComponentEntry[]);
  const packageName = adapter.capabilities.package_name ?? sources[0]?.manifest.package_name ?? "";
  const types = packageName ? loadTypes(packageName) : undefined;
  const snapshot: Snapshot = {
    library,
    package_name: packageName,
    // Deliberately no timestamp: the snapshot must be byte-stable so the
    // nightly job only opens a PR when the actual surface changed.
    types_loaded: Boolean(types),
    entries: [],
    unmatched: [],
  };
  for (const entry of entries) {
    const name = entry.name;
    const found = types ? findExport(types, name) : undefined;
    snapshot.entries.push({
      component_id: entry.component_id,
      name,
      matched: Boolean(found),
      exports: found?.exports ?? [],
      props: found?.props.map((prop) => prop.name) ?? [],
      required_props: found?.props.filter((prop) => !prop.optional).map((prop) => prop.name) ?? [],
    });
    if (types && !found) snapshot.unmatched.push(entry.component_id);
  }
  snapshots.push(snapshot);
}

mkdirSync(outDir, { recursive: true });
let drifted = 0;
for (const snapshot of snapshots) {
  const path = join(outDir, `${snapshot.library}.json`);
  const next = `${JSON.stringify(snapshot, null, 2)}\n`;
  const previous = existsSync(path) ? readFileSync(path, "utf8") : undefined;
  if (previous !== next) {
    drifted += 1;
    if (!check) writeFileSync(path, next, "utf8");
  }
  const missingTypes = snapshot.types_loaded ? 0 : 1;
  process.stderr.write(
    `${snapshot.library}: ${snapshot.entries.length} entries, ${snapshot.unmatched.length} unmatched, types ${snapshot.types_loaded ? "loaded" : "missing"}${missingTypes && snapshot.package_name ? ` (${snapshot.package_name})` : ""}\n`,
  );
}

const report = {
  generated_at: new Date().toISOString(),
  check,
  drifted,
  libraries: snapshots.map((snapshot) => ({
    library: snapshot.library,
    entries: snapshot.entries.length,
    matched: snapshot.entries.filter((entry) => entry.matched).length,
    unmatched: snapshot.unmatched,
    types_loaded: snapshot.types_loaded,
  })),
};
mkdirSync(join(process.cwd(), ".tmp"), { recursive: true });
writeFileSync(join(process.cwd(), ".tmp", "kb-generation-report.json"), `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
if (check && drifted > 0) process.exit(1);

interface TypesIndex {
  exports: Map<string, ts.Node>;
  props: Map<string, Array<{ name: string; optional: boolean }>>;
  files: string[];
}

function loadTypes(packageName: string): TypesIndex | undefined {
  let entry: string | undefined;
  try {
    const manifestPath = require.resolve(`${packageName}/package.json`);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as {
      types?: string;
      typings?: string;
      main?: string;
      exports?: unknown;
    };
    const root = dirname(manifestPath);
    const candidate = manifest.types ?? manifest.typings ?? manifest.main ?? "index.d.ts";
    entry = join(root, candidate.replace(/\.js$/, ".d.ts"));
    if (!existsSync(entry)) entry = findDeclaration(root);
  } catch {
    return undefined;
  }
  if (!entry) return undefined;
  const root = packageName.startsWith("@") ? join(entry, "..", "..", "..") : join(entry, "..", "..");
  const files = collectDts(root, 400);
  const program = ts.createProgram(files, {
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    types: [],
  });
  const checker = program.getTypeChecker();
  const exportsMap = new Map<string, ts.Node>();
  const props = new Map<string, Array<{ name: string; optional: boolean }>>();
  for (const file of program.getSourceFiles()) {
    if (file.isDeclarationFile === false) continue;
    const moduleSymbol = checker.getSymbolAtLocation(file);
    if (!moduleSymbol) continue;
    for (const symbol of checker.getExportsOfModule(moduleSymbol)) {
      const name = symbol.getName();
      const declaration = symbol.valueDeclaration ?? symbol.declarations?.[0];
      if (declaration) exportsMap.set(name, declaration);
      const type = checker.getTypeOfSymbolAtLocation(symbol, declaration ?? file);
      // Prefer the component's props parameter over React statics such as
      // displayName/propTypes. Function and class components both expose a
      // construct/call signature whose first parameter is the props object.
      const signature = type.getCallSignatures()[0] ?? type.getConstructSignatures()[0];
      const propsType = signature?.getParameters()[0]
        ? checker.getTypeOfSymbolAtLocation(signature.getParameters()[0]!, declaration ?? file)
        : undefined;
      const memberSource = propsType ? propsType.getProperties() : type.getProperties();
      const names = memberSource.map((property) => ({
        name: property.getName(),
        optional: Boolean(property.flags & ts.SymbolFlags.Optional),
      }));
      if (names.length > 0) props.set(name, names);
    }
  }
  return { exports: exportsMap, props, files };
}

function findExport(index: TypesIndex, name: string): { exports: string[]; props: Array<{ name: string; optional: boolean }> } | undefined {
  if (index.exports.has(name)) {
    return { exports: [name], props: index.props.get(name) ?? index.props.get(`${name}Props`) ?? [] };
  }
  const prefixed = [...index.exports.keys()].filter((key) => key.endsWith(name));
  if (prefixed.length > 0) {
    return {
      exports: prefixed,
      props: prefixed.flatMap((key) => index.props.get(key) ?? []),
    };
  }
  return undefined;
}

function collectDts(root: string, limit: number): string[] {
  const found: string[] = [];
  const walk = (dir: string, depth: number): void => {
    if (found.length >= limit || depth > 5) return;
    let entries: string[];
    try {
      entries = readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (found.length >= limit) return;
      if (entry === "node_modules") continue;
      const path = join(dir, entry);
      try {
        const stat = ts.sys.directoryExists(path);
        if (stat) walk(path, depth + 1);
        else if (entry.endsWith(".d.ts")) found.push(path);
      } catch {
        // ignore
      }
    }
  };
  walk(root, 0);
  return found;
}

function findDeclaration(root: string): string | undefined {
  for (const candidate of ["index.d.ts", join("dist", "index.d.ts"), join("types", "index.d.ts")]) {
    const path = join(root, candidate);
    if (existsSync(path)) return path;
  }
  return undefined;
}
