import type { Framework, StylingSystem } from "@uigw/protocol";

export interface LibraryDefinition {
  id: string;
  packages: string[];
  styling: StylingSystem;
  /** Gateway adapter id that can serve this library, if any. */
  adapter: string | null;
  requiresComponentsJson?: boolean;
  strongFileSignals?: string[];
}

/**
 * Known UI libraries. Detection only reports what the evidence supports;
 * libraries without an adapter are still recorded so the gateway can return
 * UNSUPPORTED instead of silently ignoring them.
 */
export const KNOWN_LIBRARIES: LibraryDefinition[] = [
  {
    id: "shadcn",
    packages: ["shadcn"],
    styling: "tailwind",
    adapter: "shadcn",
    requiresComponentsJson: true,
    strongFileSignals: ["components.json"],
  },
  { id: "mui", packages: ["@mui/material"], styling: "css-in-js", adapter: "mui" },
  { id: "chakra", packages: ["@chakra-ui/react"], styling: "css-in-js", adapter: "chakra" },
  { id: "mantine", packages: ["@mantine/core"], styling: "css-in-js", adapter: "mantine" },
  { id: "antd", packages: ["antd"], styling: "css-in-js", adapter: null },
  { id: "nuxt-ui", packages: ["@nuxt/ui"], styling: "tailwind", adapter: "nuxt-ui" },
  { id: "radix", packages: ["radix-ui"], styling: "plain-css", adapter: "radix" },
  { id: "daisyui", packages: ["daisyui"], styling: "tailwind", adapter: null },
  { id: "bootstrap", packages: ["bootstrap", "react-bootstrap"], styling: "plain-css", adapter: null },
];

export interface FrameworkDefinition {
  id: Framework;
  packages: string[];
  requiresAll?: string[];
}

export const KNOWN_FRAMEWORKS: FrameworkDefinition[] = [
  { id: "next", packages: ["next"] },
  { id: "nuxt", packages: ["nuxt", "nuxt3"] },
  { id: "vite-react", packages: ["vite", "react"], requiresAll: ["vite", "react"] },
  { id: "react", packages: ["react"] },
  { id: "vue", packages: ["vue"] },
  { id: "svelte", packages: ["svelte", "@sveltejs/kit"] },
  { id: "angular", packages: ["@angular/core"] },
  { id: "solid", packages: ["solid-js"] },
];

export interface PackageManifest {
  path: string;
  name?: string;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  workspaces: string[];
}

export function libraryIdForPackage(name: string, hasComponentsJson: boolean): LibraryDefinition | undefined {
  for (const library of KNOWN_LIBRARIES) {
    if (library.id === "shadcn") continue;
    if (library.packages.includes(name)) return library;
  }
  if (hasComponentsJson) {
    return KNOWN_LIBRARIES.find((library) => library.id === "shadcn");
  }
  return undefined;
}

export function frameworkForDeps(deps: Record<string, string>): FrameworkDefinition | undefined {
  for (const framework of KNOWN_FRAMEWORKS) {
    if (framework.requiresAll) {
      if (framework.requiresAll.every((name) => name in deps)) return framework;
    } else if (framework.packages.some((name) => name in deps)) {
      return framework;
    }
  }
  return undefined;
}
