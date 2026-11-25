import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { FixedClock, hashProfile } from "@uigw/protocol";
import { analyzeDesignConflicts, detectProject, profileNeedsInput } from "@uigw/profile";
import { compileDesignMd } from "@uigw/design-md";
import { existingMuiDesign, projectDir } from "../../../test/helpers";

const clock = new FixedClock(Date.parse("2026-11-24T10:00:00.000Z"));
const tempDirs: string[] = [];

function makeTempProject(files: Record<string, string>): string {
  mkdirSync(".tmp", { recursive: true });
  const dir = mkdtempSync(join(".tmp", "profile-"));
  tempDirs.push(dir);
  for (const [relative, content] of Object.entries(files)) {
    const target = join(dir, relative);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, content, "utf8");
  }
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("project profile detector", () => {
  it("detects a greenfield React project", () => {
    const profile = detectProject(projectDir("greenfield-react"), { clock });
    expect(profile.mode).toBe("greenfield");
    expect(profile.framework.value).toBe("vite-react");
    expect(profile.libraries.value).toEqual([]);
    expect(profile.hash).toBe(hashProfile(profile));
    expect(profileNeedsInput(profile)).toEqual([]);
  });

  it("detects an existing MUI project with local components and skills", () => {
    const profile = detectProject(projectDir("existing-mui"), { clock });
    expect(profile.mode).toBe("existing");
    expect(profile.framework.value).toBe("next");
    expect(profile.libraries.value.map((library) => library.id)).toContain("mui");
    expect(profile.styling.value).toContain("css-in-js");

    const statusCard = profile.local_components.value.find((component) => component.name === "StatusCard");
    expect(statusCard).toBeDefined();
    expect(statusCard!.props).toEqual([
      { name: "title", optional: false },
      { name: "status", optional: true },
      { name: "children", optional: true },
    ]);

    const agents = profile.skills.value.find((skill) => skill.path === "AGENTS.md");
    expect(agents?.rules.length).toBeGreaterThan(0);

    // The convention file agrees with the Design MD, so it produces no conflict.
    const design = compileDesignMd(existingMuiDesign());
    const conflicts = analyzeDesignConflicts(profile, design);
    expect(conflicts.some((conflict) => conflict.kind === "skill_vs_design")).toBe(false);

    const contradictory = compileDesignMd(
      "# X\n\n## Preferences\n- preferred_libraries: shadcn\n\n## Hard constraints\n- forbid_pattern: gradient\n",
    );
    const disagreement = analyzeDesignConflicts(profile, contradictory);
    expect(disagreement.some((conflict) => conflict.kind === "skill_vs_design")).toBe(true);
  });

  it("detects a project relative to the current directory without mangling paths", () => {
    const original = process.cwd();
    try {
      process.chdir(projectDir("existing-mui"));
      const profile = detectProject(".", { clock });
      expect(profile.skills.value.some((skill) => skill.path === "AGENTS.md")).toBe(true);
      expect(
        profile.local_components.value.some(
          (component) => component.file === "src/components/StatusCard.tsx",
        ),
      ).toBe(true);
    } finally {
      process.chdir(original);
    }
  });

  it("detects shadcn conventions and resolves component import aliases", () => {
    const profile = detectProject(projectDir("existing-shadcn"), { clock });
    expect(profile.mode).toBe("existing");
    expect(profile.framework.value).toBe("next");
    expect(profile.libraries.value.map((library) => library.id)).toContain("shadcn");
    expect(profile.styling.value).toContain("tailwind");
    const button = profile.local_components.value.find((component) => component.name === "Button");
    expect(button?.import_path).toBe("@/components/ui/button");
  });

  it("detects monorepo workspaces", () => {
    const dir = makeTempProject({
      "package.json": JSON.stringify({ name: "mono", private: true, workspaces: ["packages/*"] }),
      "packages/app/package.json": JSON.stringify({
        name: "app",
        dependencies: { react: "^19.0.0", "@mui/material": "^6.0.0" },
      }),
      "packages/app/src/components/Widget.tsx":
        "export function Widget({ label }: { label: string }) { return <span>{label}</span>; }\n",
    });
    const profile = detectProject(dir, { clock });
    expect(profile.mode).toBe("existing");
    expect(profile.libraries.value.map((library) => library.id)).toContain("mui");
    expect(profile.local_components.value.map((component) => component.name)).toContain("Widget");
  });

  it("asks when the project is too uncertain to act on", () => {
    const dir = makeTempProject({
      "package.json": JSON.stringify({ name: "mystery", private: true, dependencies: { "left-pad": "^1.0.0" } }),
    });
    const profile = detectProject(dir, { clock });
    expect(profile.framework.value).toBe("unknown");
    expect(profileNeedsInput(profile).length).toBeGreaterThan(0);
  });

  it("records a conflict when the mode is overridden", () => {
    const profile = detectProject(projectDir("existing-mui"), { mode: "greenfield", clock });
    expect(profile.mode).toBe("greenfield");
    expect(profile.conflicts.some((conflict) => conflict.sources.includes("flag:mode"))).toBe(true);
  });

  it("flags two styling systems instead of picking one", () => {
    const dir = makeTempProject({
      "package.json": JSON.stringify({
        name: "mixed",
        private: true,
        dependencies: { react: "^19.0.0", tailwindcss: "^3.4.0", "@emotion/react": "^11.0.0" },
      }),
      "tailwind.config.js": "module.exports = {};\n",
    });
    const profile = detectProject(dir, { clock });
    expect(profile.styling.value).toEqual(expect.arrayContaining(["tailwind", "css-in-js"]));
    expect(profile.conflicts.some((conflict) => conflict.kind === "styling_systems")).toBe(true);
  });
});
