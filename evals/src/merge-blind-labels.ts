import { mergeBlindLabels } from "./blind-labeling";
import { fixturesDir } from "./golden";
import { dirname, join } from "node:path";

async function main(): Promise<number> {
  const args = process.argv.slice(2);

  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(`
Merge Blind Labels
==================

Usage:
  npx tsx evals/src/merge-blind-labels.ts --input-dir <dir> --output <file>

Options:
  --input-dir <dir>    Directory containing annotator subdirectories with .jsonl files
  --output <file>      Output consensus JSON file
  --help, -h           Show this help

Example:
  npx tsx evals/src/merge-blind-labels.ts --input-dir evals/out/blind-labels --output evals/fixtures/blind-consensus.json

This computes inter-annotator agreement (Cohen's/Fleiss' kappa) and produces
a consensus gold standard from majority vote.
`);
    return 0;
  }

  const inputIdx = args.indexOf("--input-dir");
  if (inputIdx === -1 || inputIdx + 1 >= args.length) {
    process.stderr.write("Error: --input-dir <dir> is required\n");
    return 1;
  }
  const inputDir = args[inputIdx + 1];

  const outputIdx = args.indexOf("--output");
  const outputPath = outputIdx !== -1 && outputIdx + 1 < args.length
    ? args[outputIdx + 1]
    : join(fixturesDir(), "blind-consensus.json");

  try {
    const result = mergeBlindLabels(inputDir, outputPath);
    process.stdout.write(`\n=== BLIND LABEL CONSENSUS ===`);
    process.stdout.write(`\nAnnotators: ${result.agreement.nAnnotators}`);
    process.stdout.write(`\nItems: ${result.agreement.nItems}`);
    process.stdout.write(`\nPercent Agreement: ${(result.agreement.percentAgreement * 100).toFixed(1)}%`);
    process.stdout.write(`\nFleiss' Kappa: ${result.agreement.kappa.toFixed(3)}`);
    process.stdout.write(`\nConsensus items: ${result.consensus.size}`);
    process.stdout.write(`\nOutput: ${outputPath}\n`);

    // Print per-item details
    process.stdout.write(`\nPer-item consensus:\n`);
    for (const item of result.items) {
      const labels = Array.from(item.labels.entries()).map(([a, l]) => `${a}:${l}`).join(", ");
      process.stdout.write(`  ${item.item_id}: ${item.consensus ?? "NO CONSENSUS"} (${labels})\n`);
    }

    return 0;
  } catch (error) {
    process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
    return 1;
  }
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
    process.exitCode = 2;
  });