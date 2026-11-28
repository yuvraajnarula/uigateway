import { cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { detectProject, profileNeedsInput } from "@uigw/profile";
import { detectClient, mergeMcpConfig, readJsonIfPresent, renderMcpConfig, type McpClient } from "./mcp-config";
import { packageRoot } from "./paths";

export interface InitOptions {
  projectDir: string;
  client?: McpClient;
  force?: boolean;
  dryRun?: boolean;
}

export interface InitResult {
  ok: boolean;
  project: string;
  client: McpClient;
  config_path: string;
  config: Record<string, unknown>;
  skill_path: string;
  copied: string[];
  profile: ReturnType<typeof detectProject> | null;
  needs_input: string[];
  notes: string[];
}

const SKILL_ASSETS = ["SKILL.md", "references", "examples"];

/**
 * One-command setup. Writes the MCP config for the detected client and copies
 * the skill assets next to the project. The gateway itself never writes; this
 * is the CLI installer, and `--dry-run` keeps it read-only.
 */
export function initProject(options: InitOptions): InitResult {
  const project = resolve(options.projectDir);
  const client = options.client ?? detectClient(project);
  const rendered = renderMcpConfig({ client, project });
  const targetPath = join(project, rendered.target);
  const existing = readJsonIfPresent(targetPath);
  const config = options.force ? rendered.config : mergeMcpConfig(existing, rendered.config);

  let profile: InitResult["profile"] = null;
  let needsInput: string[] = [];
  const notes: string[] = [];
  try {
    profile = detectProject(project);
    needsInput = profileNeedsInput(profile);
  } catch (error) {
    notes.push(`project detection failed: ${(error as Error).message}`);
  }

  const root = packageRoot();
  const skillPath = join(project, ".ui-gateway", "skill");
  const copied: string[] = [];
  for (const asset of SKILL_ASSETS) {
    const source = join(root, asset);
    if (!existsSync(source)) {
      notes.push(`skill asset missing from this installation: ${asset}`);
      continue;
    }
    copied.push(asset);
    if (options.dryRun) continue;
    const destination = join(skillPath, asset);
    mkdirSync(asset === "SKILL.md" ? skillPath : destination, { recursive: true });
    cpSync(source, destination, { recursive: true, force: true });
  }

  // Claude Code reads project skills from .claude/skills/<name>/SKILL.md.
  if (client === "claude" && !options.dryRun) {
    const claudeSkill = join(project, ".claude", "skills", "ui-gateway");
    mkdirSync(claudeSkill, { recursive: true });
    for (const asset of SKILL_ASSETS) {
      const source = join(root, asset);
      if (!existsSync(source)) continue;
      cpSync(source, join(claudeSkill, asset), { recursive: true, force: true });
    }
    notes.push(`copied the skill to ${join(".claude", "skills", "ui-gateway")}`);
  }

  if (!options.dryRun) {
    mkdirSync(join(targetPath, ".."), { recursive: true });
    writeFileSync(targetPath, `${JSON.stringify(config, null, 2)}\n`, "utf8");
    if (options.force) {
      notes.push("--force was set; the rendered ui-gateway entry replaced an existing one");
    }
  }

  if (needsInput.length > 0) {
    notes.push("ask the user these questions before building a handoff: " + needsInput.join("; "));
  }

  return {
    ok: true,
    project,
    client,
    config_path: targetPath,
    config,
    skill_path: skillPath,
    copied,
    profile,
    needs_input: needsInput,
    notes,
  };
}

/**
 * Lean skill-only mode instructions. Printed by `init --mode cli` and stored so
 * clients without MCP can still drive the same gateway.
 */
export function cliModeInstructions(project: string): string {
  const root = packageRoot();
  const skill = join(root, "SKILL.md");
  const content = existsSync(skill) ? readFileSync(skill, "utf8") : "";
  return [
    "# UI Gateway without MCP",
    "",
    "Use the CLI instead of tools. Every command writes JSON to stdout.",
    "",
    "```bash",
    `npx ui-gateway detect ${project}`,
    `npx ui-gateway kb --project ${project} --library shadcn`,
    `npx ui-gateway derive-design-md --project ${project} --out DESIGN.md`,
    `npx ui-gateway validate-design DESIGN.md --project ${project}`,
    `npx ui-gateway build-handoff input.json --project ${project} --out handoff.json`,
    `npx ui-gateway validate handoff.json --project ${project}`,
    `npx ui-gateway submit handoff.json --project ${project}`,
    "```",
    "",
    content
      ? "The full skill workflow (same rules, CLI calls substituted for MCP calls) follows."
      : "Read SKILL.md from the package for the full workflow.",
    "",
    content,
  ].join("\n");
}
