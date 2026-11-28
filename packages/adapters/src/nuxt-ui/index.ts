import type { AdapterManifest, KbSource } from "@uigw/kb";
import type { ProjectProfile } from "@uigw/protocol";
import { extractImportModules } from "../imports";
import {
  manifestSource,
  type AdapterDetection,
  type AdapterVerification,
  type LibraryAdapter,
  type TokenMapping,
} from "../types";
import { nuxtUiManifest } from "./manifest";

const TOKEN_MAP: Record<string, string> = {
  "color.primary": "--ui-primary",
  "color.surface": "--ui-bg",
  "color.text": "--ui-text",
  "color.muted": "--ui-text-muted",
  "color.destructive": "--ui-error",
  "radius.md": "--ui-radius",
  "font.sans": "--ui-font",
  "space.md": "--spacing",
};

export function createNuxtUiAdapter(manifest: AdapterManifest = nuxtUiManifest): LibraryAdapter {
  return {
    capabilities: {
      id: "nuxt-ui",
      library: "nuxt-ui",
      package_name: manifest.package_name,
      frameworks: ["nuxt", "vue", "vite-vue"],
      styling: ["tailwind"],
      tier: "B",
      verification: "derived",
      token_mapping: true,
    },

    detect(profile: ProjectProfile): AdapterDetection {
      const found = profile.libraries.value.find((library) => library.id === "nuxt-ui");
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
      for (const [tokenName, cssVariable] of Object.entries(TOKEN_MAP)) {
        const token = design.tokens[tokenName];
        if (token) tokens[cssVariable] = token.value;
      }
      return { library: "nuxt-ui", strategy: "css-variables", tokens };
    },

    scaffoldRules() {
      return {
        import_style: "named",
        wrapper: "section",
        allow_children: true,
        notes:
          "Nuxt UI components are auto-imported; explicit imports use #components. Generated output is a component sketch, not a compiled Vue SFC.",
      };
    },

    verify({ code, allowed_modules }: { code: string; allowed_modules: string[] }): AdapterVerification {
      const modules = extractImportModules(code);
      const offending = modules.filter((module) => !allowed_modules.includes(module));
      const usesNuxtUi = /\bU[A-Z][A-Za-z0-9]*\b/.test(code);
      return {
        checks: [
          {
            name: "nuxt_ui_import_surface",
            passed: offending.length === 0,
            detail:
              offending.length === 0
                ? "imports use #components, @nuxt/ui, or project paths"
                : `imports outside the Nuxt UI surface: ${offending.join(", ")}`,
          },
          {
            name: "nuxt_ui_component_usage",
            passed: usesNuxtUi,
            detail: usesNuxtUi ? "uses a U-prefixed Nuxt UI component" : "no Nuxt UI component usage found",
          },
        ],
      };
    },
  };
}

export const nuxtUiAdapter = createNuxtUiAdapter();
