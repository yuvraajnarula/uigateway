#!/usr/bin/env tsx
import { readFileSync, writeFileSync } from "node:fs";
import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";
import { compileDesignMd } from "@uigw/design-md";
import { createGateway } from "@uigw/gateway";
import {
  HandoffSchema,
  InMemoryEventLog,
  SqliteEventLog,
  hashDesignMd,
  validateSemantics,
  type LayerTree,
  type LayerOperation,
  type ComponentInstance,
} from "@uigw/protocol";
import { detectProject } from "@uigw/profile";
import { labelCommand } from "./label";
import { startMcpServer } from "./mcp";
import { startHttpServer } from "./http";
import { createRuntime } from "./runtime";

const USAGE = `ui-gateway <command> [options]

Commands:
  submit <handoff.json> [--project <dir>] [--sqlite <file>] [--strict]
  validate <handoff.json> [--project <dir>]
  detect [<dir>]
  kb [--library <id>] [--project <dir>]
  label <items.jsonl> [--out <labels.jsonl>]
  mcp [--project <dir>] [--sqlite <file>]
  http [--project <dir>] [--port <number>] [--host <string>]
  layers list <handoff.json> [--project <dir>]
  layers apply <handoff.json> <operations.json> [--project <dir>]
  layers select <handoff.json> <selector> [--project <dir>]

Every command writes JSON to stdout. Exit code 1 means the command refused
the input; 2 means an internal error.
`;

async function main(): Promise<number> {
  const [command, ...rest] = process.argv.slice(2);

  switch (command) {
    case "submit":
      return submitCommand(rest);
    case "validate":
      return validateCommand(rest);
    case "detect":
      return detectCommand(rest);
    case "kb":
      return kbCommand(rest);
    case "label": {
      const file = rest.find((arg) => !arg.startsWith("--"));
      if (!file) {
        process.stderr.write(USAGE);
        return 1;
      }
      const out = flag(rest, "out");
      await labelCommand(file, out);
      return 0;
    }
    case "mcp": {
      const { gateway } = createRuntime({
        ...(flag(rest, "project") ? { projectDir: flag(rest, "project")! } : {}),
        ...(flag(rest, "sqlite") ? { sqlitePath: flag(rest, "sqlite")! } : {}),
      });
      startMcpServer({ gateway, ...(flag(rest, "project") ? { projectDir: flag(rest, "project")! } : {}) });
      return -1;
    }
    case "http": {
      const { gateway } = createRuntime({
        ...(flag(rest, "project") ? { projectDir: flag(rest, "project")! } : {}),
      });
      const port = flag(rest, "port") ? parseInt(flag(rest, "port")!, 10) : 3456;
      const host = flag(rest, "host") ?? "localhost";
      startHttpServer({ gateway, projectDir: flag(rest, "project"), port, host });
      return -1;
    }
    case "layers": {
      const subcommand = rest[0];
      switch (subcommand) {
        case "list":
          return layersListCommand(rest.slice(1));
        case "apply":
          return layersApplyCommand(rest.slice(1));
        case "select":
          return layersSelectCommand(rest.slice(1));
        default:
          process.stderr.write("layers subcommand required: list, apply, select\n");
          return 1;
      }
    }
    default:
      process.stdout.write(USAGE);
      return command ? 1 : 0;
  }
}

async function submitCommand(args: string[]): Promise<number> {
  const file = args.find((arg) => !arg.startsWith("--"));
  if (!file) {
    process.stderr.write("submit requires a handoff file\n");
    return 1;
  }
  const handoff = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  if (hasFlag(args, "strict")) handoff.strict = true;
  const projectDir = flag(args, "project");
  const sqlitePath = flag(args, "sqlite");
  const log = sqlitePath ? new SqliteEventLog(sqlitePath) : new InMemoryEventLog();
  const profile = projectDir ? detectProject(projectDir) : undefined;
  const gateway = createGateway({
    eventLog: log,
    ...(projectDir ? { projectDir } : {}),
    ...(profile ? { kb: buildKnowledgeBase({ profile }) } : {}),
  });
  const response = await gateway.submit(handoff);
  process.stdout.write(`${JSON.stringify(response, null, 2)}\n`);
  return response.ok ? 0 : 1;
}

function validateCommand(args: string[]): number {
  const file = args.find((arg) => !arg.startsWith("--"));
  if (!file) {
    process.stderr.write("validate requires a handoff file\n");
    return 1;
  }
  const parsed = HandoffSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
  if (!parsed.success) {
    process.stdout.write(
      `${JSON.stringify({ ok: false, errors: parsed.error.issues.map((issue) => `${issue.path.join(".")}: ${issue.message}`) }, null, 2)}\n`,
    );
    return 1;
  }
  const handoff = parsed.data;
  const issues = validateSemantics(handoff);
  const design = compileDesignMd(handoff.design_md);
  const hashMatches = hashDesignMd(handoff.design_md) === handoff.design_md_hash;
  const ok = hashMatches && design.errors.length === 0 && issues.every((issue) => issue.severity !== "error");
  process.stdout.write(
    `${JSON.stringify(
      {
        ok,
        design_md_hash_matches: hashMatches,
        design_errors: design.errors,
        design_normalizations: design.normalizations,
        design_policy: design.policy,
        preferred_libraries: design.preferred_libraries,
        semantic_issues: issues,
        intent_count: handoff.intents.length,
      },
      null,
      2,
    )}\n`,
  );
  return ok ? 0 : 1;
}

