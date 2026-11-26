#!/usr/bin/env tsx
import { readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";
import { createGateway, validateDesignMd, validateHandoff } from "@uigw/gateway";
import { buildHandoff, type HandoffInput } from "@uigw/orchestrator";
import {
  InMemoryEventLog,
  SqliteEventLog,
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
  validate-design <design.md> [--project <dir>]
  build-handoff <input.json> [--out <handoff.json>] [--project <dir>]
  status <handoff_id> --sqlite <file>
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
    case "validate-design":
      return validateDesignCommand(rest);
    case "build-handoff":
      return buildHandoffCommand(rest);
    case "status":
      return statusCommand(rest);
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
      const runtime = createRuntime({
        ...(flag(rest, "project") ? { projectDir: flag(rest, "project")! } : {}),
        ...(flag(rest, "sqlite") ? { sqlitePath: flag(rest, "sqlite")! } : {}),
      });
      startMcpServer({
        gateway: runtime.gateway,
        kb: runtime.kb,
        kbVersion: runtime.kb.version,
        ...(flag(rest, "project") ? { projectDir: flag(rest, "project")! } : {}),
      });
      return -1;
    }
    case "http": {
      const runtime = createRuntime({
        ...(flag(rest, "project") ? { projectDir: flag(rest, "project")! } : {}),
      });
      const port = flag(rest, "port") ? parseInt(flag(rest, "port")!, 10) : 3456;
      const host = flag(rest, "host") ?? "localhost";
      startHttpServer({
        gateway: runtime.gateway,
        kb: runtime.kb,
        kbVersion: runtime.kb.version,
        ...(flag(rest, "project") ? { projectDir: flag(rest, "project")! } : {}),
        port,
        host,
      });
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
  const outPath = flag(args, "out");
  const output = `${JSON.stringify(response, null, 2)}\n`;
  if (outPath) {
    writeFileSync(outPath, output, "utf8");
  } else {
    process.stdout.write(output);
  }
  return response.ok ? 0 : 1;
}

function validateCommand(args: string[]): number {
  const file = args.find((arg) => !arg.startsWith("--"));
  if (!file) {
    process.stderr.write("validate requires a handoff file\n");
    return 1;
  }
  const projectDir = flag(args, "project");
  const report = validateHandoff(JSON.parse(readFileSync(file, "utf8")), {
    ...(projectDir ? { projectDir } : {}),
  });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return report.ok ? 0 : 1;
}

function validateDesignCommand(args: string[]): number {
  const file = args.find((arg) => !arg.startsWith("--"));
  if (!file) {
    process.stderr.write("validate-design requires a Design MD file\n");
    return 1;
  }
  const projectDir = flag(args, "project");
  const report = validateDesignMd(readFileSync(file, "utf8"), {
    ...(projectDir ? { projectDir } : {}),
  });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return report.ok ? 0 : 1;
}

function buildHandoffCommand(args: string[]): number {
  const file = args.find((arg) => !arg.startsWith("--"));
  if (!file) {
    process.stderr.write("build-handoff requires an input file\n");
    return 1;
  }
  const input = JSON.parse(readFileSync(file, "utf8")) as HandoffInput;
  const projectDir = flag(args, "project");
  const project = resolveProjectInput(input, projectDir);
  const handoff = buildHandoff({
    ...input,
    ...(project ? { project } : {}),
  });
  const out = flag(args, "out");
  const json = `${JSON.stringify(handoff, null, 2)}\n`;
  if (out) writeFileSync(out, json, "utf8");
  else process.stdout.write(json);
  return 0;
}

function resolveProjectInput(
  input: HandoffInput,
  projectDir: string | undefined,
): HandoffInput["project"] | undefined {
  if (!input.project) return projectDir ? { dir: projectDir } : undefined;
  if ("profile" in input.project) return input.project;
  if (!projectDir || !input.project.dir || isAbsolute(input.project.dir)) return input.project;
  return { ...input.project, dir: resolve(projectDir, input.project.dir) };
}

function statusCommand(args: string[]): number {
  const handoffId = args.find((arg) => !arg.startsWith("--"));
  const sqlitePath = flag(args, "sqlite");
  if (!handoffId) {
    process.stderr.write("status requires a handoff id\n");
    return 1;
  }
  if (!sqlitePath) {
    process.stderr.write("status requires --sqlite <file>\n");
    return 1;
  }
  const log = new SqliteEventLog(sqlitePath);
  const projection = log.project(handoffId);
  log.close();
  if (!projection) {
    process.stdout.write(`${JSON.stringify({ ok: false, error: "handoff not found" }, null, 2)}\n`);
    return 1;
  }
  process.stdout.write(
    `${JSON.stringify(
      {
        ok: true,
        handoff_id: projection.handoff_id,
        state: projection.state,
        ownership_returned: projection.state === "RETURNED",
        content_hash: projection.content_hash,
        created_at: projection.created_at,
        result: projection.result ?? null,
      },
      null,
      2,
    )}\n`,
  );
  return 0;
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
  const handoffFile = args.find((arg) => !arg.startsWith("--"));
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
  const handoffFile = args.find((arg) => !arg.startsWith("--"));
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
