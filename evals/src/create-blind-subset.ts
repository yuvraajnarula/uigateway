import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

interface GoldenItem {
  item_id: string;
  split: "dev" | "test";
  project?: string;
  design_md_file?: string;
  intent: {
    id: string;
    intent_type: string;
    description: string;
    elements: string[];
    attributes: Record<string, unknown>;
  };
  acceptable: string[];
  expected_outcome?: string;
  tags: string[];
}

interface BlindLabel {
  item_id: string;
  original_label: string[];
  blind_label?: string[];
  labeler: "author" | "blind";
  agree?: boolean;
}

function seededRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function main() {
  const goldenPath = resolve("evals/fixtures/golden-set.json");
  const golden = JSON.parse(readFileSync(goldenPath, "utf-8")) as { items: GoldenItem[] };
  const items = golden.items;

  // Deterministic shuffle with seed
  const rand = seededRandom(0xCAFEBABE);
  const shuffled = [...items].sort(() => rand() - 0.5);

  // 15% of 140 = 21 items
  const blindCount = Math.round(items.length * 0.15);
  const blindItems = shuffled.slice(0, blindCount);

  // Create blind labels file
  const blindLabels: BlindLabel[] = blindItems.map((item) => ({
    item_id: item.item_id,
    original_label: item.acceptable,
    labeler: "author",
    blind_label: undefined, // To be filled by blind labeler
    agree: undefined, // Will be set when blind label is provided
  }));

  const blindPath = resolve("evals/fixtures/blind-labels.json");
  writeFileSync(blindPath, JSON.stringify(blindLabels, null, 2));

  // Also create a version with gold labels removed for blind labeling
  const blindLabelingPath = resolve("evals/fixtures/blind-labeling.json");
  const forBlindLabeling = blindItems.map((item) => ({
    item_id: item.item_id,
    split: item.split,
    project: item.project,
    design_md_file: item.design_md_file,
    intent: item.intent,
    acceptable: [], // Hidden from blind labeler
    tags: item.tags,
    blind: true,
  }));
  writeFileSync(blindLabelingPath, JSON.stringify(forBlindLabeling, null, 2));

  // Update golden set with blind metadata
  const blindItemIds = new Set(blindItems.map((i) => i.item_id));
  const updatedItems = items.map((item) => ({
    ...item,
    blind: blindItemIds.has(item.item_id),
  }));
  golden.items = updatedItems;
  writeFileSync(goldenPath, JSON.stringify(golden, null, 2));

  console.log(`Created blind subset: ${blindCount} items (${((blindCount / items.length) * 100).toFixed(1)}%)`);
  console.log(`Blind labels: ${blindPath}`);
  console.log(`For blind labeling: ${blindLabelingPath}`);
  console.log(`Updated golden set with blind flag`);
}

main();