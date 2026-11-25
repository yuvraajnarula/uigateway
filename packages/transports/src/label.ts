import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { createInterface } from "node:readline";

interface LabelItem {
  item_id: string;
  intent_id: string;
  description?: string;
  intent_type?: string;
  candidates: string[];
  acceptable?: string[];
  label?: string | null;
}

/**
 * Keyboard-only labeling loop. One intent per line, digits pick a candidate,
 * "s" skips, "q" saves and quits. Appends JSONL so a session can be resumed.
 */
export async function labelCommand(inputPath: string, outputPath = inputPath.replace(/\.jsonl$/, "") + ".labels.jsonl"): Promise<void> {
  if (!existsSync(inputPath)) throw new Error(`label file not found: ${inputPath}`);
  const items = readFileSync(inputPath, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as LabelItem)
    .filter((item) => !item.label);

  if (items.length === 0) {
    process.stdout.write("nothing to label\n");
    return;
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const ask = (question: string): Promise<string> =>
    new Promise((resolve) => rl.question(question, (answer) => resolve(answer.trim())));

  try {
    for (const item of items) {
      process.stdout.write(`\n${item.item_id} — ${item.intent_type ?? "intent"} — ${item.description ?? ""}\n`);
      item.candidates.forEach((candidate, index) => process.stdout.write(`  ${index + 1}. ${candidate}\n`));
      const answer = await ask(`[1-${item.candidates.length}] accept, s skip, q save+quit > `);
      if (answer === "q") break;
      if (answer === "" || answer === "s") continue;
      const index = Number(answer) - 1;
      const chosen = item.candidates[index];
      if (!chosen) {
        process.stdout.write("  not a candidate\n");
        continue;
      }
      const record = { item_id: item.item_id, intent_id: item.intent_id, label: chosen, labeled_at: new Date().toISOString() };
      appendFileSync(outputPath, `${JSON.stringify(record)}\n`, "utf8");
      process.stdout.write(`  set ${chosen}\n`);
    }
  } finally {
    rl.close();
    process.stdout.write(`labels appended to ${outputPath}\n`);
  }
}
