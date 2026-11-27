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
import { muiManifest } from "./manifest";

const TOKEN_MAP: Record<string, string> = {
  "color.primary": "palette.primary.main",
  "color.surface": "palette.background.paper",
  "color.text": "palette.text.primary",
  "color.muted": "palette.text.secondary",
  "color.destructive": "palette.error.main",
  "radius.md": "shape.borderRadius",
  "font.sans": "typography.fontFamily",
};

export function createMuiAdapter(manifest: AdapterManifest = muiManifest): LibraryAdapter {
  return {
    capabilities: {
      id: "mui",
      library: "mui",
      package_name: manifest.package_name,
      frameworks: ["react", "next", "vite-react"],
      styling: ["css-in-js"],
      tier: "A",
      verification: "types",
      token_mapping: true,
    },

    detect(profile: ProjectProfile): AdapterDetection {
      const found = profile.libraries.value.find((library) => library.id === "mui");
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
      for (const [tokenName, themePath] of Object.entries(TOKEN_MAP)) {
        const token = design.tokens[tokenName];
        if (token) tokens[themePath] = token.value;
      }
      return { library: "mui", strategy: "theme-object", tokens };
    },

    scaffoldRules() {
      return {
        import_style: "named",
        wrapper: "section",
        allow_children: true,
        notes: "MUI components are imported by name from the @mui/material package root.",
      };
    },

    verify({ code, allowed_modules }: { code: string; allowed_modules: string[] }): AdapterVerification {
      const modules = extractImportModules(code);
      const offending = modules.filter((module) => !allowed_modules.includes(module));
      const nonRootMui = modules.filter((module) => module.startsWith("@mui/") && module !== "@mui/material");
      return {
        checks: [
          {
            name: "mui_import_root",
            passed: offending.length === 0,
            detail:
              offending.length === 0
                ? "all imports are @mui/material entry points present in the KB"
                : `imports outside the MUI KB: ${offending.join(", ")}`,
          },
          {
            name: "mui_package_root",
            passed: nonRootMui.length === 0,
            detail:
              nonRootMui.length === 0
                ? "no deep @mui/* imports"
                : `deep @mui/* imports are not allowlisted: ${nonRootMui.join(", ")}`,
          },
        ],
      };
    },
  };
}

export const muiAdapter = createMuiAdapter();
