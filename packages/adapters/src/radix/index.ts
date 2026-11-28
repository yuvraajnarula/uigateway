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
import { radixManifest } from "./manifest";

export function createRadixAdapter(manifest: AdapterManifest = radixManifest): LibraryAdapter {
  return {
    capabilities: {
      id: "radix",
      library: "radix",
      package_name: manifest.package_name,
      frameworks: ["react", "next", "vite-react"],
      styling: ["plain-css", "tailwind", "css-in-js"],
      tier: "B",
      verification: "manifest",
      token_mapping: false,
    },

    detect(profile: ProjectProfile): AdapterDetection {
      const found = profile.libraries.value.find((library) => library.id === "radix");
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

    tokenMap(): TokenMapping {
      return { library: "radix", strategy: "project-tokens", tokens: {} };
    },

    scaffoldRules() {
      return {
        import_style: "named",
        wrapper: "section",
        allow_children: true,
        notes:
          "Radix primitives are unstyled namespaces from the unified radix-ui package; the project supplies classes and CSS.",
      };
    },

    verify({ code, allowed_modules }: { code: string; allowed_modules: string[] }): AdapterVerification {
      const modules = extractImportModules(code);
      const offending = modules.filter((module) => !allowed_modules.includes(module));
      const deepRadix = modules.filter(
        (module) => module.startsWith("@radix-ui/") && !allowed_modules.includes(module),
      );
      const usesNamespace = /\b[A-Z][A-Za-z0-9]*\.[A-Z][A-Za-z0-9]*\b/.test(code);
      return {
        checks: [
          {
            name: "radix_import_surface",
            passed: offending.length === 0,
            detail:
              offending.length === 0
                ? "imports use the unified radix-ui package or project paths"
                : `imports outside the Radix KB: ${offending.join(", ")}`,
          },
          {
            name: "radix_no_deep_packages",
            passed: deepRadix.length === 0,
            detail:
              deepRadix.length === 0
                ? "no individual @radix-ui/react-* imports"
                : `individual Radix packages are not allowlisted: ${deepRadix.join(", ")}`,
          },
          {
            name: "radix_namespace_usage",
            passed: usesNamespace,
            detail: usesNamespace ? "uses a dotted Radix namespace" : "no dotted Radix primitive usage found",
          },
        ],
      };
    },
  };
}

export const radixAdapter = createRadixAdapter();
