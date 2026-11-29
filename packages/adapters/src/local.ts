import type { ComponentEntry, KbSource } from "@uigw/kb";
import type { IntentType, LocalComponentRef, ProjectProfile } from "@uigw/protocol";
import { extractImportModules } from "./imports";
import { manifestSource, type AdapterDetection, type AdapterVerification, type LibraryAdapter } from "./types";

interface NameHint {
  pattern: RegExp;
  intent_types: IntentType[];
  roles: string[];
}

const NAME_HINTS: NameHint[] = [
  { pattern: /button|action|submit/i, intent_types: ["action", "form"], roles: ["action", "submit", "trigger"] },
  { pattern: /input|field|textbox|search/i, intent_types: ["form"], roles: ["text-input", "field"] },
  { pattern: /select|combobox|dropdown/i, intent_types: ["form"], roles: ["select", "choice"] },
  { pattern: /checkbox|radio/i, intent_types: ["form"], roles: ["checkbox", "choice"] },
  { pattern: /switch|toggle/i, intent_types: ["form"], roles: ["switch", "toggle"] },
  { pattern: /form/i, intent_types: ["form"], roles: ["form"] },
  { pattern: /table|datagrid|list/i, intent_types: ["data_display"], roles: ["data-table", "list"] },
  { pattern: /card|panel|surface/i, intent_types: ["layout", "content"], roles: ["surface", "container"] },
  { pattern: /dialog|modal|drawer|sheet/i, intent_types: ["overlay"], roles: ["dialog", "modal"] },
  { pattern: /alert|toast|banner|notice/i, intent_types: ["feedback"], roles: ["alert", "message"] },
  { pattern: /badge|chip|tag|pill/i, intent_types: ["feedback", "content"], roles: ["status", "label"] },
  { pattern: /tabs?/i, intent_types: ["navigation", "layout"], roles: ["tabs", "switcher"] },
  { pattern: /nav|menu|header/i, intent_types: ["navigation"], roles: ["navigation", "menu"] },
  { pattern: /avatar/i, intent_types: ["media", "content"], roles: ["avatar", "media"] },
  { pattern: /hero/i, intent_types: ["hero"], roles: ["hero", "marketing"] },
  { pattern: /progress|spinner|skeleton|loading/i, intent_types: ["feedback"], roles: ["progress", "loading"] },
];

export function localComponentEntries(profile?: ProjectProfile): ComponentEntry[] {
  if (!profile) return [];
  const entries: ComponentEntry[] = [];
  const seen = new Set<string>();

  for (const component of profile.local_components.value) {
    const id = `local/${kebab(component.name)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    const hint = NAME_HINTS.find((candidate) => candidate.pattern.test(component.name));
    entries.push({
      component_id: id,
      library: "local",
      name: component.name,
      availability: "local",
      source_tier: "C",
      verification_level: "derived",
      license: "project",
      package_name: "",
      library_version: "project",
      imports: [{ module: component.import_path, names: [component.name] }],
      description: `Project component ${component.name} defined in ${component.file}; props derive from its own TypeScript types.`,
      intent_types: hint?.intent_types ?? ["other"],
      roles: hint?.roles ?? ["component"],
      props: localProps(component),
      variants: [],
      parts: [],
      slots: ["children"],
      a11y: [],
    });
  }

  return entries;
}

function localProps(component: LocalComponentRef): ComponentEntry["props"] {
  return component.props.map((prop) => ({
    name: prop.name,
    type: "unknown",
    required: !prop.optional,
  }));
}

function kebab(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1-$2")
    .replace(/[^a-zA-Z0-9-]/g, "-")
    .toLowerCase();
}

export function createLocalComponentsAdapter(): LibraryAdapter {
  return {
    capabilities: {
      id: "local",
      library: "local",
      frameworks: ["react", "next", "vite-react"],
      styling: ["tailwind", "css-in-js", "css-modules", "plain-css", "sass", "unknown"],
      tier: "C",
      verification: "derived",
      token_mapping: false,
    },

    detect(profile: ProjectProfile): AdapterDetection {
      const count = profile.local_components.value.length;
      return {
        installed: count > 0,
        usage: profile.local_components.value.slice(0, 5).map((component) => component.file),
        confidence: count > 0 ? 0.9 : 0.1,
      };
    },

    ingest({ profile }: { profile?: ProjectProfile }): KbSource[] {
      const entries = localComponentEntries(profile);
      if (entries.length === 0) return [];
      return [
        manifestSource({
          library: "local",
          license: "project",
          source_tier: "C",
          verification_level: "derived",
          package_name: "",
          library_version: "project",
          notes: "Derived with the TypeScript compiler API from the project's own components.",
          entries: entries.map((entry) => ({
            ...entry,
            source_tier: "C" as const,
            verification_level: "derived" as const,
            license: "project",
            availability: "local" as const,
          })),
        }),
      ];
    },

    tokenMap() {
      return { library: "local", strategy: "project-tokens", tokens: {} };
    },

    scaffoldRules() {
      return {
        import_style: "named",
        wrapper: "section",
        allow_children: true,
        notes: "Local components keep the project's own import paths and prop names.",
      };
    },

    verify({ code, allowed_modules }: { code: string; allowed_modules: string[] }): AdapterVerification {
      const modules = extractImportModules(code);
      const offending = modules.filter((module) => !allowed_modules.includes(module));
      return {
        checks: [
          {
            name: "local_import_paths",
            passed: offending.length === 0,
            detail:
              offending.length === 0
                ? "imports use the project's own component paths"
                : `imports outside the project component surface: ${offending.join(", ")}`,
          },
        ],
      };
    },
  };
}
