import type { AdapterManifest, KbSource } from "@uigw/kb";
import type { ProjectProfile } from "@uigw/protocol";
import {
  manifestSource,
  type AdapterDetection,
  type AdapterVerification,
  type LibraryAdapter,
  type TokenMapping,
} from "../types";
import { antdManifest } from "./manifest";

const TOKEN_MAP: Record<string, string> = {
  "color.primary": "primary-color",
  "color.surface": "container-background",
  "color.text": "text-color",
  "color.muted": "text-color-secondary",
  "color.destructive": "error-color",
  "radius.md": "border-radius-md",
  "font.sans": "font-family",
  "space.md": "padding-md",
};

export function createAntdAdapter(manifest: AdapterManifest = antdManifest): LibraryAdapter {
  return {
    capabilities: {
      id: "antd",
      library: "antd",
      frameworks: ["react", "next"],
      styling: ["css-in-js", "design-token"],
      tier: "B",
      verification: "types",
      token_mapping: true,
    },

    detect(profile: ProjectProfile): AdapterDetection {
      const found = profile.libraries.value.find((library) => library.id === "antd");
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
      for (const [tokenName, designToken] of Object.entries(TOKEN_MAP)) {
        const token = design.tokens[tokenName];
        if (token) tokens[designToken] = token.value;
      }
      return { library: "antd", strategy: "design-tokens", tokens };
    },

    scaffoldRules() {
      return {
        import_style: "named",
        wrapper: "section",
        allow_children: true,
        notes: "Ant Design components are named imports from the antd package root with ConfigProvider theming.",
      };
    },

    verify({ code, allowed_modules }: { code: string; allowed_modules: string[] }): AdapterVerification {
      const importMatches = code.match(/from ['"]([^'"]+)['"]/g) ?? [];
      const allAllowed = importMatches.every((m) =>
        allowed_modules.some((name) => m.includes(name)),
      );
      return {
        checks: [
          {
            name: "antd_import_root",
            passed: allAllowed,
            detail:
              allAllowed
                ? "all imports resolve to antd entry points"
                : `imports outside the antd KB`,
          },
          {
            name: "antd_config_provider",
            passed: code.includes("ConfigProvider") || !code.includes("theme"),
            detail: "uses ConfigProvider for theme tokens when theming is present",
          },
        ],
      };
    },
  };
}

export const antdAdapter = createAntdAdapter();
