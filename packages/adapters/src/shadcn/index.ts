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
import { shadcnManifest } from "./manifest";

const TOKEN_MAP: Record<string, string> = {
  "color.primary": "--primary",
  "color.surface": "--background",
  "color.text": "--foreground",
  "color.muted": "--muted",
  "color.destructive": "--destructive",
  "radius.md": "--radius",
  "font.sans": "--font-sans",
};

export function createShadcnAdapter(manifest: AdapterManifest = shadcnManifest): LibraryAdapter {
  return {
    capabilities: {
      id: "shadcn",
      library: "shadcn",
      frameworks: ["react", "next", "vite-react"],
      styling: ["tailwind"],
      tier: "B",
      verification: "manifest",
      token_mapping: true,
    },

    detect(profile: ProjectProfile): AdapterDetection {
      const found = profile.libraries.value.find((library) => library.id === "shadcn");
      return {
        installed: Boolean(found),
        ...(found?.version ? { version: found.version } : {}),
        usage: found ? ["components.json", "package.json"] : [],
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
      return { library: "shadcn", strategy: "css-variables", tokens };
    },

    scaffoldRules() {
      return {
        import_style: "named",
        wrapper: "section",
        allow_children: true,
        notes: "shadcn components are copied into the project; imports are project-local and named.",
      };
    },

    verify({ code, allowed_modules }: { code: string; allowed_modules: string[] }): AdapterVerification {
      const modules = extractImportModules(code);
      const offending = modules.filter((module) => !allowed_modules.includes(module));
      const radix = modules.filter((module) => module.startsWith("@radix-ui/"));
      return {
        checks: [
          {
            name: "shadcn_import_root",
            passed: offending.length === 0,
            detail:
              offending.length === 0
                ? "all imports resolve to shadcn components in the project"
                : `imports outside the shadcn component root: ${offending.join(", ")}`,
          },
          {
            name: "shadcn_no_direct_radix",
            passed: radix.length === 0,
            detail:
              radix.length === 0
                ? "no direct radix imports"
                : `scaffold must use shadcn wrappers, not direct radix imports: ${radix.join(", ")}`,
          },
        ],
      };
    },
  };
}

export const shadcnAdapter = createShadcnAdapter();
