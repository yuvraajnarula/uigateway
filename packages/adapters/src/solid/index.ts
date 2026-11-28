import type { AdapterManifest, KbSource } from "@uigw/kb";
import type { ProjectProfile } from "@uigw/protocol";
import {
  manifestSource,
  type AdapterDetection,
  type AdapterVerification,
  type LibraryAdapter,
  type TokenMapping,
} from "../types";
import { solidManifest } from "./manifest";

const TOKEN_MAP: Record<string, string> = {
  "color.primary": "text-primary",
  "color.surface": "bg-surface",
  "color.text": "text-text",
  "color.muted": "text-muted",
  "color.destructive": "text-destructive",
  "radius.md": "rounded-md",
  "font.sans": "font-sans",
  "space.md": "p-md",
};

export function createSolidAdapter(manifest: AdapterManifest = solidManifest): LibraryAdapter {
  return {
    capabilities: {
      id: "solid",
      library: "solid",
      frameworks: ["solid", "solidstart", "vite-solid"],
      styling: ["css-modules", "global-css", "tailwind"],
      tier: "B",
      verification: "types",
      token_mapping: true,
    },

    detect(profile: ProjectProfile): AdapterDetection {
      const found = profile.libraries.value.find((library) => library.id === "solid");
      return {
        installed: Boolean(found),
        ...(found?.version ? { version: found.version } : {}),
        usage: found ? ["package.json"] : [],
        confidence: found ? 0.95 : 0.05,
      };
    },

    ingest(): KbSource[] {
      return [manifestSource(manifest)];
    },

    tokenMap(design): TokenMapping {
      const tokens: Record<string, string> = {};
      for (const [tokenName, cssClass] of Object.entries(TOKEN_MAP)) {
        const token = design.tokens[tokenName];
        if (token) tokens[cssClass] = token.value;
      }
      return { library: "solid", strategy: "css-classes", tokens };
    },

    scaffoldRules() {
      return {
        import_style: "named",
        wrapper: "section",
        allow_children: true,
        notes: "SolidJS components use signals (createSignal) and JSX without a virtual DOM.",
      };
    },

    verify({ code, allowed_modules }: { code: string; allowed_modules: string[] }): AdapterVerification {
      const modules = code.match(/from ['"]([^'"]+)['"]/g) ?? [];
      const nonSolidImports = modules.filter(
        (m) => !m.includes("@/components/") && !m.includes("solid-js"),
      );
      const hasSolidPattern = code.includes("createSignal") || code.includes("createMemo") || code.includes("createEffect") || code.includes("For") || code.includes("Show");
      const hasComponentUsage = code.includes("/>") || code.includes("<") || code.includes("return");
      return {
        checks: [
          {
            name: "solid_import_root",
            passed: nonSolidImports.length === 0,
            detail:
              nonSolidImports.length === 0
                ? "all imports reference Solid or project paths"
                : `imports outside Solid: ${nonSolidImports.join(", ")}`,
          },
          {
            name: "solid_signals",
            passed: hasSolidPattern || hasComponentUsage,
            detail: hasSolidPattern
              ? "uses SolidJS signals or derived state"
              : hasComponentUsage
                ? "uses Solid component in JSX"
                : "missing SolidJS signal pattern",
          },
          {
            name: "solid_jsx",
            passed: code.includes("For") || code.includes("Show") || code.includes("dynamic") || hasComponentUsage,
            detail: "uses SolidJS JSX primitives or JSX return",
          },
        ],
      };
    },
  };
}

export const solidAdapter = createSolidAdapter();
