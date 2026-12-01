/**
 * Restaurant demo: the same path the skill walks an agent through
 * (detect -> design -> build -> validate -> submit -> verify).
 *
 *   npm run demo:restaurant                              # greenfield fixture (offline)
 *   npm run demo:restaurant -- --project templates/next-shadcn
 *   npm run demo:restaurant -- --intents .tmp/variant.json --out .tmp/variant-out
 *
 * `--project` points the run at a real app; `--intents` and `--out` let the
 * walkthrough run a variant (the fail-closed beat) without touching the
 * committed demo. Writes {handoff,result}.json and the scaffolds into `--out`.
 * The gateway never writes to the target project.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";
import { createGateway, validateHandoff } from "@uigw/gateway";
import { Orchestrator, buildHandoff } from "@uigw/orchestrator";
import { detectProject } from "@uigw/profile";

const here = join(process.cwd(), "demo", "restaurant");

interface IntentInput {
  id: string;
  intent_type: string;
  description: string;
  target?: string;
  elements: string[];
  attributes: Record<string, unknown>;
}

function argument(name: string): string | undefined {
  const args = process.argv.slice(2);
  const inline = args.find((value) => value.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
}

const intentsArg = argument("intents");
const outArg = argument("out");
const out = outArg ? join(process.cwd(), outArg) : join(here, "out");
const designMd = readFileSync(join(here, "DESIGN.md"), "utf8");
const spec = JSON.parse(
  readFileSync(intentsArg ? join(process.cwd(), intentsArg) : join(here, "intents.json"), "utf8"),
) as {
  project: { dir: string };
  scaffold_mode: "page";
  page_import_prefix: string;
  page_plan: Record<string, unknown>;
  intents: IntentInput[];
};

async function main(): Promise<number> {
  const project = join(process.cwd(), argument("project") ?? spec.project.dir);
  const profile = detectProject(project);
  const libraries = profile.libraries.value.map((library) => library.id).join(", ") || "none";
  console.log(`detected:    ${profile.mode} | ${profile.framework.value} | ${profile.styling.value.join(", ")} | ${libraries}`);
  console.log(`conflicts:   ${profile.conflicts.length}`);

  const handoff = buildHandoff({
    design_md: designMd,
    project: { dir: project },
    intents: spec.intents as never,
    scaffold_mode: spec.scaffold_mode,
    page_import_prefix: spec.page_import_prefix,
    page_plan: spec.page_plan as never,
  });

  // SKILL.md step 5: submit only when validation is ok and the profile has no
  // open questions. `profile_needs_input` is the check a real app fails when it
  // is missing its component setup.
  const validation = validateHandoff(handoff);
  console.log(`validation:  ${validation.ok ? "ok" : "failed"}`);
  if (validation.profile_needs_input.length > 0) {
    console.log(`needs_input: ${validation.profile_needs_input.join("; ")}`);
  }
  if (!validation.ok) {
    for (const error of validation.errors) console.log(`  ${error.code}: ${error.message}`);
    console.log("\nnot submitting: fix the handoff first (SKILL.md step 5).");
    return 1;
  }
  if (validation.profile_needs_input.length > 0) {
    console.log("\nnot submitting: answer needs_input first (SKILL.md step 5).");
    return 3;
  }

  const gateway = createGateway({
    kb: buildKnowledgeBase({ adapters: createDefaultAdapters(), profile }),
    compile: "on",
  });
  const outcome = await new Orchestrator({ gateway }).run(handoff);

  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, "handoff.json"), `${JSON.stringify(handoff, null, 2)}\n`);
  writeFileSync(join(out, "result.json"), `${JSON.stringify(outcome.result ?? { rejected: outcome.rejected }, null, 2)}\n`);

  const result = outcome.result;
  console.log(`\nhandoff:     ${handoff.handoff_id}`);
  console.log(`outcome:     ${result?.outcome ?? outcome.status}`);
  console.log(`acceptance:  ${result?.acceptance.passed ? "passed" : "not met"}`);
  console.log(`regions:     ${result?.page_plan?.regions.length ?? 0}`);
  for (const intent of result?.intents ?? []) {
    const mapping = intent.mappings[0];
    console.log(
      `  ${intent.intent_id.padEnd(22)} ${intent.status.padEnd(9)} ` +
        `${mapping?.component_id ?? "-"} [confidence ${intent.confidence.toFixed(2)}]`,
    );
    if (intent.scaffold) {
      writeFileSync(join(out, `${intent.intent_id}.tsx`), `${intent.scaffold}\n`);
    }
  }
  if (result?.page) {
    writeFileSync(join(out, "page.tsx"), `${result.page.code}\n`);
  }
  for (const projection of result?.token_projection ?? []) {
    for (const file of projection.files) {
      writeFileSync(join(out, file.filename), `${file.code}\n`);
    }
  }
  const where = relative(process.cwd(), out).replace(/\\/g, "/");
  console.log(`\nwrote ${where}/handoff.json, ${where}/result.json, ${result?.intents.length ?? 0} scaffolds and ${where}/page.tsx`);
  return result?.outcome === "COMPLETED" && validation.profile_needs_input.length === 0 ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
    process.exitCode = 2;
  });
