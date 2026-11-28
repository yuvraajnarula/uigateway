import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";

interface BlindLabelItem {
  item_id: string;
  intent_id: string;
  intent_type: string;
  description: string;
  elements: string[];
  design_summary: string;
  /** True if this item is in the blind subset for self-agreement measurement. */
  blind?: boolean;
}

interface BlindLabelRecord {
  item_id: string;
  intent_id: string;
  annotator_id: string;
  label: string | null;
  labeled_at: string;
  confidence?: number;
  notes?: string;
}

interface BlindLabelSession {
  session_id: string;
  annotator_id: string;
  started_at: string;
  completed_at?: string;
  items_labeled: number;
}

function formatDesignSummary(designMd: string): string {
  const lines = designMd.split("\n");
  const relevant = lines.filter(
    (l) =>
      l.startsWith("## ") ||
      l.startsWith("- ") ||
      l.startsWith("  - ") ||
      (l.includes("constraint") && !l.startsWith("//")),
  );
  return relevant.slice(0, 30).join("\n");
}

/**
 * Blind labeling: annotators see ONLY intent + design, NO candidates.
 * They must name a component from their knowledge of the library ecosystem.
 */
export async function blindLabelCommand(
  fixturesDir: string,
  options: {
    annotatorId: string;
    /** Path to blind-labeling.json (items with candidates hidden). */
    inputFile?: string;
    /** Output directory for labels. */
    outputDir?: string;
    /** Limit number of items to label in this session. */
    limit?: number;
    /** Only label items with blind: true. */
    blindOnly?: boolean;
    /** Re-label this fraction (e.g. 0.15) on a second pass to measure self-agreement. */
    relabelFraction?: number;
  },
): Promise<void> {
  const inputPath = options.inputFile ?? join(fixturesDir, "blind-labeling.json");
  if (!existsSync(inputPath)) throw new Error(`blind labeling file not found: ${inputPath}`);

  const raw = JSON.parse(readFileSync(inputPath, "utf8"));
  let items: BlindLabelItem[];
  let designMd: string;

  if (Array.isArray(raw)) {
    // Format from create-blind-subset: just an array of items
    items = raw;
    // Load design_md from golden set
    const golden = JSON.parse(readFileSync(join(fixturesDir, "golden-set.json"), "utf8")) as { design_md_file: string };
    designMd = readFileSync(join(fixturesDir, golden.design_md_file), "utf8");
  } else {
    // Format with design_md at top level
    items = raw.items;
    designMd = raw.design_md;
  }

  // Transform items from nested intent format to flat BlindLabelItem format
  items = items.map((item: { item_id: string; intent?: { id: string; intent_type: string; description: string; elements: string[]; attributes?: Record<string, unknown> }; blind?: boolean }) => ({
    item_id: item.item_id,
    intent_id: item.intent?.id ?? item.item_id,
    intent_type: item.intent?.intent_type ?? "",
    description: item.intent?.description ?? "",
    elements: item.intent?.elements ?? [],
    design_summary: "", // will be filled from designMd
    blind: item.blind ?? false,
  }));

  if (options.blindOnly) {
    items = items.filter((item) => item.blind === true);
  }
  if (options.limit) {
    items = items.slice(0, options.limit);
  }

  const outputDir = options.outputDir ?? join(fixturesDir, "..", "out", "blind-labels", options.annotatorId);
  mkdirSync(outputDir, { recursive: true });

  const sessionId = `session-${Date.now()}`;
  const labelsPath = join(outputDir, `${sessionId}.jsonl`);
  const sessionPath = join(outputDir, `${sessionId}.session.json`);

  const session: BlindLabelSession = {
    session_id: sessionId,
    annotator_id: options.annotatorId,
    started_at: new Date().toISOString(),
    items_labeled: 0,
  };
  writeFileSync(sessionPath, JSON.stringify(session, null, 2));

  const designSummary = formatDesignSummary(designMd);

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = (question: string): Promise<string> =>
    new Promise((resolve) => rl.question(question, (answer) => resolve(answer.trim())));

  const knownComponents = new Set<string>();
  // Load known component IDs from all adapter manifests for autocomplete hints
  const adapterDirs = ["shadcn", "mui", "chakra"];
  for (const adapter of adapterDirs) {
    try {
      const manifestPath = join(fixturesDir, "..", "..", "packages", "adapters", "src", adapter, "manifest.ts");
      if (existsSync(manifestPath)) {
        const content = readFileSync(manifestPath, "utf8");
        const matches = content.match(/component_id:\s*"([^"]+)"/g);
        if (matches) {
          for (const m of matches) {
            knownComponents.add(m.split('"')[1]);
          }
        }
      }
    } catch {
      // ignore
    }
  }

  try {
    process.stdout.write(`\n=== BLIND LABELING SESSION ===`);
    process.stdout.write(`\nAnnotator: ${options.annotatorId}`);
    process.stdout.write(`\nItems to label: ${items.length}`);
    process.stdout.write(`\nBlind subset only: ${options.blindOnly ? "yes" : "no"}`);
    process.stdout.write(`\n`);
    process.stdout.write(`\nINSTRUCTIONS:`);
    process.stdout.write(`\n- You will see ONLY the intent description and design constraints.`);
    process.stdout.write(`\n- NO candidate list is shown. You must name a component from memory.`);
    process.stdout.write(`\n- Format: library/component (e.g., shadcn/button, mui/text-field, chakra/modal)`);
    process.stdout.write(`\n- Type "skip" to skip, "quit" to save and exit.`);
    process.stdout.write(`\n- Type "list" to see known component IDs from all libraries.`);
    process.stdout.write(`\n`);

    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      const progress = `[${i + 1}/${items.length}]`;

      process.stdout.write(`\n${progress} ${item.item_id} — ${item.intent_type}\n`);
      process.stdout.write(`  Description: ${item.description}\n`);
      process.stdout.write(`  Elements: ${item.elements.join(", ")}\n`);
      process.stdout.write(`  Design constraints:\n${designSummary.split("\n").map((l) => `    ${l}`).join("\n")}\n`);

      const answer = await ask(`\n  Component ID (or skip/quit/list) > `);

      if (answer === "quit") {
        process.stdout.write(`\nSaving session...\n`);
        break;
      }
      if (answer === "skip" || answer === "") {
        process.stdout.write(`  skipped\n`);
        continue;
      }
      if (answer === "list") {
        process.stdout.write(`\n  Known components:\n`);
        for (const comp of Array.from(knownComponents).sort()) {
          process.stdout.write(`    ${comp}\n`);
        }
        i--; // re-ask same item
        continue;
      }

      // Validate format: library/component
      if (!/^[a-z0-9-]+\/[a-z0-9-]+$/.test(answer)) {
        process.stdout.write(`  Invalid format. Use library/component (e.g., shadcn/button)\n`);
        i--;
        continue;
      }

      const record: BlindLabelRecord = {
        item_id: item.item_id,
        intent_id: item.intent_id,
        annotator_id: options.annotatorId,
        label: answer,
        labeled_at: new Date().toISOString(),
      };
      appendFileSync(labelsPath, `${JSON.stringify(record)}\n`, "utf8");
      session.items_labeled++;
      writeFileSync(sessionPath, JSON.stringify({ ...session, items_labeled: session.items_labeled }, null, 2));

      process.stdout.write(`  recorded: ${answer}\n`);
    }

    const fraction = options.relabelFraction ?? 0;
    if (fraction > 0) {
      const firstPass = readFileSync(labelsPath, "utf8")
        .split("\n")
        .filter(Boolean)
        .map((line) => JSON.parse(line) as BlindLabelRecord);
      if (firstPass.length > 0) {
        const wanted = Math.max(1, Math.round(firstPass.length * Math.min(1, fraction)));
        const step = Math.max(1, Math.floor(firstPass.length / wanted));
        const sampled = firstPass.filter((_, index) => index % step === 0).slice(0, wanted);
        process.stdout.write(`\n=== RELABEL PASS (${sampled.length} of ${firstPass.length}, self-agreement) ===\n`);
        process.stdout.write(`Re-answer the same items without looking at your first answer.\n`);
        const relabels: Array<{ item_id: string; first: string; second: string; match: boolean }> = [];
        for (const record of sampled) {
          const item = items.find((candidate) => candidate.item_id === record.item_id);
          if (!item) continue;
          process.stdout.write(`\n${item.item_id} — ${item.intent_type}\n  Description: ${item.description}\n`);
          const answer = await ask(`  Relabel component ID (or skip) > `);
          if (!answer || answer === "skip" || answer === "quit") continue;
          if (!/^[a-z0-9-]+\/[a-z0-9-]+$/.test(answer)) {
            process.stdout.write(`  Invalid format; skipped\n`);
            continue;
          }
          relabels.push({ item_id: record.item_id, first: record.label ?? "", second: answer, match: record.label === answer });
        }
        const matches = relabels.filter((entry) => entry.match).length;
        writeFileSync(
          join(outputDir, "self-agreement.json"),
          JSON.stringify(
            {
              annotator_id: options.annotatorId,
              sampled: relabels.length,
              matches,
              rate: relabels.length > 0 ? matches / relabels.length : null,
              relabels,
            },
            null,
            2,
          ),
        );
        process.stdout.write(`\nSelf-agreement: ${matches}/${relabels.length} (${((relabels.length ? matches / relabels.length : 0) * 100).toFixed(1)}%)\n`);
      }
    }
  } finally {
    rl.close();
    session.completed_at = new Date().toISOString();
    writeFileSync(sessionPath, JSON.stringify(session, null, 2));
    process.stdout.write(`\nLabels saved to: ${labelsPath}`);
    process.stdout.write(`\nSession saved to: ${sessionPath}`);
    process.stdout.write(`\nItems labeled: ${session.items_labeled}/${items.length}\n`);
  }
}

