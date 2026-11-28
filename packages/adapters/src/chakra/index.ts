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
import { chakraManifest } from "./manifest";

// Flat Chakra exports that remain valid in v3. Everything else v3-related is
// a dotted namespace entry (Table.Root, Dialog.Root, ...).
const V3_FLAT_EXPORTS = new Set(["Button", "Input", "Textarea", "Badge", "Skeleton"]);

function installedMajor(profile: ProjectProfile | undefined, library: string): number {
  const version = profile?.libraries.value.find((found) => found.id === library)?.version ?? "";
  const match = /(\d+)/.exec(version.replace(/^[^\d]*/, ""));
  return match ? Number(match[1]) : 2;
}

const TOKEN_MAP: Record<string, string> = {
  "color.primary": "colors.blue.500",
  "color.surface": "colors.white",
  "color.text": "colors.gray.900",
  "color.muted": "colors.gray.500",
  "color.destructive": "colors.red.500",
  "radius.md": "radii.md",
  "font.sans": "fonts.body",
  "space.md": "space.4",
};

export function createChakraAdapter(manifest: AdapterManifest = chakraManifest): LibraryAdapter {
  return {
    capabilities: {
      id: "chakra",
      library: "chakra",
      package_name: manifest.package_name,
      frameworks: ["react", "next", "vite-react"],
      styling: ["css-in-js"],
      tier: "A",
      verification: "types",
      token_mapping: true,
    },

    detect(profile: ProjectProfile): AdapterDetection {
      const found = profile.libraries.value.find((library) => library.id === "chakra");
      return {
        installed: Boolean(found),
        ...(found?.version ? { version: found.version } : {}),
        usage: found ? ["package.json"] : [],
        confidence: found ? 0.95 : 0.05,
      };
    },

    ingest({ profile }: { profile?: ProjectProfile } = {}): KbSource[] {
      const major = installedMajor(profile, "chakra");
      const entries = manifest.entries.filter((entry) => {
        const candidate = entry as { name?: unknown };
        const name = typeof candidate.name === "string" ? candidate.name : "";
        const dotted = name.includes(".");
        if (major >= 3) return dotted || V3_FLAT_EXPORTS.has(name);
        return !dotted;
      });
      return [
        manifestSource({
          ...manifest,
          notes:
            major >= 3
              ? "Chakra UI v3 surface. Dotted namespaces are filtered to the v3 entries; flat names are limited to exports that still exist in v3."
              : manifest.notes,
          entries,
        }),
      ];
    },

    tokenMap(design): TokenMapping {
      const tokens: Record<string, string> = {};
      for (const [tokenName, themePath] of Object.entries(TOKEN_MAP)) {
        const token = design.tokens[tokenName];
        if (token) tokens[themePath] = token.value;
      }
      return { library: "chakra", strategy: "theme-object", tokens };
    },

    scaffoldRules() {
      return {
        import_style: "named",
        wrapper: "section",
        allow_children: true,
        notes: "Chakra UI v2 components are imported by name from @chakra-ui/react package root. Chakra v3 dotted namespaces (e.g., Table.Root, Modal.Content) are also supported as separate KB entries importing from the same package root.",
      };
    },

    verify({ code, allowed_modules }: { code: string; allowed_modules: string[] }): AdapterVerification {
      const modules = extractImportModules(code);
      const offending = modules.filter((module) => !allowed_modules.includes(module));
      const nonRootChakra = modules.filter(
        (module) => module.startsWith("@chakra-ui/") && module !== "@chakra-ui/react",
      );
      return {
        checks: [
          {
            name: "chakra_import_root",
            passed: offending.length === 0,
            detail:
              offending.length === 0
                ? "all imports are @chakra-ui/react entry points present in the KB"
                : `imports outside the Chakra KB: ${offending.join(", ")}`,
          },
          {
            name: "chakra_package_root",
            passed: nonRootChakra.length === 0,
            detail:
              nonRootChakra.length === 0
                ? "no deep @chakra-ui/* imports"
                : `deep @chakra-ui/* imports are not allowlisted: ${nonRootChakra.join(", ")}`,
          },
        ],
      };
    },
  };
}

export const chakraAdapter = createChakraAdapter();
