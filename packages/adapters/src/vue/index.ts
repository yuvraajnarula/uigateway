import type { AdapterManifest, KbSource } from "@uigw/kb";
import type { ProjectProfile } from "@uigw/protocol";
import {
  manifestSource,
  type AdapterDetection,
  type AdapterVerification,
  type LibraryAdapter,
  type TokenMapping,
} from "../types";
import { vueManifest } from "./manifest";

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

export function createVueAdapter(manifest: AdapterManifest = vueManifest): LibraryAdapter {
  return {
    capabilities: {
      id: "vue",
      library: "vue",
      frameworks: ["vue", "vite-vue", "nuxt"],
      styling: ["css-modules", "scoped-css", "tailwind"],
      tier: "B",
      verification: "types",
      token_mapping: true,
    },

    detect(profile: ProjectProfile): AdapterDetection {
      const found = profile.libraries.value.find((library) => library.id === "vue");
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
      return { library: "vue", strategy: "css-classes", tokens };
    },

    scaffoldRules() {
      return {
        import_style: "named",
        wrapper: "section",
        allow_children: true,
        notes: "Vue 3 components use <script setup> with defineComponent and are type-checked via vue-tsc.",
      };
    },

    verify({ code, allowed_modules }: { code: string; allowed_modules: string[] }): AdapterVerification {
      const hasComponentImport = code.includes("@/components/");
      const hasVueApi = code.includes("defineComponent") || code.includes("<script setup>");
      return {
        checks: [
          {
            name: "vue_component_import",
            passed: hasComponentImport || hasVueApi,
            detail: hasComponentImport
              ? "imports Vue components from project-local paths"
              : hasVueApi
                ? "uses Vue 3 Composition API"
                : "missing Vue component import or Composition API",
          },
          {
            name: "vue_template",
            passed: code.includes("<template>") || code.includes("return") || code.includes("/>"),
            detail: "includes Vue template or JSX return",
          },
        ],
      };
    },
  };
}

export const vueAdapter = createVueAdapter();
