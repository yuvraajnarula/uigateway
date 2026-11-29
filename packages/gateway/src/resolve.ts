import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  adapterFor,
  libraryAdapters,
  type LibraryAdapter,
} from "@uigw/adapters";
import type { ProjectProfile } from "@uigw/protocol";

/**
 * The adapter-selection stage: choose the adapters relevant to a handoff
 * (installed + preferred, intersected with the supported set) or all of them.
 */
export function selectTargetAdapters(
  adapters: LibraryAdapter[],
  profile: ProjectProfile | undefined,
  preferred: string[],
  supportedLibraries: string[],
): LibraryAdapter[] {
  const installed = profile?.libraries.value.map((library) => library.id) ?? [];
  const relevant = [...new Set([...installed, ...preferred])].filter((library) =>
    supportedLibraries.includes(library),
  );
  if (relevant.length > 0) {
    return relevant
      .map((library) => adapterFor(adapters, library))
      .filter((adapter): adapter is LibraryAdapter => Boolean(adapter));
  }
  return libraryAdapters(adapters);
}

/**
 * The install-package stage: map the libraries used by mapped intents to the
 * versions pinned in the project's package.json, so verification can typecheck
 * against real .d.ts files. Returns `{}` when there is no project or no match.
 */
export function collectInstallPackages(
  projectDir: string | undefined,
  adapters: LibraryAdapter[],
  libraries: string[],
): Record<string, string> {
  if (!projectDir) return {};
  const packageJsonPath = join(projectDir, "package.json");
  let packageJson: { dependencies?: Record<string, string>; devDependencies?: Record<string, string> };
  try {
    packageJson = JSON.parse(readFileSync(packageJsonPath, "utf8"));
  } catch {
    return {};
  }
  const allDeps = { ...(packageJson.dependencies ?? {}), ...(packageJson.devDependencies ?? {}) };
  const installPackages: Record<string, string> = {};
  for (const library of [...new Set(libraries)]) {
    const adapter = adapterFor(adapters, library);
    if (!adapter?.capabilities.package_name) continue;
    const version = allDeps[adapter.capabilities.package_name];
    if (version) installPackages[adapter.capabilities.package_name] = version;
  }
  return installPackages;
}