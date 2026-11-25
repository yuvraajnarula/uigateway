import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";
import { createGateway } from "@uigw/gateway";
import { Orchestrator, buildHandoff } from "@uigw/orchestrator";
import { detectProject } from "@uigw/profile";
import type { GatewayResult, Handoff } from "@uigw/protocol";

const fixtures = join(process.cwd(), "evals", "fixtures");

function design(name: string): string {
  return readFileSync(join(fixtures, "design-md", name), "utf8");
}

function summarize(label: string, handoff: Handoff, result: GatewayResult | undefined, status: string): void {
  console.log(`\n=== ${label} ===`);
  console.log(`handoff:      ${handoff.handoff_id}`);
  console.log(`outcome:      ${result?.outcome ?? status}`);
  console.log(`kb_version:   ${result?.kb_version ?? "(n/a)"}`);
  console.log(`acceptance:   ${result?.acceptance.passed ? "passed" : "not met"}`);
  for (const intent of result?.intents ?? []) {
    const mapping = intent.mappings[0];
    console.log(
      `  ${intent.intent_id.padEnd(16)} ${intent.status.padEnd(9)} ` +
        `${mapping ? mapping.component_id : "-"} ` +
        `[confidence ${intent.confidence.toFixed(2)}]`,
    );
  }
  console.log(`dependency changes: ${result?.dependency_changes.map((change) => change.package).join(", ") || "none"}`);
  console.log(`profile conflicts:  ${result?.profile_conflicts.length ?? 0}`);
  console.log(`missing information: ${result?.missing_information.join("; ") || "none"}`);
}

async function main(): Promise<number> {
  const greenfieldDir = join(fixtures, "projects", "greenfield-react");
  const existingDir = join(fixtures, "projects", "existing-mui");

  const greenfieldGateway = createGateway({
    kb: buildKnowledgeBase({ adapters: createDefaultAdapters(), profile: detectProject(greenfieldDir) }),
    compile: "on",
  });
  const greenfieldHandoff = buildHandoff({
    design_md: design("default.md"),
    project: { dir: greenfieldDir },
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
      {
        id: "loading-placeholder",
        intent_type: "feedback",
        description: "Skeleton placeholder while the dashboard loads",
        elements: ["loading-placeholder"],
      },
    ],
  });
  const greenfieldOutcome = await new Orchestrator({ gateway: greenfieldGateway }).run(greenfieldHandoff);
  summarize("Greenfield: shadcn", greenfieldOutcome.handoff, greenfieldOutcome.result, greenfieldOutcome.status);
  if (greenfieldOutcome.rejected) console.log("rejected:", greenfieldOutcome.rejected.message);

  const existingProfile = detectProject(existingDir);
  const existingGateway = createGateway({
    kb: buildKnowledgeBase({ adapters: createDefaultAdapters(), profile: existingProfile }),
    compile: "on",
  });
  const existingHandoff = buildHandoff({
    design_md: design("existing-mui.md"),
    project: { dir: existingDir },
    intents: [
      {
        id: "save-button",
        intent_type: "action",
        description: "Save button for the console toolbar",
        elements: ["save-button"],
        attributes: { interaction: "click" },
      },
      {
        id: "summary-card",
        intent_type: "content",
        description: "Summary card showing the account status",
        elements: ["summary-card"],
      },
    ],
  });
  const existingOutcome = await new Orchestrator({ gateway: existingGateway }).run(existingHandoff);
  summarize("Existing: MUI + local components", existingOutcome.handoff, existingOutcome.result, existingOutcome.status);
  if (existingOutcome.rejected) console.log("rejected:", existingOutcome.rejected.message);

  const success = greenfieldOutcome.status === "COMPLETED" && existingOutcome.status === "COMPLETED";
  console.log(`\nDemo ${success ? "passed" : "did not complete"}; ownership returned in both modes.`);
  return success ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
    process.exitCode = 2;
  });
