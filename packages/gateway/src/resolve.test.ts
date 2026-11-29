import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createDefaultAdapters } from "@uigw/adapters";
import { describe, expect, it } from "vitest";
import { greenfieldProfile, projectDir } from "../../../test/helpers";
import { collectInstallPackages, selectTargetAdapters } from "./resolve";

const adapters = createDefaultAdapters();

describe("selectTargetAdapters", () => {
  it("returns the preferred adapter when it is supported", () => {
    const selected = selectTargetAdapters(adapters, greenfieldProfile(), ["mui"], ["mui", "shadcn"]);
    expect(selected.map((adapter) => adapter.capabilities.library)).toEqual(["mui"]);
  });

  it("falls back to all adapters when nothing relevant is supported", () => {
    const selected = selectTargetAdapters(adapters, greenfieldProfile(), ["unknown"], ["mui"]);
    expect(selected.length).toBeGreaterThan(1);
  });
});

describe("collectInstallPackages", () => {
  it("maps a used library to its pinned package version", () => {
    const dir = projectDir("existing-mui");
    const packages = collectInstallPackages(dir, adapters, ["mui"]);
    const pkg = JSON.parse(
      readFileSync(join(dir, "package.json"), "utf8"),
    ) as { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
    expect(packages["@mui/material"]).toBe(
      pkg.dependencies?.["@mui/material"] ?? pkg.devDependencies?.["@mui/material"],
    );
  });

  it("returns an empty map without a project directory", () => {
    expect(collectInstallPackages(undefined, adapters, ["mui"])).toEqual({});
  });
});