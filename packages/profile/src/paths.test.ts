import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { FixedClock } from "@uigw/protocol";
import { afterAll, describe, expect, it } from "vitest";
import { detectProject } from "./detect";
import { relativePosix, toPosix } from "./fs-utils";

const clock = new FixedClock(Date.parse("2026-11-27T12:00:00.000Z"));
const tempDirs: string[] = [];

function makeTempProject(name: string): string {
  mkdirSync(".tmp", { recursive: true });
  const dir = mkdtempSync(join(".tmp", name));
  tempDirs.push(dir);
  mkdirSync(join(dir, "src", "components"), { recursive: true });
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "path-fixture",
      dependencies: { react: "^19.0.0", "react-dom": "^19.0.0" },
      devDependencies: { vite: "^5.0.0", "@vitejs/plugin-react": "^4.0.0" },
    }),
    "utf8",
  );
  writeFileSync(
    join(dir, "src", "components", "StatusCard.tsx"),
    "export function StatusCard() { return <div />; }\n",
    "utf8",
  );
  return dir;
}

afterAll(() => {
  for (const dir of tempDirs) rmSync(dir, { recursive: true, force: true });
});

describe("posix path normalization", () => {
  it("converts both separator styles to forward slashes", () => {
    expect(toPosix("src\\components\\StatusCard.tsx")).toBe("src/components/StatusCard.tsx");
    expect(toPosix("src/components/StatusCard.tsx")).toBe("src/components/StatusCard.tsx");
    expect(toPosix("C:\\project\\src\\App.tsx")).toBe("C:/project/src/App.tsx");
    expect(toPosix(toPosix("a\\b"))).toBe("a/b");
  });

  it("reports project-relative paths without a leading dot segment", () => {
    const root = join(".tmp", "root");
    expect(relativePosix(root, root)).toBe("");
    expect(relativePosix(root, join(root, "src", "components", "StatusCard.tsx"))).toBe(
      "src/components/StatusCard.tsx",
    );
    expect(relativePosix(root, join(root, "src", "components", "StatusCard.tsx"))).not.toContain("\\");
    expect(relativePosix(root, join(root, "src", "components", "StatusCard.tsx"))).not.toMatch(/^\.\//);
  });

  it.skipIf(process.platform !== "win32")("resolves a drive-letter root on Windows", () => {
    expect(relativePosix("C:\\project", "C:\\project\\src\\app.tsx")).toBe("src/app.tsx");
    expect(relativePosix("C:\\project", "C:\\project")).toBe("");
  });
});

describe("project detection path shapes", () => {
  it("detects a project in a directory whose name contains spaces", () => {
    const dir = makeTempProject("win path fixture ");
    const profile = detectProject(dir, { clock });
    expect(profile.framework.value).toBe("vite-react");
    expect(profile.local_components.value.map((component) => component.name)).toContain("StatusCard");
    for (const component of profile.local_components.value) {
      expect(component.file, "profile paths must be POSIX").not.toContain("\\");
    }
  });

  it("hashes an absolute root and the same root with a trailing separator identically", () => {
    const dir = makeTempProject("path-root-");
    const withoutSeparator = detectProject(dir, { clock });
    const withSeparator = detectProject(`${dir}${sep}`, { clock });
    expect(withSeparator.hash).toBe(withoutSeparator.hash);
    expect(withSeparator.framework.value).toBe(withoutSeparator.framework.value);
  });
});
