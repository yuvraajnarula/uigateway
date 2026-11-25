import { readdirSync, existsSync, statSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createHash } from "node:crypto";
import type { KnowledgeBase } from "./kb";
import type { ComponentEntry, PropDefinition } from "./entry";

export interface TelemetryRecord {
  timestamp: string;
  projectRoot: string;
  framework: string;
  stylingSystems: string[];
  libraries: Array<{ id: string; version?: string }>;
  localComponents: Array<{ name: string; file: string; importPath: string }>;
  componentUsage: ComponentUsage[];
}

export interface ComponentUsage {
  componentId: string;
  library: string;
  importPath: string;
  usageCount: number;
  files: string[];
  propsUsed: Record<string, string[]>;
}

/**
 * Scan a project for component usage and generate telemetry.
 * This helps detect drift between actual usage and KB entries.
 */
export async function scanProjectTelemetry(
  projectRoot: string,
  kb: KnowledgeBase,
): Promise<TelemetryRecord> {
  const tsFiles = findTsFiles(projectRoot);

  const componentUsage = new Map<string, ComponentUsage>();
  const importPaths = new Map<string, string>();

  // Build import path map from KB
  for (const entry of kb.allEntries()) {
    for (const spec of entry.imports) {
      for (const name of spec.names) {
        importPaths.set(`${spec.module}/${name}`, entry.component_id);
      }
    }
  }

  for (const file of tsFiles) {
    const text = readFileSync(file, "utf8");
    const imports = extractImports(text);
    
    for (const imp of imports) {
      const key = `${imp.module}/${imp.names.join(",")}`;
      const componentId = importPaths.get(key);
      if (componentId) {
        const existing = componentUsage.get(componentId) || {
          componentId,
          library: componentId.split("/")[0],
          importPath: imp.module,
          usageCount: 0,
          files: [],
          propsUsed: {},
        };
        existing.usageCount++;
        if (!existing.files.includes(file)) existing.files.push(file);
        componentUsage.set(componentId, existing);
      }
    }

    // Also check JSX usage for local components
    const jsxUsage = extractJsxUsage(text, file);
    for (const usage of jsxUsage) {
      const localEntry = kb.get(usage.componentId);
      if (localEntry?.availability === "local") {
        const existing = componentUsage.get(usage.componentId) || {
          componentId: usage.componentId,
          library: "local",
          importPath: usage.importPath,
          usageCount: 0,
          files: [],
          propsUsed: {},
        };
        existing.usageCount++;
        if (!existing.files.includes(file)) existing.files.push(file);
        // Track props used
        for (const prop of usage.props) {
          const propName = prop.name;
          const propValue = prop.value;
          if (!existing.propsUsed[propName]) existing.propsUsed[propName] = [];
          if (!existing.propsUsed[propName].includes(propValue)) {
            existing.propsUsed[propName].push(propValue);
          }
        }
        componentUsage.set(usage.componentId, existing);
      }
    }
  }

  // Return basic telemetry without profile detection (caller can add profile)
  return {
    timestamp: new Date().toISOString(),
    projectRoot,
    framework: "unknown",
    stylingSystems: [],
    libraries: [],
    localComponents: [],
    componentUsage: [...componentUsage.values()],
  };
}

function findTsFiles(projectRoot: string): string[] {
  const files: string[] = [];
  function walk(dir: string): void {
    try {
      const entries = readdirSync(dir);
      for (const entry of entries) {
        if (entry === "node_modules" || entry.startsWith(".")) continue;
        const fullPath = join(dir, entry);
        const stat = statSync(fullPath);
        if (stat.isDirectory()) {
          walk(fullPath);
        } else if (/\.(tsx?|jsx?)$/.test(entry)) {
          files.push(fullPath);
        }
      }
    } catch {
      // Ignore unreadable directories
    }
  }
  walk(projectRoot);
  return files.slice(0, 500);
}

function extractImports(text: string): Array<{ module: string; names: string[] }> {
  const imports: Array<{ module: string; names: string[] }> = [];
  
  // Match import statements: import { A, B } from "module"
  const importRegex = /import\s+{([^}]+)}\s+from\s+["']([^"']+)["']/g;
  let match;
  while ((match = importRegex.exec(text)) !== null) {
    const names = match[1].split(",").map((n) => n.trim()).filter(Boolean);
    imports.push({ module: match[2], names });
  }

  // Match default imports: import A from "module"
  const defaultRegex = /import\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+from\s+["']([^"']+)["']/g;
  while ((match = defaultRegex.exec(text)) !== null) {
    imports.push({ module: match[2], names: [match[1]] });
  }

  // Match namespace imports: import * as NS from "module"
  const namespaceRegex = /import\s+\*\s+as\s+([A-Za-z_$][A-Za-z0-9_$]*)\s+from\s+["']([^"']+)["']/g;
  while ((match = namespaceRegex.exec(text)) !== null) {
    imports.push({ module: match[2], names: [match[1]] });
  }

  return imports;
}

