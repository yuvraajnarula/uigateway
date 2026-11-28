import { blindLabelCommand } from "./blind-labeling";
import { fixturesDir } from "./golden";

async function main(): Promise<number> {
  const args = process.argv.slice(2);

  if (args.includes("--help") || args.includes("-h")) {
    process.stdout.write(`
Blind Labeling Tool
===================

Usage:
  npx tsx evals/src/blind-labeling-cli.ts --annotator <id> [options]

Options:
  --annotator <id>       Required. Annotator identifier (e.g., "annotator-1")
  --input <file>         Input blind-labeling.json (default: fixtures/blind-labeling.json)
  --output-dir <dir>     Output directory for labels (default: out/blind-labels/<annotator>)
  --limit <n>            Limit items to label in this session
  --blind-only           Only label items with blind: true flag
  --relabel <fraction>   Re-label this fraction (e.g. 0.15) to measure self-agreement
  --help, -h             Show this help

Example:
  npx tsx evals/src/blind-labeling-cli.ts --annotator alice --blind-only --limit 10
  npx tsx evals/src/blind-labeling-cli.ts --annotator bob --blind-only

The tool shows ONLY intent description and design constraints.
NO candidates are shown. You must name a component from memory.
Format: library/component (e.g., shadcn/button, mui/text-field)
`);
    return 0;
  }

  const annotatorIdx = args.indexOf("--annotator");
  if (annotatorIdx === -1 || annotatorIdx + 1 >= args.length) {
    process.stderr.write("Error: --annotator <id> is required\n");
    return 1;
  }
  const annotatorId = args[annotatorIdx + 1];

  const inputIdx = args.indexOf("--input");
  const inputFile = inputIdx !== -1 && inputIdx + 1 < args.length ? args[inputIdx + 1] : undefined;

  const outputIdx = args.indexOf("--output-dir");
  const outputDir = outputIdx !== -1 && outputIdx + 1 < args.length ? args[outputIdx + 1] : undefined;

  const limitIdx = args.indexOf("--limit");
  const limit = limitIdx !== -1 && limitIdx + 1 < args.length ? parseInt(args[limitIdx + 1], 10) : undefined;

  const blindOnly = args.includes("--blind-only");
  const relabelIdx = args.indexOf("--relabel");
  const relabelFraction =
    relabelIdx !== -1 && relabelIdx + 1 < args.length ? Number(args[relabelIdx + 1]) : undefined;

  try {
    await blindLabelCommand(fixturesDir(), {
      annotatorId,
      inputFile,
      outputDir,
      limit,
      blindOnly,
      ...(relabelFraction && Number.isFinite(relabelFraction) ? { relabelFraction } : {}),
    });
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