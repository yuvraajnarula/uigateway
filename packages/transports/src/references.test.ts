import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ErrorCodeSchema, OutcomeSchema } from "@uigw/protocol";
import { describe, expect, it } from "vitest";
import { RESOURCES, readResource } from "./resources";
import { TOOLS } from "./tools";

const repoRoot = resolve(fileURLToPath(import.meta.url), "../../../..");

function reference(relativePath: string): string {
  return readFileSync(resolve(repoRoot, relativePath), "utf8");
}

/**
 * Guards the agent-facing contract against drift: a new error code, outcome or
 * tool must be documented, and every advertised MCP resource must resolve to a
 * file that exists.
 */
describe("agent references", () => {
  it("documents every protocol error code in references/errors.md", () => {
    const errors = reference("references/errors.md");
    const missing = ErrorCodeSchema.options.filter((code) => !errors.includes(`\`${code}\``));
    expect(missing, `undocumented error codes: ${missing.join(", ")}`).toEqual([]);
  });

  it("documents every outcome in references/outcomes.md", () => {
    const outcomes = reference("references/outcomes.md");
    const missing = OutcomeSchema.options.filter((outcome) => !outcomes.includes(outcome));
    expect(missing, `undocumented outcomes: ${missing.join(", ")}`).toEqual([]);
  });

  it("documents every tool in references/tools.md and SKILL.md", () => {
    const toolsReference = reference("references/tools.md");
    const skill = reference("SKILL.md");
    const notInReference = TOOLS.map((tool) => tool.name).filter(
      (name) => !toolsReference.includes(`\`${name}\``),
    );
    const notInSkill = TOOLS.map((tool) => tool.name).filter((name) => !skill.includes(name));
    expect(notInReference, `tools missing from references/tools.md: ${notInReference.join(", ")}`).toEqual(
      [],
    );
    expect(notInSkill, `tools missing from SKILL.md: ${notInSkill.join(", ")}`).toEqual([]);
  });

  it("advertises only resources that resolve to a shipped file", () => {
    const unresolved = RESOURCES.filter((resource) => {
      const content = readResource(resource.uri);
      return content === undefined || content.includes("is not available in this installation");
    }).map((resource) => resource.uri);
    expect(unresolved, `unresolved resources: ${unresolved.join(", ")}`).toEqual([]);
  });
});