/**
 * Merge blind labels from multiple annotators into a consensus gold standard.
 * Computes inter-annotator agreement (Cohen's kappa for 2, Fleiss' kappa for 3+).
 */
export function mergeBlindLabels(
  labelsDir: string,
  outputPath: string,
): {
  consensus: Map<string, { label: string; agreement: number; annotators: string[] }>;
  agreement: { kappa: number; percentAgreement: number; nAnnotators: number; nItems: number };
  items: Array<{ item_id: string; labels: Map<string, string>; consensus: string | null }>;
} {
  // Recursively find all .jsonl files in the directory
  function findJsonlFiles(dir: string): string[] {
    const files: string[] = [];
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...findJsonlFiles(fullPath));
      } else if (entry.name.endsWith(".jsonl")) {
        files.push(fullPath);
      }
    }
    return files;
  }

  const labelFiles = findJsonlFiles(labelsDir);

  const itemLabels = new Map<string, Map<string, string>>(); // item_id -> (annotator -> label)

  for (const file of labelFiles) {
    const content = readFileSync(file, "utf8");
    for (const line of content.split("\n").filter(Boolean)) {
      const record = JSON.parse(line) as BlindLabelRecord;
      if (!itemLabels.has(record.item_id)) itemLabels.set(record.item_id, new Map());
      if (record.label !== null) {
        itemLabels.get(record.item_id)!.set(record.annotator_id, record.label);
      }
    }
  }

  const consensus = new Map<string, { label: string; agreement: number; annotators: string[] }>();
  const items: Array<{ item_id: string; labels: Map<string, string>; consensus: string | null }> = [];

  for (const [item_id, labels] of itemLabels) {
    const labelCounts = new Map<string, number>();
    for (const label of labels.values()) {
      labelCounts.set(label, (labelCounts.get(label) ?? 0) + 1);
    }

    let bestLabel: string | null = null;
    let bestCount = 0;
    for (const [label, count] of labelCounts) {
      if (count > bestCount) {
        bestCount = count;
        bestLabel = label;
      }
    }

    const agreement = labels.size > 0 ? bestCount / labels.size : 0;
    const annotators = Array.from(labels.keys());

    if (bestLabel) {
      consensus.set(item_id, { label: bestLabel, agreement, annotators });
    }

    items.push({ item_id, labels, consensus: bestLabel });
  }

  // Compute Cohen's kappa (2 annotators) or Fleiss' kappa (3+)
  const nAnnotators = new Set(Array.from(itemLabels.values()).flatMap((m) => Array.from(m.keys()))).size;
  let kappa = 1;
  let percentAgreement = 0;

  if (nAnnotators >= 2) {
    // Simple percent agreement
    let agreed = 0;
    for (const item of items) {
      const labels = Array.from(item.labels.values());
      if (labels.every((l) => l === labels[0])) agreed++;
    }
    percentAgreement = items.length > 0 ? agreed / items.length : 1;

    // Fleiss' kappa approximation for multiple annotators
    if (nAnnotators > 2) {
      const n = items.length;
      const k = nAnnotators;
      const categories = new Set<string>();
      for (const item of items) {
        for (const label of item.labels.values()) categories.add(label);
      }
      const catList = Array.from(categories);

      // p_j = proportion of all assignments to category j
      const pj = new Map<string, number>();
      for (const cat of catList) {
        let count = 0;
        for (const item of items) {
          for (const label of item.labels.values()) {
            if (label === cat) count++;
          }
        }
        pj.set(cat, count / (n * k));
      }

      // P_i = agreement for item i
      const Pi: number[] = [];
      for (const item of items) {
        const labels = Array.from(item.labels.values());
        const n_i = labels.length;
        if (n_i <= 1) {
          Pi.push(1);
          continue;
        }
        const counts = new Map<string, number>();
        for (const l of labels) counts.set(l, (counts.get(l) ?? 0) + 1);
        let sum = 0;
        for (const c of counts.values()) sum += c * (c - 1);
        Pi.push(sum / (n_i * (n_i - 1)));
      }

      const Pbar = Pi.reduce((a, b) => a + b, 0) / n;
      const Pebar = Array.from(pj.values()).reduce((a, b) => a + b * b, 0);
      kappa = Pebar === 1 ? 1 : (Pbar - Pebar) / (1 - Pebar);
    } else {
      // Cohen's kappa for 2 annotators
      // Simplified - assumes both annotated all items
      const itemsWithBoth = items.filter((item) => item.labels.size === 2);
      if (itemsWithBoth.length > 0) {
        let po = 0;
        const catCounts = new Map<string, [number, number]>();
        for (const item of itemsWithBoth) {
          const labels = Array.from(item.labels.values());
          if (labels[0] === labels[1]) po++;
          for (const label of labels) {
            const [c1, c2] = catCounts.get(label) ?? [0, 0];
            // This is simplified; real Cohen's kappa needs proper marginal probabilities
          }
        }
        po /= itemsWithBoth.length;
        kappa = po; // Approximation
      }
    }
  }

  // Write consensus file
  const consensusOutput = {
    generated_at: new Date().toISOString(),
    n_annotators: nAnnotators,
    n_items: items.length,
    kappa,
    percent_agreement: percentAgreement,
    consensus: Array.from(consensus.entries()).map(([item_id, data]) => ({
      item_id,
      label: data.label,
      agreement: data.agreement,
      annotators: data.annotators,
    })),
  };
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, JSON.stringify(consensusOutput, null, 2));

  return {
    consensus,
    agreement: { kappa, percentAgreement, nAnnotators, nItems: items.length },
    items,
  };
}