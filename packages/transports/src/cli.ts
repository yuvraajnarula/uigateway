#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";
import { checkFreshness } from "@uigw/kb";
import { deriveDesignMd } from "@uigw/design-md";
import {
  createGateway,
  renderPreview,
  validateDesignMd,
  validateHandoff,
} from "@uigw/gateway";
import { buildHandoff, figmaToIntents, type HandoffInput } from "@uigw/orchestrator";
import {
  InMemoryEventLog,
  SqliteEventLog,
  type GatewayResult,
  type SubmitResponse,
  type LayerTree,
  type LayerOperation,
  type ComponentInstance,
} from "@uigw/protocol";
import { detectProject } from "@uigw/profile";
import { labelCommand } from "./label";
import { startMcpServer } from "./mcp";
import { startMcpHttpServer } from "./mcp-http";
import { startHttpServer } from "./http";
import { createRuntime } from "./runtime";
import { cliModeInstructions, initProject } from "./init";
import { checkFiles } from "./check";
import { renderReceipt } from "./receipt";
import { outcomeExitCode } from "./exit-codes";
import { MCP_CLIENTS, renderMcpConfig, type McpClient } from "./mcp-config";

const USAGE = `ui-gateway <command> [options]

Commands:
  submit <handoff.json> [--project <dir>] [--sqlite <file>] [--strict]
  validate <handoff.json> [--project <dir>]
  validate-design <design.md> [--project <dir>]
  derive-design-md [--project <dir>] [--out <design.md>]
  check <paths...> [--project <dir>] [--design <design.md>] [--compile] [--text]
  import-figma <figma.json> [--out <intents.json>]
  receipt <handoff.json> [--project <dir>] [--out <receipt.html>]
  preview <result.json> [--out <preview.html>] [--title <text>]
  kb-freshness <library> --current <version> [--package <npm-name>] [--docs <url>]...
  build-handoff <input.json> [--out <handoff.json>] [--project <dir>]
  status <handoff_id> --sqlite <file>
  detect [<dir>]
  kb [--library <id>] [--project <dir>]
  label <items.jsonl> [--out <labels.jsonl>]
  mcp [--project <dir>] [--sqlite <file>] [--http] [--port <number>] [--host <string>] [--token <secret>]
  mcp:config [--project <dir>] [--client generic|claude|cursor|vscode|opencode]
  init [<dir>] [--project <dir>] [--client <id>] [--force] [--dry-run] [--print-skill]
  http [--project <dir>] [--port <number>] [--host <string>]
  layers list <handoff.json> [--project <dir>]
  layers apply <handoff.json> <operations.json> [--project <dir>]
  layers select <handoff.json> <selector> [--project <dir>]

Every command writes JSON to stdout. Exit codes:
  0 COMPLETED        1 REJECTED (input refused)   2 internal error
  3 NEEDS_INPUT      4 PARTIAL                   5 FAILED
  6 AMBIGUOUS        7 EXPIRED
Validation-only commands (validate, validate-design, check, kb, init) use 0 or 1.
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
    case "derive-design-md":
      return deriveDesignMdCommand(rest);
    case "check":
      return checkCommand(rest);
    case "import-figma":
      return importFigmaCommand(rest);
    case "receipt":
      return receiptCommand(rest);
    case "preview":
      return previewCommand(rest);
    case "kb-freshness":
      return kbFreshnessCommand(rest);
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
    case "mcp:config": {
      const client = parseClient(flag(rest, "client"));
      if (client === false) return 1;
      const project = resolve(flag(rest, "project") ?? rest.find((arg) => !arg.startsWith("--")) ?? ".");
      if (!existsSync(project)) {
        process.stderr.write(`project directory does not exist: ${project}\n`);
        return 1;
      }
      const rendered = renderMcpConfig({ project, ...(client ? { client } : {}) });
      process.stdout.write(`${JSON.stringify(rendered.config, null, 2)}\n`);
      process.stderr.write(`${rendered.instructions}\n`);
      return 0;
    }
    case "init": {
      const positional = rest.find((arg) => !arg.startsWith("--"));
      const project = resolve(flag(rest, "project") ?? positional ?? process.cwd());
      const client = parseClient(flag(rest, "client"));
      if (client === false) return 1;
      if (hasFlag(rest, "print-skill")) {
        process.stdout.write(cliModeInstructions(project));
        return 0;
      }
      const result = initProject({
        projectDir: project,
        ...(client ? { client } : {}),
        ...(hasFlag(rest, "force") ? { force: true } : {}),
        ...(hasFlag(rest, "dry-run") ? { dryRun: true } : {}),
      });
      process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
      return result.ok ? 0 : 1;
    }
    case "mcp": {
      const runtime = createRuntime({
        ...(flag(rest, "project") ? { projectDir: flag(rest, "project")! } : {}),
        ...(flag(rest, "sqlite") ? { sqlitePath: flag(rest, "sqlite")! } : {}),
      });
      const options = {
        gateway: runtime.gateway,
        kb: runtime.kb,
        kbVersion: runtime.kb.version,
        ...(flag(rest, "project") ? { projectDir: flag(rest, "project")! } : {}),
      };
      if (hasFlag(rest, "http")) {
        const port = Number(flag(rest, "port") ?? 3456);
        if (!Number.isInteger(port) || port < 0 || port > 65535) {
          process.stderr.write(`mcp --http: invalid --port ${flag(rest, "port")}\n`);
          return 2;
        }
        const token = flag(rest, "token") ?? process.env.UI_GATEWAY_TOKEN;
        startMcpHttpServer({
          ...options,
          port,
          host: flag(rest, "host") ?? "0.0.0.0",
          ...(token ? { token } : {}),
        });
        return -1;
      }
      startMcpServer(options);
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
    writeOut(outPath, output);
  } else {
    process.stdout.write(output);
  }
  return outcomeExitCode(response.outcome);
}

function removeFlagValues(args: string[], name: string): string[] {
  const values: string[] = [];
  for (let index = 0; index < args.length; index += 1) {
    const next = args[index + 1];
    if (args[index] === `--${name}` && next && !next.startsWith("--")) values.push(next);
  }
  return values;
}

/**
 * Write an artifact and confirm the path on stderr. stdout stays machine
 * readable, and a caller can always tell whether the file was written.
 */
function writeOut(path: string, content: string): void {
  writeFileSync(path, content, "utf8");
  process.stderr.write(`wrote ${path}\n`);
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

function deriveDesignMdCommand(args: string[]): number {
  const projectDir = flag(args, "project") ?? args.find((arg) => !arg.startsWith("--")) ?? process.cwd();
  const profile = detectProject(projectDir);
  const result = deriveDesignMd(projectDir, {
    libraries: profile.libraries.value.map((library) => library.id),
    supportedLibraries: createDefaultAdapters().map((adapter) => adapter.capabilities.library),
    mode: profile.mode,
  });
  const out = flag(args, "out");
  if (out) writeOut(out, result.design_md);
  else process.stdout.write(result.design_md);
  process.stderr.write(
    `inferred ${result.inferred.length}, defaults ${result.defaults.length}, sources ${result.sources.join(", ") || "none"}\n`,
  );
  for (const question of result.questions) process.stderr.write(`? ${question}\n`);
  return result.ok ? 0 : 1;
}

function importFigmaCommand(args: string[]): number {
  const file = args.find((arg) => !arg.startsWith("--"));
  if (!file) {
    process.stderr.write("import-figma requires a Figma JSON export\n");
    return 1;
  }
  const result = figmaToIntents(JSON.parse(readFileSync(file, "utf8")));
  const json = `${JSON.stringify(result, null, 2)}\n`;
  const out = flag(args, "out");
  if (out) writeOut(out, json);
  else process.stdout.write(json);
  return result.intents.length > 0 ? 0 : 1;
}

function checkCommand(args: string[]): number {
  const paths = args.filter((arg) => !arg.startsWith("--"));
  if (paths.length === 0) {
    process.stderr.write("check requires at least one file or directory\n");
    return 1;
  }
  const projectDir = flag(args, "project") ?? process.cwd();
  const report = checkFiles({
    paths,
    projectDir,
    ...(flag(args, "design") ? { designPath: flag(args, "design")! } : {}),
    ...(hasFlag(args, "compile") ? { compile: true } : {}),
  });
  if (!hasFlag(args, "text")) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report.ok ? 0 : 1;
  }
  for (const finding of report.findings) {
    const location = finding.line ? `${finding.file}:${finding.line}` : finding.file;
    process.stdout.write(`${location}  ${finding.severity}  ${finding.code}  ${finding.message}\n`);
  }
  process.stdout.write(
    `checked ${report.checked.length} file(s); ${report.summary.errors} error(s), ${report.summary.warnings} warning(s); design=${report.design_path ?? "none"}\n`,
  );
  return report.ok ? 0 : 1;
}

async function receiptCommand(args: string[]): Promise<number> {
  const file = args.find((arg) => !arg.startsWith("--"));
  const resultPath = flag(args, "result");
  if (!file && !resultPath) {
    process.stderr.write("receipt requires a handoff file or --result <result.json>\n");
    return 1;
  }
  let result;
  if (resultPath) {
    const raw = JSON.parse(readFileSync(resultPath, "utf8")) as Record<string, unknown>;
    result = (raw.result ?? raw) as Parameters<typeof renderReceipt>[0];
  } else {
    const handoff = JSON.parse(readFileSync(file!, "utf8"));
    const projectDir = flag(args, "project");
    const profile = projectDir ? detectProject(projectDir) : undefined;
    const gateway = createGateway({
      eventLog: new InMemoryEventLog(),
      ...(projectDir ? { projectDir } : {}),
      ...(profile ? { kb: buildKnowledgeBase({ profile }) } : {}),
    });
    const response = await gateway.submit(handoff);
    if (!response.result) {
      process.stdout.write(`${JSON.stringify(response, null, 2)}\n`);
      return outcomeExitCode(response.outcome);
    }
    result = response.result;
  }
  const html = renderReceipt(result);
  const out = flag(args, "out");
  if (out) writeOut(out, html);
  else process.stdout.write(html);
  return 0;
}

/**
 * Renders a gateway result (or submit response) as static HTML. This never
 * submits a handoff: preview is for inspecting an existing result.
 */
function previewCommand(args: string[]): number {
  const file = args.find((arg) => !arg.startsWith("--"));
  if (!file) {
    process.stderr.write("preview requires a result or submit-response JSON file\n");
    return 1;
  }
  const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown> & {
    ok?: unknown;
    outcome?: unknown;
    design_md?: unknown;
    result?: unknown;
  };
  if (typeof raw.design_md === "string") {
    process.stderr.write(
      "preview expects a gateway result, not a handoff; submit the handoff first (or run receipt)\n",
    );
    return 1;
  }
  const result = (raw.result ?? raw) as GatewayResult;

  if (typeof result.outcome !== "string" || !Array.isArray(result.intents)) {
    process.stderr.write("preview did not find a gateway result in this file\n");
    return 1;
  }

  const input =
    raw.ok === false && typeof raw.outcome === "string"
      ? (raw as unknown as SubmitResponse)
      : result;
  const title = flag(args, "title") ?? `UI Gateway preview: ${result.outcome}`;
  const html = renderPreview(input, { title });
  const out = flag(args, "out");
  if (out) writeOut(out, html);
  else process.stdout.write(html);
  return 0;
}

/**
 * Web-grounded freshness check. Prints proposals and citations; it never
 * edits the KB, installs anything or opens a pull request.
 */
async function kbFreshnessCommand(args: string[]): Promise<number> {
  const library = args.find((arg) => !arg.startsWith("--"));
  const current = flag(args, "current");
  if (!library || !current) {
    process.stderr.write(
      "kb-freshness requires a library and --current <version>, for example:\n  kb-freshness mui --current 6.4.0\n",
    );
    return 1;
  }
  const kb = buildKnowledgeBase({ adapters: createDefaultAdapters() });
  const packageName = flag(args, "package") ?? kb.libraries[library]?.package_name;
  if (!packageName) {
    process.stderr.write(
      `unknown library "${library}" without a package name; pass --package <npm-name>\n`,
    );
    return 1;
  }
  const docsUrls: string[] = removeFlagValues(args, "docs");
  const extraHosts = removeFlagValues(args, "official");
  const sourceHost = kb.libraries[library]?.source_url;
  const officialHosts = [
    ...(sourceHost ? [new URL(sourceHost).hostname] : []),
    ...extraHosts,
  ];
  const report = await checkFreshness(
    {
      library,
      package_name: packageName,
      current_version: current,
      ...(officialHosts.length > 0 ? { official_hosts: officialHosts } : {}),
      ...(docsUrls.length > 0 ? { docs_urls: docsUrls } : {}),
    },
    {
      fetch: async (url) => {
        const response = await fetch(url, {
          headers: { accept: "application/json, text/html" },
        });
        return { status: response.status, body: await response.text() };
      },
    },
  );
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return report.fresh ? 0 : 1;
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
  if (out) writeOut(out, json);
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
  if (!response.result) {
    process.stdout.write(`${JSON.stringify(response, null, 2)}\n`);
    return outcomeExitCode(response.outcome);
  }
  const layerTree = (response.result as { layerTree?: LayerTree }).layerTree;
  process.stdout.write(`${JSON.stringify({ ok: response.ok, outcome: response.outcome, layerTree }, null, 2)}\n`);
  return outcomeExitCode(response.outcome);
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
  if (!response.result) {
    process.stdout.write(`${JSON.stringify(response, null, 2)}\n`);
    return outcomeExitCode(response.outcome);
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
  if (!response.result) {
    process.stdout.write(`${JSON.stringify(response, null, 2)}\n`);
    return outcomeExitCode(response.outcome);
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

function parseClient(value: string | undefined): McpClient | undefined | false {
  if (value === undefined) return undefined;
  if (!MCP_CLIENTS.includes(value as McpClient)) {
    process.stderr.write(
      `unknown client "${value}"; use one of ${MCP_CLIENTS.join(", ")}\n`,
    );
    return false;
  }
  return value as McpClient;
}

main()
  .then((code) => {
    if (code >= 0) process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`${(error as Error).stack ?? String(error)}\n`);
    process.exitCode = 2;
  });
