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
import { mantineManifest } from "./manifest";

const TOKEN_MAP: Record<string, string> = {
  "color.primary": "colors.blue[6]",
  "color.surface": "colors.white",
  "color.text": "colors.dark[9]",
  "color.muted": "colors.gray[5]",
  "color.destructive": "colors.red[6]",
  "radius.md": "radius.md",
  "font.sans": "fontFamily",
  "space.md": "spacing.md",
};

export function createMantineAdapter(manifest: AdapterManifest = mantineManifest): LibraryAdapter {
  return {
    capabilities: {
      id: "mantine",
      library: "mantine",
      package_name: manifest.package_name,
      frameworks: ["react", "next", "vite-react"],
      styling: ["css-in-js", "css-modules"],
      tier: "A",
      verification: "types",
      token_mapping: true,
    },

    detect(profile: ProjectProfile): AdapterDetection {
      const found = profile.libraries.value.find((library) => library.id === "mantine");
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
      return { library: "mantine", strategy: "theme-object", tokens };
    },

    scaffoldRules() {
      return {
        import_style: "named",
        wrapper: "section",
        allow_children: true,
        notes: "Mantine components are imported by name from the @mantine/core package.",
      };
    },

    verify({ code, allowed_modules }: { code: string; allowed_modules: string[] }): AdapterVerification {
      const modules = extractImportModules(code);
      const offending = modules.filter((module) => !allowed_modules.includes(module));
      const nonRootMantine = modules.filter(
        (module) => module.startsWith("@mantine/") && module !== "@mantine/core",
      );
      return {
        checks: [
          {
            name: "mantine_import_root",
            passed: offending.length === 0,
            detail:
              offending.length === 0
                ? "all imports are @mantine/core entry points present in the KB"
                : `imports outside the Mantine KB: ${offending.join(", ")}`,
          },
          {
            name: "mantine_package_root",
            passed: nonRootMantine.length === 0,
            detail:
              nonRootMantine.length === 0
                ? "no deep @mantine/* imports"
                : `deep @mantine/* imports are not allowlisted: ${nonRootMantine.join(", ")}`,
          },
        ],
      };
    },
  };
}

export const mantineAdapter = createMantineAdapter();