function extractJsxUsage(
  text: string,
  file: string,
): Array<{ componentId: string; importPath: string; props: Array<{ name: string; value: string }> }> {
  const usages: Array<{ componentId: string; importPath: string; props: Array<{ name: string; value: string }> }> = [];
  
  // Simple JSX element extraction - matches <ComponentName ... />
  const jsxRegex = /<([A-Z][A-Za-z0-9]*)\s+([^>]*?)\/>/g;
  let match;
  while ((match = jsxRegex.exec(text)) !== null) {
    const componentName = match[1];
    const propsText = match[2];
    const props = extractProps(propsText);
    usages.push({
      componentId: `local/${componentName}`, // Will be matched against KB
      importPath: file,
      props,
    });
  }

  return usages;
}

function extractProps(text: string): Array<{ name: string; value: string }> {
  const props: Array<{ name: string; value: string }> = [];
  const propRegex = /([A-Za-z_$][A-Za-z0-9_$-]*)\s*=\s*["'`]([^"'`]*)["'`]/g;
  let match;
  while ((match = propRegex.exec(text)) !== null) {
    props.push({ name: match[1], value: match[2] });
  }
  return props;
}

/**
 * Compare telemetry against KB to detect drift.
 */
export function detectDrift(
  telemetry: TelemetryRecord,
  kb: KnowledgeBase,
): DriftReport[] {
  const reports: DriftReport[] = [];

  for (const usage of telemetry.componentUsage) {
    const kbEntry = kb.get(usage.componentId);
    if (!kbEntry) {
      reports.push({
        type: "missing_in_kb",
        componentId: usage.componentId,
        message: `Component ${usage.componentId} used in project but not in KB`,
        severity: "warning",
      });
      continue;
    }

    // Check for props used that aren't in KB
    for (const [propName, values] of Object.entries(usage.propsUsed)) {
      const kbProp = kbEntry.props.find((p: PropDefinition) => p.name === propName);
      if (!kbProp) {
        reports.push({
          type: "unknown_prop",
          componentId: usage.componentId,
          message: `Prop "${propName}" used but not declared in KB for ${usage.componentId}`,
          severity: "warning",
          details: { propName, valuesUsed: values },
        });
      } else if (kbProp.values && kbProp.values.length > 0) {
        // Check if used values are in allowed values
        for (const value of values) {
          if (!kbProp.values.includes(value)) {
            reports.push({
              type: "invalid_prop_value",
              componentId: usage.componentId,
              message: `Prop "${propName}" value "${value}" not in allowed values for ${usage.componentId}`,
              severity: "error",
              details: { propName, value, allowedValues: kbProp.values },
            });
          }
        }
      }
    }

    // Check for required props not used
    for (const kbProp of kbEntry.props) {
      if (kbProp.required && !usage.propsUsed[kbProp.name]) {
        reports.push({
          type: "missing_required_prop",
          componentId: usage.componentId,
          message: `Required prop "${kbProp.name}" not used in project for ${usage.componentId}`,
          severity: "warning",
          details: { propName: kbProp.name },
        });
      }
    }
  }

  return reports;
}

export interface DriftReport {
  type: "missing_in_kb" | "unknown_prop" | "invalid_prop_value" | "missing_required_prop";
  componentId: string;
  message: string;
  severity: "warning" | "error";
  details?: Record<string, unknown>;
}

/**
 * Save telemetry to a local file for CI integration.
 */
export function saveTelemetry(telemetry: TelemetryRecord, outputPath: string): void {
  const dir = dirname(outputPath);
  if (!existsSync(dir)) {
    readdirSync(dir, { recursive: true });
  }
  writeFileSync(outputPath, JSON.stringify(telemetry, null, 2), "utf8");
}

/**
 * Load telemetry from a file.
 */
export function loadTelemetry(inputPath: string): TelemetryRecord {
  return JSON.parse(readFileSync(inputPath, "utf8")) as TelemetryRecord;
}

/**
 * Generate a content hash for drift detection comparison.
 */
export function generateContentHash(telemetry: TelemetryRecord): string {
  const content = JSON.stringify({
    libraries: telemetry.libraries,
    componentUsage: telemetry.componentUsage.map((u) => ({
      componentId: u.componentId,
      usageCount: u.usageCount,
      propsUsed: u.propsUsed,
    })),
  });
  return createHash("sha256").update(content).digest("hex").slice(0, 16);
}