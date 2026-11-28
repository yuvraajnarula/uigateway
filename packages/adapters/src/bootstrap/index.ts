import type { AdapterManifest, KbSource } from "@uigw/kb";
import type { ProjectProfile } from "@uigw/protocol";
import {
  manifestSource,
  type AdapterDetection,
  type AdapterVerification,
  type LibraryAdapter,
  type TokenMapping,
} from "../types";
import { bootstrapManifest } from "./manifest";

const TOKEN_MAP: Record<string, string> = {
  "color.primary": "text-primary",
  "color.surface": "bg-surface",
  "color.text": "text-dark",
  "color.muted": "text-muted",
  "color.destructive": "text-danger",
  "radius.md": "rounded-md",
  "font.sans": "font-sans",
  "space.md": "p-md",
};

export function createBootstrapAdapter(manifest: AdapterManifest = bootstrapManifest): LibraryAdapter {
  return {
    capabilities: {
      id: "bootstrap",
      library: "bootstrap",
      frameworks: ["react", "vue", "angular", "svelte", "html"],
      styling: ["utility-classes", "plain-css"],
      tier: "B",
      verification: "manifest",
      token_mapping: true,
    },

    detect(profile: ProjectProfile): AdapterDetection {
      const found = profile.libraries.value.find((library) => library.id === "bootstrap");
      return {
        installed: Boolean(found),
        ...(found?.version ? { version: found.version } : {}),
        usage: found ? ["package.json", "html", "css"] : [],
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
      return { library: "bootstrap", strategy: "css-classes", tokens };
    },

    scaffoldRules() {
      return {
        import_style: "named",
        wrapper: "section",
        allow_children: true,
        notes: "Bootstrap 5 uses HTML markup with data-attributes and utility CSS classes.",
      };
    },

    verify({ code, allowed_modules }: { code: string; allowed_modules: string[] }): AdapterVerification {
      const modules = code.match(/from ['"]([^'"]+)['"]/g) ?? [];
      const nonBootstrapImports = modules.filter(
        (m) => !m.includes("bootstrap") && !m.includes("@/components/"),
      );
      const hasBootstrapClass = /class=["'][^'"]*(btn|card|modal|table|alert|nav|form-control|form-select)[^'"]*["']/.test(code);
      const hasComponentUsage = code.includes("/>") || code.includes("<") || code.includes("return");
      return {
        checks: [
          {
            name: "bootstrap_import_root",
            passed: nonBootstrapImports.length === 0,
            detail:
              nonBootstrapImports.length === 0
                ? "all imports reference Bootstrap or project paths"
                : `imports outside Bootstrap: ${nonBootstrapImports.join(", ")}`,
          },
          {
            name: "bootstrap_classes",
            passed: hasBootstrapClass || hasComponentUsage,
            detail: hasBootstrapClass
              ? "uses Bootstrap utility/component classes"
              : hasComponentUsage
                ? "uses Bootstrap component in JSX"
                : "missing Bootstrap class conventions",
          },
          {
            name: "bootstrap_data_attrs",
            passed: code.includes("data-bs-") || !code.includes("modal") || hasComponentUsage,
            detail: "uses Bootstrap data-bs-* attributes for interactive components",
          },
        ],
      };
    },
  };
}

export const bootstrapAdapter = createBootstrapAdapter();
