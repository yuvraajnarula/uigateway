import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { IntentInput } from "@uigw/orchestrator";

export interface GoldenItem {
  item_id: string;
  split: "dev" | "test";
  /** Fixture project directory name. Defaults to greenfield-react. */
  project?: string;
  /** Design MD file relative to the fixtures dir. Defaults to the set-level file. */
  design_md_file?: string;
  intent: IntentInput;
  acceptable: string[];
  expected_outcome?: string;
  tags?: string[];
}

export interface GoldenSet {
  fixtures_dir: string;
  design_md: string;
  design_md_file: string;
  design_md_path: string;
  items: GoldenItem[];
}

export function fixturesDir(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), "..", "fixtures");
}

export function loadGoldenSet(fixtures = fixturesDir()): GoldenSet {
  const raw = JSON.parse(readFileSync(join(fixtures, "golden-set.json"), "utf8")) as {
    design_md_file: string;
    items: GoldenItem[];
  };
  const designPath = join(fixtures, raw.design_md_file);
  return {
    fixtures_dir: fixtures,
    design_md: readFileSync(designPath, "utf8"),
    design_md_file: raw.design_md_file,
    design_md_path: designPath,
    items: raw.items,
  };
}

export interface CoverageMatrix {
  dev: number;
  test: number;
  by_library: Record<string, number>;
  by_project: Record<string, number>;
  by_intent_type: Record<string, number>;
  gaps: string[];
  gate: { passed: boolean; shortfall: string[] };
}

export function coverageMatrix(items: GoldenItem[]): CoverageMatrix {
  const byLibrary: Record<string, number> = {};
  const byProject: Record<string, number> = {};
  const byIntentType: Record<string, number> = {};
  for (const item of items) {
    byIntentType[item.intent.intent_type] = (byIntentType[item.intent.intent_type] ?? 0) + 1;
    const project = item.project ?? "greenfield-react";
    byProject[project] = (byProject[project] ?? 0) + 1;
    for (const id of item.acceptable) {
      const library = id.split("/")[0]!;
      byLibrary[library] = (byLibrary[library] ?? 0) + 1;
    }
  }

  const dev = items.filter((item) => item.split === "dev").length;
  const test = items.filter((item) => item.split === "test").length;
  // A deliberate decoy (no acceptable component, expected to fail) is not a
  // coverage gap: it exists to check that the gateway abstains.
  const isDecoy = (item: GoldenItem): boolean =>
    item.acceptable.length === 0 &&
    (item.expected_outcome === "FAILED" || item.tags?.includes("decoy") === true);
  const untyped = items
    .filter((item) => item.acceptable.length === 0 && !isDecoy(item))
    .map((item) => item.item_id);
  const gaps = [
    ...untyped.map((id) => `${id} has no acceptable component`),
    ...Object.entries(byIntentType)
      .filter(
        ([intentType]) =>
          items.some((item) => item.intent.intent_type === intentType && !isDecoy(item)) &&
          !items.some((item) => item.intent.intent_type === intentType && item.acceptable.length > 0),
      )
      .map(([intentType]) => `no labeled positive for intent type "${intentType}"`),
  ];

  const shortfall: string[] = [];
  if (dev < 100) shortfall.push(`dev labels ${dev}/100`);
  if (test < 40) shortfall.push(`test labels ${test}/40`);

  return {
    dev,
    test,
    by_library: byLibrary,
    by_project: byProject,
    by_intent_type: byIntentType,
    gaps,
    gate: { passed: shortfall.length === 0, shortfall },
  };
}
