import type { AdapterManifest, KbSource } from "@uigw/kb";
import type { ProjectProfile } from "@uigw/protocol";
import {
  manifestSource,
  type AdapterDetection,
  type AdapterVerification,
  type LibraryAdapter,
  type TokenMapping,
} from "../types";
import { svelteManifest } from "./manifest";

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

export function createSvelteAdapter(manifest: AdapterManifest = svelteManifest): LibraryAdapter {
  return {
    capabilities: {
      id: "svelte",
      library: "svelte",
      frameworks: ["svelte", "sveltekit", "vite-svelte"],
      styling: ["css-modules", "global-css", "tailwind"],
      tier: "B",
      verification: "types",
      token_mapping: true,
    },

    detect(profile: ProjectProfile): AdapterDetection {
      const found = profile.libraries.value.find((library) => library.id === "svelte");
      return {
        installed: Boolean(found),
        ...(found?.version ? { version: found.version } : {}),
        usage: found ? ["package.json", "svelte.config.js", "svelte.config.ts"] : [],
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
      return { library: "svelte", strategy: "css-classes", tokens };
    },

    scaffoldRules() {
      return {
        import_style: "named",
        wrapper: "section",
        allow_children: true,
        notes: "Svelte 5 components use runes ($state, $derived) and are type-checked via svelte-check.",
      };
    },

    verify({ code, allowed_modules }: { code: string; allowed_modules: string[] }): AdapterVerification {
      const modules = code.match(/from ['"]([^'"]+)['"]/g) ?? [];
      const nonSvelteImports = modules.filter(
        (m) => !m.includes(".svelte") && !m.includes("svelte") && !m.includes("@/components/"),
      );
      const hasSveltePattern = code.includes("$state") || code.includes("on:") || code.includes("bind:") || code.includes(".svelte");
      return {
        checks: [
          {
            name: "svelte_import_root",
            passed: nonSvelteImports.length === 0,
            detail:
              nonSvelteImports.length === 0
                ? "all imports reference Svelte components or project paths"
                : `imports outside Svelte: ${nonSvelteImports.join(", ")}`,
          },
          {
            name: "svelte_template",
            passed: hasSveltePattern || code.includes("/>"),
            detail: "includes Svelte template syntax or JSX return",
          },
        ],
      };
    },
  };
}

export const svelteAdapter = createSvelteAdapter();
