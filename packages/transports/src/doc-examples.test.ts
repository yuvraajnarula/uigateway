import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { buildKnowledgeBase } from "@uigw/adapters";
import { importDesignTokens } from "@uigw/design-md";
import { validateDesignMd, validateHandoff } from "@uigw/gateway";
import { buildHandoff } from "@uigw/orchestrator";
import { IntentSchema, PagePlanSchema, hashDesignMd } from "@uigw/protocol";
import { describe, expect, it } from "vitest";
import { renderMcpConfig } from "./mcp-config";
import { TOOLS } from "./tools";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const referenceDir = join(repoRoot, "references");

const DOC_FILES = [
  "README.md",
  "SKILL.md",
  "examples/README.md",
  ...readdirSync(referenceDir)
    .filter((name) => name.endsWith(".md"))
    .sort()
    .map((name) => `references/${name}`),
];

function doc(relativePath: string): string {
  return readFileSync(join(repoRoot, relativePath), "utf8");
}

interface Fence {
  file: string;
  line: number;
  lang: string;
  body: string;
}

/** Fenced code blocks with the line their opening fence is on. */
function fencedBlocks(file: string, markdown: string): Fence[] {
  const blocks: Fence[] = [];
  let open: { line: number; lang: string; body: string[] } | null = null;
  markdown.split(/\r?\n/).forEach((line, index) => {
    if (!open) {
      const opening = /^```([\w-]*)\s*$/.exec(line.trim());
      if (opening) open = { line: index + 1, lang: opening[1] ?? "", body: [] };
      return;
    }
    if (line.trim() === "```") {
      const { line: start, lang, body } = open;
      blocks.push({ file, line: start, lang, body: body.join("\n") });
      open = null;
      return;
    }
    open.body.push(line);
  });
  return blocks;
}

const ALL_FENCES = DOC_FILES.flatMap((file) => fencedBlocks(file, doc(file)));
const ALL_TEXT = DOC_FILES.map((file) => ({ file, text: doc(file) }));

function where(fence: Fence): string {
  return `${fence.file}:${fence.line}`;
}

