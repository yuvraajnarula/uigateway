import type { AdapterManifest, KbSource } from "@uigw/kb";
import type { ProjectProfile } from "@uigw/protocol";
import {
  manifestSource,
  type AdapterDetection,
  type AdapterVerification,
  type LibraryAdapter,
  type TokenMapping,
} from "../types";
import { angularManifest } from "./manifest";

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

export function createAngularAdapter(manifest: AdapterManifest = angularManifest): LibraryAdapter {
  return {
    capabilities: {
      id: "angular",
      library: "angular",
      frameworks: ["angular", "vite-angular"],
      styling: ["css-modules", "global-css", "tailwind"],
      tier: "B",
      verification: "types",
      token_mapping: true,
    },

    detect(profile: ProjectProfile): AdapterDetection {
      const found = profile.libraries.value.find((library) => library.id === "angular");
      return {
        installed: Boolean(found),
        ...(found?.version ? { version: found.version } : {}),
        usage: found ? ["package.json", "angular.json", "tsconfig.json"] : [],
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
      return { library: "angular", strategy: "css-classes", tokens };
    },

    scaffoldRules() {
      return {
        import_style: "named",
        wrapper: "section",
        allow_children: true,
        notes: "Angular standalone components use @Component decorator with TypeScript and signals.",
      };
    },

    verify({ code, allowed_modules }: { code: string; allowed_modules: string[] }): AdapterVerification {
      const modules = code.match(/from ['"]([^'"]+)['"]/g) ?? [];
      const nonAngularImports = modules.filter(
        (m) => !m.includes("@/components/") && !m.includes("@angular/"),
      );
      const hasAngularPattern = code.includes("@Component") || code.includes("standalone") || code.includes("template");
      const hasComponentUsage = code.includes("/>") || code.includes("<") || code.includes("return");
      return {
        checks: [
          {
            name: "angular_import_root",
            passed: nonAngularImports.length === 0,
            detail:
              nonAngularImports.length === 0
                ? "all imports reference Angular or project paths"
                : `imports outside Angular: ${nonAngularImports.join(", ")}`,
          },
          {
            name: "angular_component",
            passed: hasAngularPattern || hasComponentUsage,
            detail: hasAngularPattern
              ? "uses Angular standalone component decorator"
              : hasComponentUsage
                ? "uses Angular component in JSX"
                : "missing Angular component pattern",
          },
          {
            name: "angular_template",
            passed: code.includes("template") || code.includes("templateUrl") || hasComponentUsage,
            detail: "includes Angular template definition or JSX return",
          },
        ],
      };
    },
  };
}

export const angularAdapter = createAngularAdapter();
