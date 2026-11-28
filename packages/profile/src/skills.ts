import type { SkillRef, LayerOperation } from "@uigw/protocol";
import { readText, relativePosix, toPosix, walkFiles } from "./fs-utils";

const SKILL_FILE = /(^|\/)SKILL\.md$/;
const CONVENTION_FILE = /(^|\/)(AGENTS|CLAUDE|CONVENTIONS)\.md$/;

/**
 * Project skills are prose. They are collected as advisory, untrusted context:
 * the gateway may use them to choose between vetted candidates, never to
 * override a hard constraint.
 */
export function collectSkills(projectRoot: string, maxSkills = 20): SkillRef[] {
  const files = [
    ...walkFiles(projectRoot, { maxDepth: 4, maxFiles: 400, extensions: [".md"] }).filter(
      (file) => SKILL_FILE.test(toPosix(file)) || CONVENTION_FILE.test(toPosix(file)),
    ),
  ];

  return files.sort().slice(0, maxSkills).map((file) => {
    const rel = relativePosix(projectRoot, file);
    const text = readText(file) ?? "";
    const { title, description } = parseFrontmatter(text);
    return {
      id: rel,
      path: rel,
      ...(title ? { title } : {}),
      ...(description ? { description } : {}),
      rules: extractRules(text),
      layerSelectors: extractLayerSelectors(text),
      layerOperations: extractLayerOperations(text),
      requiresComponents: extractRequiresComponents(text),
    };
  });
}

export function parseFrontmatter(text: string): { title?: string; description?: string } {
  const out: { title?: string; description?: string } = {};
  const match = /^---\n([\s\S]*?)\n---/.exec(text);
  if (!match) {
    const heading = /^#\s+(.+)$/m.exec(text);
    if (heading) out.title = heading[1]!.trim();
    return out;
  }
  for (const line of match[1]!.split("\n")) {
    const entry = /^(title|description):\s*(.*)$/.exec(line.trim());
    if (!entry) continue;
    if (entry[1] === "title") out.title = entry[2]!.trim();
    if (entry[1] === "description") out.description = entry[2]!.trim();
  }
  return out;
}

export function extractRules(text: string, maxRules = 50): string[] {
  const body = text.replace(/^---\n[\s\S]*?\n---/, "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  const rules: string[] = [];
  for (const line of body.split("\n")) {
    const match = /^\s*[-*]\s+(.+)$/.exec(line);
    if (!match) continue;
    const rule = match[1]!.trim();
    if (!rule) continue;
    rules.push(rule.slice(0, 500));
    if (rules.length >= maxRules) break;
  }
  return rules;
}

export function extractLayerSelectors(text: string): string[] {
  const selectors: string[] = [];
  // Look for "layerSelectors:" in frontmatter or "## Layer Selectors" section
  const frontmatterMatch = /layerSelectors:\s*(\[[^\]]*\])/.exec(text);
  if (frontmatterMatch) {
    try {
      const parsed = JSON.parse(frontmatterMatch[1]!);
      if (Array.isArray(parsed)) selectors.push(...parsed);
    } catch {
      // Ignore parse errors
    }
  }
  // Also check for YAML array format
  const yamlArrayMatch = /layerSelectors:\s*\n((?:\s*-\s*.+\n)+)/.exec(text);
  if (yamlArrayMatch) {
    const lines = yamlArrayMatch[1]!.split("\n");
    for (const line of lines) {
      const match = /^\s*-\s*(.+)$/.exec(line);
      if (match) selectors.push(match[1]!.trim());
    }
  }
  return selectors;
}

export function extractLayerOperations(text: string): LayerOperation[] {
  const operations: LayerOperation[] = [];
  // Look for "layerOperations:" in frontmatter
  const frontmatterMatch = /layerOperations:\s*(\[[^\]]*\])/.exec(text);
  if (frontmatterMatch) {
    try {
      const parsed = JSON.parse(frontmatterMatch[1]!);
      if (Array.isArray(parsed)) operations.push(...parsed);
    } catch {
      // Ignore parse errors
    }
  }
  return operations;
}

export function extractRequiresComponents(text: string): string[] {
  const components: string[] = [];
  // Look for "requiresComponents:" in frontmatter
  const frontmatterMatch = /requiresComponents:\s*(\[[^\]]*\])/.exec(text);
  if (frontmatterMatch) {
    try {
      const parsed = JSON.parse(frontmatterMatch[1]!);
      if (Array.isArray(parsed)) components.push(...parsed);
    } catch {
      // Ignore parse errors
    }
  }
  // Also check for YAML array format
  const yamlArrayMatch = /requiresComponents:\s*\n((?:\s*-\s*.+\n)+)/.exec(text);
  if (yamlArrayMatch) {
    const lines = yamlArrayMatch[1]!.split("\n");
    for (const line of lines) {
      const match = /^\s*-\s*(.+)$/.exec(line);
      if (match) components.push(match[1]!.trim());
    }
  }
  return components;
}
