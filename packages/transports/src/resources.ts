import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export interface ResourceDefinition {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export const RESOURCES: ResourceDefinition[] = [
  {
    uri: "ui-gateway://reference/design-md",
    name: "Design MD format",
    description: "Strict grammar, token rules, policy, constraints and satisfiability errors.",
    mimeType: "text/markdown",
  },
  {
    uri: "ui-gateway://reference/handoff",
    name: "Handoff schema and example",
    description: "Complete handoff fields, wireframe convention, intents and acceptance criteria.",
    mimeType: "text/markdown",
  },
  {
    uri: "ui-gateway://reference/outcomes",
    name: "Outcomes and reporting",
    description: "What each outcome means, what to ask the user, and how to report a result.",
    mimeType: "text/markdown",
  },
  {
    uri: "ui-gateway://reference/errors",
    name: "Error codes and retries",
    description: "Typed errors, retryability and the agent retry policy.",
    mimeType: "text/markdown",
  },
  {
    uri: "ui-gateway://reference/patterns",
    name: "Full-page patterns",
    description: "Page plan fields, dashboard pattern, required states and page checks.",
    mimeType: "text/markdown",
  },
  {
    uri: "ui-gateway://reference/composition",
    name: "Version-sensitive composition APIs",
    description: "MUI, Chakra, shadcn/Radix and Mantine APIs that change across majors, plus token projection.",
    mimeType: "text/markdown",
  },
  {
    uri: "ui-gateway://reference/tools",
    name: "Tool workflow and MCP setup",
    description: "Tool order, inputs, resources and how to launch the MCP server.",
    mimeType: "text/markdown",
  },
  {
    uri: "ui-gateway://example/design-md",
    name: "Example Design MD",
    description: "A valid Design MD for a small dashboard.",
    mimeType: "text/markdown",
  },
  {
    uri: "ui-gateway://example/handoff",
    name: "Example handoff",
    description: "A complete, hash-pinned handoff for the example Design MD.",
    mimeType: "application/json",
  },
];

const SKILL_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");

const FILE_BY_URI: Record<string, string> = {
  "ui-gateway://reference/design-md": "references/design-md.md",
  "ui-gateway://reference/handoff": "references/handoff.md",
  "ui-gateway://reference/outcomes": "references/outcomes.md",
  "ui-gateway://reference/errors": "references/errors.md",
  "ui-gateway://reference/patterns": "references/patterns.md",
  "ui-gateway://reference/composition": "references/composition-apis.md",
  "ui-gateway://reference/tools": "references/tools.md",
  "ui-gateway://example/design-md": "examples/design-md.md",
  "ui-gateway://example/handoff": "examples/handoff.json",
};

export function readResource(uri: string): string | undefined {
  const file = FILE_BY_URI[uri];
  if (!file) return undefined;
  try {
    return readFileSync(join(SKILL_ROOT, file), "utf8");
  } catch {
    return `Resource ${uri} is not available in this installation. Read the repository ${file} instead.`;
  }
}
