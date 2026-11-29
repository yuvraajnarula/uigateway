import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { buildKnowledgeBase, createDefaultAdapters, runConformance, supportedLibraries } from "@uigw/adapters";
import { compileDesignMd } from "@uigw/design-md";
import { ingestManifest } from "@uigw/kb";
import { compileScaffolds } from "@uigw/verifier";
import { defaultDesign, existingMuiDesign, greenfieldProfile, projectDir } from "../../../test/helpers";
import { detectProject } from "@uigw/profile";

describe("adapter conformance", () => {
  const adapters = createDefaultAdapters();
  const greenfield = greenfieldProfile();
  const design = compileDesignMd(defaultDesign());

  it("shadcn, MUI, Chakra and Mantine pass the same suite", () => {
    const kb = buildKnowledgeBase({ adapters, profile: greenfield });
    for (const adapter of adapters.filter((entry) => entry.capabilities.library !== "local")) {
      const report = runConformance(adapter, { kb, design, profile: greenfield });
      const failed = report.checks.filter((check) => !check.passed);
      expect(failed, `${adapter.capabilities.id}: ${JSON.stringify(failed)}`).toEqual([]);
    }
    expect(supportedLibraries(adapters)).toEqual([
      "shadcn",
      "mui",
      "chakra",
      "mantine",
      "nuxt-ui",
      "radix",
      "vue",
      "svelte",
      "angular",
      "solid",
      "bootstrap",
      "antd",
    ]);
  });

  it("pins a library version line on every adapter and entry", () => {
    const kb = buildKnowledgeBase({ adapters, profile: greenfield });
    for (const adapter of adapters) {
      for (const source of adapter.ingest({ profile: greenfield })) {
        expect(source.manifest.library_version, adapter.capabilities.id).toBeTruthy();
      }
    }
    for (const entry of kb.entries) {
      expect(entry.library_version, entry.component_id).toBeTruthy();
    }
    expect(kb.libraries.shadcn?.library_version).toBe("registry");
    expect(kb.libraries.mui?.library_version).toBe("6.x");
    const withLocal = buildKnowledgeBase({
      adapters,
      profile: detectProject(projectDir("existing-mui")),
    });
    expect(withLocal.libraries.local?.library_version).toBe("project");
  });

  it("detects an installed Chakra project and passes conformance there", () => {
    const profile = detectProject(projectDir("existing-chakra"));
    const kb = buildKnowledgeBase({ adapters, profile });
    const chakra = adapters.find((adapter) => adapter.capabilities.library === "chakra")!;
    const report = runConformance(chakra, { kb, design, profile });
    const failed = report.checks.filter((check) => !check.passed);
    expect(failed, JSON.stringify(failed)).toEqual([]);
    expect(kb.libraries.chakra?.availability).toBe("installed");
    expect(kb.libraryEntries("chakra").length).toBeGreaterThan(0);
  });

  it("detects Nuxt UI and unified Radix projects and passes conformance", () => {
    for (const [fixture, library, required] of [
      ["existing-nuxt-ui", "nuxt-ui", "UButton"],
      ["existing-radix", "radix", "Dialog.Root"],
    ] as const) {
      const profile = detectProject(projectDir(fixture));
      const kb = buildKnowledgeBase({ adapters, profile });
      const adapter = adapters.find((entry) => entry.capabilities.library === library)!;
      const report = runConformance(adapter, { kb, design, profile });
      expect(report.checks.filter((check) => !check.passed), `${library}: ${JSON.stringify(report.checks)}`).toEqual([]);
      expect(kb.libraries[library]?.availability).toBe("installed");
      expect(kb.libraryEntries(library).map((entry) => entry.name)).toContain(required);
    }
  });

  it("serves Chakra v2 flat exports and v3 dotted namespaces from one adapter", () => {
    const v2Profile = detectProject(projectDir("existing-chakra"));
    const v3Profile = detectProject(projectDir("existing-chakra-v3"));
    const chakra = adapters.find((adapter) => adapter.capabilities.library === "chakra")!;
    const v2Entries = chakra.ingest({ profile: v2Profile })[0]!.manifest.entries as Array<{ name: string }>;
    const v3Entries = chakra.ingest({ profile: v3Profile })[0]!.manifest.entries as Array<{ name: string }>;
    expect(v2Entries.some((entry) => entry.name === "Table")).toBe(true);
    expect(v2Entries.some((entry) => entry.name.includes("."))).toBe(false);
    expect(v3Entries.some((entry) => entry.name === "Table.Root")).toBe(true);
    expect(v3Entries.some((entry) => entry.name === "Table")).toBe(false);
    const kb = buildKnowledgeBase({ adapters, profile: v3Profile });
    const report = runConformance(chakra, { kb, design, profile: v3Profile });
    expect(report.checks.filter((check) => !check.passed), JSON.stringify(report.checks)).toEqual([]);
  });

  it("the local-components adapter passes conformance in an existing project", () => {
    const profile = detectProject(projectDir("existing-mui"));
    const local = adapters.find((adapter) => adapter.capabilities.library === "local")!;
    const kb = buildKnowledgeBase({ adapters, profile });
    const report = runConformance(local, {
      kb,
      design: compileDesignMd(existingMuiDesign()),
      profile,
    });
    expect(report.checks.filter((check) => !check.passed)).toEqual([]);
    expect(kb.libraryEntries("local").map((entry) => entry.name)).toContain("StatusCard");
    expect(kb.get("local/status-card")?.availability).toBe("local");
  });

  it("has no quarantined entries and passes the KB self-test", () => {
    const kb = buildKnowledgeBase({ adapters, profile: greenfield });
    expect(kb.reports.every((report) => report.quarantined.length === 0)).toBe(true);
    expect(kb.selfTest()).toEqual({ ok: true, failures: [] });
    expect(kb.libraries.shadcn?.license).toBe("MIT");
    expect(kb.libraries.mui?.source_tier).toBe("A");
    expect(kb.libraries.chakra?.source_tier).toBe("A");
    expect(kb.libraries.chakra?.license).toBe("MIT");
    expect(kb.libraries.shadcn?.source_tier).toBe("B");
    expect(kb.packageAllowlist()).toEqual(
      expect.arrayContaining(["shadcn", "@mui/material", "@chakra-ui/react"]),
    );
  });

  it("marks installed versus catalog libraries", () => {
    const existing = detectProject(projectDir("existing-mui"));
    const kb = buildKnowledgeBase({ adapters, profile: existing });
    expect(kb.libraries.mui?.availability).toBe("installed");
    expect(kb.libraries.shadcn?.availability).toBe("catalog");
  });

  it("quarantines tier D manifests rather than trusting them", () => {
    const result = ingestManifest({
      manifest: {
        library: "scraped",
        license: "unknown",
        source_tier: "D",
        verification_level: "advisory",
        package_name: "scraped-ui",
        entries: [{ component_id: "scraped/button", name: "Button" }],
      },
      availability: "catalog",
    });
    expect(result.entries).toEqual([]);
    expect(result.report.quarantined.length).toBe(1);
  });

  it("every KB entry produces a scaffold that type-checks", () => {
    const kb = buildKnowledgeBase({ adapters, profile: greenfield });
    const files = kb.entries.map((entry) => {
      const imports = entry.imports
        .map((spec) => {
          if (spec.names.includes("default")) {
            return `import ${entry.name} from "${spec.module}";`;
          }
          return `import { ${spec.names.join(", ")} } from "${spec.module}";`;
        })
        .join("\n");
      return {
        name: entry.component_id.replace(/[^a-z0-9]/g, "_"),
        code: [
          imports,
          `export function Demo() {\n  return <${entry.name} />;\n}`,
          "",
        ].join("\n"),
      };
    });
    const compilation = compileScaffolds(files);
    expect(compilation.diagnostics).toEqual([]);
    expect(compilation.compiled).toBe(true);
  });

  it("gates GA status on labeled eval data (no supported-on-paper adapters)", () => {
    // A GA adapter must be backed by labeled items, and an adapter that has
    // reached the promotion target must not be left experimental. This keeps
    // maturity honest: data decides the label, not the other way round.
    const GA_LABELED_ITEM_TARGET = 50;
    const golden = JSON.parse(
      readFileSync(join(process.cwd(), "evals", "fixtures", "golden-set.json"), "utf8"),
    ) as { items: Array<{ acceptable: string[] }> };
    const labeledByLibrary: Record<string, number> = {};
    for (const item of golden.items) {
      for (const componentId of item.acceptable) {
        const library = componentId.split("/")[0]!;
        labeledByLibrary[library] = (labeledByLibrary[library] ?? 0) + 1;
      }
    }

    const kb = buildKnowledgeBase({ adapters, profile: greenfield });
    for (const [library, meta] of Object.entries(kb.libraries)) {
      if (library === "local" || !meta.maturity) continue;
      const labeled = labeledByLibrary[library] ?? 0;
      if (meta.maturity === "ga") {
        expect(labeled, `${library} is GA but has ${labeled} labeled items`).toBeGreaterThanOrEqual(1);
      }
      if (labeled >= GA_LABELED_ITEM_TARGET) {
        expect(meta.maturity, `${library} has ${labeled} labeled items but is not GA`).toBe("ga");
      }
    }
  });

  it("reports drift between KB versions", () => {
    const before = buildKnowledgeBase({ adapters, profile: greenfield, version: "v1" });
    const after = buildKnowledgeBase({ adapters, profile: greenfield, version: "v2" });
    expect(before.diff(after)).toEqual({ added: [], removed: [], changed: [] });

    const trimmed = buildKnowledgeBase({
      adapters: addExtraEntry(adapters),
      profile: greenfield,
      version: "v3",
    });
    const drift = before.diff(trimmed);
    expect(drift.added.length).toBeGreaterThan(0);
  });
});

function addExtraEntry(adapters: ReturnType<typeof createDefaultAdapters>) {
  return adapters.map((adapter) => {
    if (adapter.capabilities.library !== "shadcn") return adapter;
    return {
      ...adapter,
      ingest: () => {
        const sources = adapter.ingest({});
        const source = sources[0]!;
        return [
          {
            ...source,
            manifest: {
              ...source.manifest,
              entries: [
                ...(source.manifest.entries as unknown[]),
                {
                  component_id: "shadcn/toggle",
                  name: "Toggle",
                  description: "Two-state toggle button",
                  intent_types: ["action"],
                  roles: ["toggle", "action"],
                  imports: [{ module: "@/components/ui/toggle", names: ["Toggle"] }],
                  props: [],
                  variants: [{ name: "variant", values: ["default", "outline"], default: "default" }],
                  slots: ["children"],
                  a11y: [],
                },
              ],
            },
          },
        ];
      },
    };
  });
}

