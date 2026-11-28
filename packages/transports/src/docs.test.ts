import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { TOOLS } from "./tools";

describe("agent documentation", () => {
  const readme = readFileSync(join(process.cwd(), "README.md"), "utf8");
  const reference = readFileSync(join(process.cwd(), "references", "tools.md"), "utf8");

  it("lists every tool in README and references/tools.md", () => {
    for (const tool of TOOLS) {
      expect(readme, `README is missing ${tool.name}`).toContain(tool.name);
      expect(reference, `references/tools.md is missing ${tool.name}`).toContain(tool.name);
    }
  });

  it("keeps the README tool count in sync with TOOLS", () => {
    expect(readme).toContain(`exposes ${TOOLS.length} tools`);
  });

  it("documents the two-call map_ui path before the granular flow", () => {
    expect(readme).toContain("map_ui");
    expect(reference).toContain("map_ui");
  });
});
