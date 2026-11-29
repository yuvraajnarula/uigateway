import { readFileSync } from "node:fs";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";
import { createGateway } from "@uigw/gateway";
import { buildHandoff } from "@uigw/orchestrator";
import { detectProject } from "@uigw/profile";
import type { Handoff } from "@uigw/protocol";

const fixtures = join(process.cwd(), "evals", "fixtures");
const design = readFileSync(join(fixtures, "design-md", "default.md"), "utf8");
const projectDir = join(fixtures, "projects", "greenfield-react");

const iterations = Number(process.env.BENCH_N ?? 20);
const warmup = Number(process.env.BENCH_WARMUP ?? 3);

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[index];
}

function summarize(label: string, samples: number[]): void {
  const sorted = [...samples].sort((a, b) => a - b);
  const mean = samples.reduce((sum, value) => sum + value, 0) / samples.length;
  console.log(`\n=== ${label} (n=${samples.length}) ===`);
  console.log(`  mean  ${mean.toFixed(1)} ms`);
  console.log(`  p50   ${percentile(sorted, 50).toFixed(1)} ms`);
  console.log(`  p90   ${percentile(sorted, 90).toFixed(1)} ms`);
  console.log(`  p99   ${percentile(sorted, 99).toFixed(1)} ms`);
  console.log(`  min   ${sorted[0].toFixed(1)} ms`);
  console.log(`  max   ${sorted[sorted.length - 1].toFixed(1)} ms`);
}

async function main(): Promise<number> {
  const gateway = createGateway({
    kb: buildKnowledgeBase({ adapters: createDefaultAdapters(), profile: detectProject(projectDir) }),
    compile: "off",
  });

  const base = buildHandoff({
    design_md: design,
    project: { dir: projectDir },
    intents: [
      {
        id: "submit-order",
        intent_type: "action",
        description: "Primary submit button for the checkout form",
        elements: ["submit-button"],
        attributes: { interaction: "click" },
      },
      {
        id: "orders-table",
        intent_type: "data_display",
        description: "Table of recent orders with status and total columns",
        elements: ["orders-table"],
        attributes: { content_size: "large" },
      },
    ],
  });

  const runOnce = async (id: string): Promise<number> => {
    const handoff: Handoff = { ...base, handoff_id: id };
    const start = performance.now();
    await gateway.submit(handoff);
    return performance.now() - start;
  };

  for (let i = 0; i < warmup; i += 1) {
    await runOnce(`bench-warmup-${i}`);
  }

  const samples: number[] = [];
  for (let i = 0; i < iterations; i += 1) {
    samples.push(await runOnce(`bench-${i}`));
  }

  summarize("gateway.submit (handoff -> result)", samples);
  console.log(`\nReproduce: BENCH_N=${iterations} BENCH_WARMUP=${warmup} npm run bench`);
  return 0;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
    process.exitCode = 2;
  });