function detectCommand(args: string[]): number {
  const dir = args.find((arg) => !arg.startsWith("--")) ?? ".";
  process.stdout.write(`${JSON.stringify(detectProject(dir), null, 2)}\n`);
  return 0;
}

function kbCommand(args: string[]): number {
  const projectDir = flag(args, "project");
  const profile = projectDir ? detectProject(projectDir) : undefined;
  const kb = buildKnowledgeBase({ adapters: createDefaultAdapters(), ...(profile ? { profile } : {}) });
  const library = flag(args, "library");
  process.stdout.write(
    `${JSON.stringify(
      {
        version: kb.version,
        content_hash: kb.contentHash,
        libraries: kb.libraries,
        entries: library ? kb.libraryEntries(library) : undefined,
        self_test: kb.selfTest(),
      },
      null,
      2,
    )}\n`,
  );
  return kb.selfTest().ok ? 0 : 1;
}

async function layersListCommand(args: string[]): Promise<number> {
  const file = args.find((arg) => !arg.startsWith("--"));
  if (!file) {
    process.stderr.write("layers list requires a handoff file\n");
    return 1;
  }
  const handoff = JSON.parse(readFileSync(file, "utf8"));
  const projectDir = flag(args, "project");
  const profile = projectDir ? detectProject(projectDir) : undefined;
  const gateway = createGateway({
    eventLog: new InMemoryEventLog(),
    ...(projectDir ? { projectDir } : {}),
    ...(profile ? { kb: buildKnowledgeBase({ profile }) } : {}),
  });
  const response = await gateway.submit(handoff);
  if (!response.ok || !response.result) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: "submission failed" }, null, 2)}\n`);
    return 1;
  }
  const layerTree = (response.result as { layerTree?: LayerTree }).layerTree;
  process.stdout.write(`${JSON.stringify({ ok: true, layerTree }, null, 2)}\n`);
  return 0;
}

async function layersApplyCommand(args: string[]): Promise<number> {
  const handoffFile = args.find((arg) => !arg.startsWith("--") && !arg.startsWith("--"));
  const operationsFile = args.filter((arg) => !arg.startsWith("--"))[1];
  if (!handoffFile || !operationsFile) {
    process.stderr.write("layers apply requires <handoff.json> <operations.json>\n");
    return 1;
  }
  const handoff = JSON.parse(readFileSync(handoffFile, "utf8"));
  const operations = JSON.parse(readFileSync(operationsFile, "utf8")) as LayerOperation[];
  const projectDir = flag(args, "project");
  const profile = projectDir ? detectProject(projectDir) : undefined;
  const gateway = createGateway({
    eventLog: new InMemoryEventLog(),
    ...(projectDir ? { projectDir } : {}),
    ...(profile ? { kb: buildKnowledgeBase({ profile }) } : {}),
  });
  const response = await gateway.submit(handoff);
  if (!response.ok || !response.result) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: "submission failed" }, null, 2)}\n`);
    return 1;
  }
  const layerTree = (response.result as { layerTree?: LayerTree }).layerTree;
  if (!layerTree) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: "no layer tree found" }, null, 2)}\n`);
    return 1;
  }
  const { applyLayerOperations } = await import("@uigw/gateway");
  const modifiedTree = applyLayerOperations(layerTree, operations);
  process.stdout.write(`${JSON.stringify({ ok: true, layerTree: modifiedTree }, null, 2)}\n`);
  return 0;
}

async function layersSelectCommand(args: string[]): Promise<number> {
  const handoffFile = args.find((arg) => !arg.startsWith("--") && !arg.startsWith("--"));
  const selector = args.filter((arg) => !arg.startsWith("--"))[1];
  if (!handoffFile || !selector) {
    process.stderr.write("layers select requires <handoff.json> <selector>\n");
    return 1;
  }
  const handoff = JSON.parse(readFileSync(handoffFile, "utf8"));
  const projectDir = flag(args, "project");
  const profile = projectDir ? detectProject(projectDir) : undefined;
  const gateway = createGateway({
    eventLog: new InMemoryEventLog(),
    ...(projectDir ? { projectDir } : {}),
    ...(profile ? { kb: buildKnowledgeBase({ profile }) } : {}),
  });
  const response = await gateway.submit(handoff);
  if (!response.ok || !response.result) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: "submission failed" }, null, 2)}\n`);
    return 1;
  }
  const layerTree = (response.result as { layerTree?: LayerTree }).layerTree;
  if (!layerTree) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: "no layer tree found" }, null, 2)}\n`);
    return 1;
  }
  const { createSkillLayerContext } = await import("@uigw/profile");
  const componentInstances = (response.result as { componentInstances?: ComponentInstance[] }).componentInstances ?? [];
  const context = createSkillLayerContext(layerTree, componentInstances);
  const selected = context.selectLayers(selector);
  process.stdout.write(`${JSON.stringify({ ok: true, selected }, null, 2)}\n`);
  return 0;
}

function flag(args: string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  const inline = args.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);
  const index = args.indexOf(`--${name}`);
  if (index >= 0 && args[index + 1] && !args[index + 1]!.startsWith("--")) return args[index + 1];
  return undefined;
}

function hasFlag(args: string[], name: string): boolean {
  return args.includes(`--${name}`);
}

main()
  .then((code) => {
    if (code >= 0) process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
    process.exitCode = 2;
  });