describe("doc examples", () => {
  it("documents only CLI commands that exist", () => {
    const usage = /const USAGE = `([\s\S]*?)`;/.exec(doc("packages/transports/src/cli.ts"));
    expect(usage, "could not read USAGE from cli.ts").not.toBeNull();
    const commands = new Set(
      [...usage![1]!.matchAll(/^ {2}([a-z][\w:-]*)/gm)].map((match) => match[1]!),
    );
    expect(commands.size).toBeGreaterThan(5);

    const problems: string[] = [];
    for (const { file, text } of ALL_TEXT) {
      for (const match of text.matchAll(/\bui-gateway[ \t]+([a-zA-Z][\w:-]*)/g)) {
        const command = match[1]!;
        if (!commands.has(command)) problems.push(`${file}: unknown command "ui-gateway ${command}"`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("calls only tools that exist", () => {
    const names = new Set(TOOLS.map((tool) => tool.name));
    const problems: string[] = [];
    for (const { file, text } of ALL_TEXT) {
      for (const match of text.matchAll(/\b([a-z][a-z0-9_]*)\(\{/g)) {
        const identifier = match[1]!;
        if (!names.has(identifier)) problems.push(`${file}: "${identifier}({...})" is not a tool`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("points at repository paths that exist", () => {
    const pathPattern = /`((?:references|examples|docs|packages|scripts|evals|templates|site)\/[^`\s]+)`/g;
    const problems: string[] = [];
    for (const { file, text } of ALL_TEXT) {
      for (const match of text.matchAll(pathPattern)) {
        const path = match[1]!;
        if (path.includes("<") || path.includes("*") || path.endsWith("/")) continue;
        // Generated, gitignored artifacts (eval reports, temp files) are written
        // by running the evals and do not exist in a fresh checkout.
        if (path.startsWith("evals/out/") || path.startsWith(".tmp/")) continue;
        if (!existsSync(join(repoRoot, path))) problems.push(`${file}: missing path "${path}"`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("Design MD examples compile and validate", () => {
    const blocks = ALL_FENCES.filter(
      (fence) => fence.lang === "markdown" && fence.body.includes("# Design MD"),
    );
    expect(blocks.length, "no Design MD example found in the docs").toBeGreaterThan(0);

    const problems: string[] = [];
    for (const block of blocks) {
      const report = validateDesignMd(block.body);
      if (!report.ok) {
        problems.push(`${where(block)}: ${report.design_errors.map((error) => error.message).join("; ")}`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("JSON examples validate against what they illustrate", () => {
    const problems: string[] = [];
    let validated = 0;
    for (const block of ALL_FENCES.filter((fence) => fence.lang === "json")) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(block.body);
      } catch (error) {
        problems.push(`${where(block)}: invalid JSON (${(error as Error).message})`);
        continue;
      }
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        problems.push(`${where(block)}: expected a JSON object`);
        continue;
      }
      const value = parsed as Record<string, unknown>;

      // Ellipses and angle-bracket placeholders mean the block is a fragment:
      // it must stay parseable, but it cannot be validated as a whole document.
      if (/\.\.\.|<[^>]+>/.test(block.body)) continue;

      if ("$design" in value) continue; // covered by the DTCG test below
      if ("mcpServers" in value) continue; // covered by the MCP config test below

      validated += 1;
      if ("primary_task" in value || "regions" in value) {
        const pagePlan = PagePlanSchema.safeParse(value);
        if (!pagePlan.success) {
          problems.push(`${where(block)}: page plan ${pagePlan.error.issues[0]?.message ?? "is invalid"}`);
        }
        continue;
      }
      if ("schema_version" in value && "handoff_id" in value) {
        const report = validateHandoff(value);
        if (!report.ok) problems.push(`${where(block)}: handoff ${report.errors.map((error) => error.message).join("; ")}`);
        continue;
      }
      if ("id" in value && "intent_type" in value) {
        const intent = IntentSchema.safeParse(value);
        if (!intent.success) {
          problems.push(`${where(block)}: intent ${intent.error.issues[0]?.message ?? "is invalid"}`);
        }
        continue;
      }

      problems.push(
        `${where(block)}: unclassified JSON example; add a check for it in doc-examples.test.ts`,
      );
    }
    expect(validated, "every JSON example is a fragment; nothing was validated").toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });

  it("the DTCG example produces the documented Design MD fragment", () => {
    const problems: string[] = [];
    const blocks = ALL_FENCES.filter((fence) => fence.lang === "json");
    let checked = 0;
    for (const block of blocks) {
      if (!block.body.includes('"$design"')) continue;
      checked += 1;
      const result = importDesignTokens(block.body);
      if (!result.ok) {
        problems.push(`${where(block)}: ${result.errors.map((error) => error.message).join("; ")}`);
        continue;
      }
      const documented = ALL_FENCES.find(
        (fence) => fence.file === block.file && fence.line > block.line && fence.lang === "markdown",
      );
      if (!documented) {
        problems.push(`${where(block)}: no "Produces:" block follows the DTCG example`);
        continue;
      }
      if (documented.body.trim() !== result.design_md.trim()) {
        problems.push(
          `${where(documented)}: documented output does not match importDesignTokens\n` +
            `documented:\n${documented.body.trim()}\nactual:\n${result.design_md.trim()}`,
        );
      }
    }
    expect(checked, "no DTCG example found in the docs").toBeGreaterThan(0);
    expect(problems).toEqual([]);
  });

  it("the MCP config example matches the renderer", () => {
    const project = "/absolute/path/to/your/app";
    const rendered = renderMcpConfig({ project }).config;
    const documented = ALL_FENCES.filter(
      (fence) => fence.lang === "json" && fence.body.includes('"mcpServers"'),
    );
    expect(documented.length, "no MCP config example found in the docs").toBeGreaterThan(0);
    for (const block of documented) {
      expect(JSON.parse(block.body), where(block)).toEqual(rendered);
    }
  });

  it("documented KB versions match the KB the gateway builds", () => {
    const version = buildKnowledgeBase().version;
    const problems: string[] = [];
    for (const { file, text } of ALL_TEXT) {
      for (const match of text.matchAll(/kb-\d{4}\.\d+\.\d+/g)) {
        if (match[0] !== version) problems.push(`${file}: pins "${match[0]}" but the KB is "${version}"`);
      }
    }
    expect(problems).toEqual([]);
  });

  it("ships example handoffs that validate", () => {
    const files = readdirSync(join(repoRoot, "examples")).filter((name) => name.endsWith(".json"));
    const problems: string[] = [];
    for (const name of files) {
      const parsed = JSON.parse(doc(`examples/${name}`)) as Record<string, unknown>;
      if (!("schema_version" in parsed) || !("handoff_id" in parsed)) continue;
      const report = validateHandoff(parsed);
      if (!report.ok) problems.push(`examples/${name}: ${report.errors.map((error) => error.message).join("; ")}`);
    }
    expect(problems).toEqual([]);
  });

  it("ships examples that are reproducible from their input", () => {
    const handoff = JSON.parse(doc("examples/handoff.json")) as Record<string, unknown>;

    const design = validateDesignMd(doc("examples/design-md.md"));
    expect(design.design_errors, "examples/design-md.md does not compile").toEqual([]);
    expect(design.ok).toBe(true);

    const input = JSON.parse(doc("examples/handoff-input.json")) as Parameters<typeof buildHandoff>[0];
    const rebuilt = buildHandoff(input);
    expect(
      handoff.design_md_hash,
      "examples/handoff.json was not built from examples/handoff-input.json",
    ).toBe(hashDesignMd(rebuilt.design_md));
    expect(
      handoff.design_md,
      "examples/handoff.json embeds a different Design MD than examples/handoff-input.json",
    ).toBe(rebuilt.design_md);
    expect(validateHandoff(rebuilt).errors).toEqual([]);
  });
});
