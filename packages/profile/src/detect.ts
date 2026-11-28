import { readdirSync, existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  hashProfile,
  iso,
  systemClock,
  type Clock,
  type DetectedLibrary,
  type Framework,
  type LocalComponentRef,
  type ProjectProfile,
  type SkillRef,
  type StylingSystem,
} from "@uigw/protocol";
import { detectProfileConflicts } from "./conflicts";
import { deriveLocalComponents } from "./local-components";
import {
  fileExists,
  isDirectory,
  readJsonc,
  readJsonFile,
  readText,
  relativePosix,
  walkFiles,
} from "./fs-utils";
import { frameworkForDeps, KNOWN_LIBRARIES } from "./registry";
import { collectSkills } from "./skills";

export interface DetectOptions {
  /** Explicit override, from a CLI flag or caller. */
  mode?: "greenfield" | "existing";
  clock?: Clock;
  maxComponentFiles?: number;
}

interface Manifest {
  dir: string;
  name?: string;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
  workspaces: string[];
}

interface ComponentsJson {
  aliases?: { components?: string; utils?: string };
  tailwind?: { config?: string; css?: string };
}

export function detectProject(projectDir: string, options: DetectOptions = {}): ProjectProfile {
  const clock = options.clock ?? systemClock;
  const root = projectDir;
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    throw new Error(`project directory does not exist: ${projectDir}`);
  }

  const manifests = discoverManifests(root);
  const deps = mergeDeps(manifests);
  const hasRootManifest = manifests.some((manifest) => manifest.dir === root);
  const componentsJson = readJsonFile<ComponentsJson>(join(root, "components.json"));
  const tsconfigPaths = readTsconfigPaths(root);
  const lockfiles = ["pnpm-lock.yaml", "package-lock.json", "yarn.lock", "bun.lockb", "bun.lock"].filter(
    (name) => fileExists(join(root, name)),
  );

  const libraries = detectLibraries(deps, Boolean(componentsJson), root);
  const styling = detectStyling(deps, root, componentsJson);
  const framework = detectFramework(deps, hasRootManifest);

  const componentDirectories = discoverComponentDirectories(root, componentsJson, tsconfigPaths, manifests);
  const localComponents: LocalComponentRef[] = deriveLocalComponents(root, componentDirectories, {
    paths: tsconfigPaths,
    maxFiles: options.maxComponentFiles ?? 200,
  });
  const skills = collectSkills(root);

  const hasUiSignals =
    libraries.length > 0 ||
    localComponents.length > 0 ||
    Boolean(componentsJson) ||
    styling.some((system) => system !== "unknown");
  const detectedMode: "greenfield" | "existing" = hasUiSignals ? "existing" : "greenfield";
  const mode = options.mode ?? detectedMode;
  const modeConfidence = options.mode
    ? 1
    : hasUiSignals
      ? 0.95
      : hasRootManifest
        ? 0.85
        : 0.9;

  const conflicts = detectProfileConflicts({ libraries, styling, skills });
  const lockfileEvidence = lockfiles.length > 0 ? `; lockfile: ${lockfiles[0]}` : "";

  const base = {
    mode,
    mode_confidence: modeConfidence,
    framework,
    styling: {
      value: styling,
      confidence: styling.includes("unknown") ? 0.35 : 0.9,
      provenance: { source: styling.includes("unknown") ? ("none" as const) : ("package_json" as const), evidence: styling.join(", ") },
    },
    libraries: {
      value: libraries,
      confidence: libraries.length > 0 ? 0.95 : 0.9,
      provenance: {
        source: libraries.length > 0 ? ("package_json" as const) : ("none" as const),
        evidence:
          libraries.length > 0
            ? `${libraries.map((library) => library.id).join(", ")}${lockfileEvidence}`
            : `no UI library detected${lockfileEvidence}`,
      },
    },
    local_components: {
      value: localComponents,
      confidence: localComponents.length > 0 ? 0.9 : 0.8,
      provenance: {
        source: localComponents.length > 0 ? ("local_components" as const) : ("none" as const),
        evidence: componentDirectories.map((dir) => relativePosix(root, dir)).join(", ") || "no component directories",
      },
    },
    skills: {
      value: skills,
      confidence: skills.length > 0 ? 0.8 : 0.9,
      provenance: {
        source: skills.length > 0 ? ("skill_file" as const) : ("none" as const),
        evidence: skills.map((skill) => skill.path).join(", ") || "no skill files",
      },
    },
    conflicts,
    scanned_at: iso(clock.now()),
  };

  const profile = {
    ...base,
    hash: hashProfile(base),
  };

  if (options.mode && options.mode !== detectedMode) {
    profile.conflicts = [
      ...profile.conflicts,
      {
        kind: "policy_vs_design",
        detail: `mode was overridden to "${options.mode}" but file evidence suggests "${detectedMode}"`,
        sources: ["flag:mode"],
      },
    ];
  }

  // Recompute the hash after the override note so the pin covers everything.
  profile.hash = hashProfile(profile);
  return profile;
}

function discoverManifests(root: string): Manifest[] {
  const manifests: Manifest[] = [];
  const add = (dir: string): void => {
    const path = join(dir, "package.json");
    if (!fileExists(path)) return;
    const json = readJsonFile<Record<string, unknown>>(path);
    if (!json) return;
    const workspacesValue = json.workspaces;
    const workspaces = Array.isArray(workspacesValue)
      ? workspacesValue.filter((entry): entry is string => typeof entry === "string")
      : workspacesValue && typeof workspacesValue === "object" && Array.isArray((workspacesValue as { packages?: unknown }).packages)
        ? ((workspacesValue as { packages: unknown[] }).packages.filter((entry): entry is string => typeof entry === "string"))
        : [];
    manifests.push({
      dir,
      ...(typeof json.name === "string" ? { name: json.name } : {}),
      dependencies: asStringRecord(json.dependencies),
      devDependencies: asStringRecord(json.devDependencies),
      workspaces,
    });
  };

  add(root);
  const rootManifest = manifests[0];
  const patterns = new Set<string>(rootManifest?.workspaces ?? []);
  patterns.add("packages/*");
  patterns.add("apps/*");

  for (const pattern of patterns) {
    if (!pattern.endsWith("/*")) continue;
    const parent = join(root, pattern.slice(0, -2));
    if (!isDirectory(parent)) continue;
    let entries: string[] = [];
    try {
      entries = readdirSync(parent).sort();
    } catch {
      continue;
    }
    for (const entry of entries.slice(0, 40)) {
      if (entry.startsWith(".") || entry === "node_modules") continue;
      add(join(parent, entry));
    }
  }

  return manifests;
}

function asStringRecord(value: unknown): Record<string, string> {
  if (!value || typeof value !== "object") return {};
  const out: Record<string, string> = {};
  for (const [key, version] of Object.entries(value as Record<string, unknown>)) {
    if (typeof version === "string") out[key] = version;
  }
  return out;
}

function mergeDeps(manifests: Manifest[]): Record<string, string> {
  const deps: Record<string, string> = {};
  for (const manifest of manifests) {
    Object.assign(deps, manifest.devDependencies, manifest.dependencies);
  }
  return deps;
}

function detectLibraries(deps: Record<string, string>, hasComponentsJson: boolean, root: string): DetectedLibrary[] {
  const found = new Map<string, DetectedLibrary>();

  for (const library of KNOWN_LIBRARIES) {
    if (library.id === "shadcn") continue;
    for (const packageName of library.packages) {
      if (deps[packageName]) {
        found.set(library.id, {
          id: library.id,
          version: deps[packageName],
          styling: library.styling,
        });
        break;
      }
    }
  }

  const hasShadcnPackage = Boolean(deps.shadcn);
  if (hasComponentsJson || hasShadcnPackage) {
    found.set("shadcn", {
      id: "shadcn",
      ...(deps.shadcn ? { version: deps.shadcn } : {}),
      styling: "tailwind",
    });
  }

  return [...found.values()];
}

function detectFramework(
  deps: Record<string, string>,
  hasManifest: boolean,
): ProjectProfile["framework"] {
  if (!hasManifest) {
    return { value: "unknown", confidence: 0.2, provenance: { source: "none", evidence: "no package.json" } };
  }
  const framework = frameworkForDeps(deps);
  if (!framework) {
    return { value: "unknown", confidence: 0.35, provenance: { source: "package_json", evidence: "no known framework dependency" } };
  }
  const evidence = framework.requiresAll ?? framework.packages;
  return {
    value: framework.id as Framework,
    confidence: 0.9,
    provenance: { source: "package_json", evidence: evidence.filter((name) => name in deps).join(", ") },
  };
}

function detectStyling(deps: Record<string, string>, root: string, componentsJson?: ComponentsJson): StylingSystem[] {
  const systems = new Set<StylingSystem>();

  const tailwindConfigs = ["tailwind.config.ts", "tailwind.config.js", "tailwind.config.mjs", "tailwind.config.cjs"].filter(
    (name) => fileExists(join(root, name)),
  );
  const cssFiles = walkFiles(root, { maxDepth: 3, maxFiles: 40, extensions: [".css"] });
  const cssDeclaresTailwind = cssFiles.some((file) => {
    const text = readText(file) ?? "";
    return /@tailwind\b|@import\s+["']tailwindcss["']/.test(text);
  });
  if (deps.tailwindcss || tailwindConfigs.length > 0 || cssDeclaresTailwind || componentsJson?.tailwind) {
    systems.add("tailwind");
  }

  if (deps["styled-components"] || deps["@emotion/react"] || deps["@emotion/styled"]) systems.add("css-in-js");
  if (deps["@mui/material"] || deps["@chakra-ui/react"] || deps["@mantine/core"] || deps["antd"]) systems.add("css-in-js");
  if (deps.sass || deps["node-sass"]) systems.add("sass");
  if (walkFiles(root, { maxDepth: 3, maxFiles: 20, extensions: [".module.css"] }).length > 0) systems.add("css-modules");
  if (walkFiles(root, { maxDepth: 3, maxFiles: 20, extensions: [".scss"] }).length > 0) systems.add("sass");

  if (systems.size === 0) {
    if (cssFiles.length > 0) systems.add("plain-css");
    else systems.add("unknown");
  }

  return [...systems];
}

function discoverComponentDirectories(
  root: string,
  componentsJson: ComponentsJson | undefined,
  paths: Record<string, string[]> | undefined,
  manifests: Manifest[],
): string[] {
  const candidates: string[] = [];
  const alias = componentsJson?.aliases?.components;
  if (alias) {
    const resolved = resolveAlias(root, alias, paths);
    if (resolved) candidates.push(resolved);
  }

  for (const base of ["src/components", "components", "app/components", "src/ui"]) {
    candidates.push(join(root, base));
  }

  for (const manifest of manifests) {
    if (manifest.dir === root) continue;
    candidates.push(join(manifest.dir, "src", "components"));
    candidates.push(join(manifest.dir, "components"));
  }

  const unique = new Set<string>();
  for (const candidate of candidates) {
    if (isDirectory(candidate)) unique.add(candidate);
  }
  return [...unique].sort();
}

function resolveAlias(root: string, alias: string, paths?: Record<string, string[]>): string | undefined {
  if (!paths) return undefined;
  const normalized = alias.replace(/\/\*$/, "");
  for (const [key, targets] of Object.entries(paths)) {
    const aliasPrefix = key.replace(/\/\*$/, "");
    if (!normalized.startsWith(aliasPrefix)) continue;
    const target = targets[0];
    if (!target) continue;
    const targetPrefix = target.replace(/^\.\//, "").replace(/\/\*$/, "");
    const suffix = normalized.slice(aliasPrefix.length).replace(/^\//, "");
    const resolved = join(root, targetPrefix, suffix);
    if (isDirectory(resolved)) return resolved;
  }
  return undefined;
}

function readTsconfigPaths(root: string): Record<string, string[]> | undefined {
  for (const name of ["tsconfig.json", "tsconfig.app.json"]) {
    const path = join(root, name);
    if (!fileExists(path)) continue;
    const json = readJsonc<{ compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> } }>(path);
    if (json?.compilerOptions?.paths) return json.compilerOptions.paths;
  }
  return undefined;
}

/** Fields that are too uncertain to act on; the gateway answers NEEDS_INPUT. */
export function profileNeedsInput(profile: ProjectProfile): string[] {
  const missing: string[] = [];
  if (profile.framework.value === "unknown" && profile.framework.confidence < 0.5) {
    missing.push("framework could not be determined (no recognizable framework dependency)");
  }
  if (profile.mode_confidence < 0.7) {
    missing.push("project mode (greenfield or existing) is uncertain");
  }
  if (profile.libraries.value.length > 0 && profile.styling.confidence < 0.5) {
    missing.push("styling system could not be determined even though UI libraries are present");
  }
  if (profile.libraries.value.length === 0 && profile.local_components.value.length === 0 && profile.mode === "existing") {
    missing.push("project is marked existing but no UI libraries or local components were found");
  }
  return missing;
}

export function describeProfile(profile: ProjectProfile): string {
  return [
    `mode=${profile.mode}`,
    `framework=${profile.framework.value}`,
    `styling=${profile.styling.value.join(",")}`,
    `libraries=${profile.libraries.value.map((library) => library.id).join(",") || "none"}`,
    `local_components=${profile.local_components.value.length}`,
    `skills=${profile.skills.value.length}`,
    `conflicts=${profile.conflicts.length}`,
  ].join(" ");
}

export function profileFromDir(dir: string): ProjectProfile {
  return detectProject(dir);
}

export function projectRootOf(file: string): string {
  return dirname(join(file));
}

interface CachedProfile {
  key: string;
  profile: ProjectProfile;
}

const profileCache = new Map<string, CachedProfile>();

/**
 * detectProject memoized on a cheap fingerprint of the files that drive
 * detection. Repeated `detect_project` calls in one session do not rescan the
 * whole tree; any package.json/lockfile/tsconfig/components.json mtime or size
 * change invalidates the entry. Call `clearProjectCache()` in tests that edit
 * fixtures in place.
 */
export function detectProjectCached(
  projectDir: string,
  options: DetectOptions = {},
): ProjectProfile {
  const root = projectDir;
  const cacheKey = `${root}\u0000${options.mode ?? ""}`;
  const fingerprint = projectFingerprint(root);
  const cached = profileCache.get(cacheKey);
  if (cached && cached.key === fingerprint) return cached.profile;
  const profile = detectProject(root, options);
  profileCache.set(cacheKey, { key: fingerprint, profile });
  return profile;
}

export function clearProjectCache(): void {
  profileCache.clear();
}

function projectFingerprint(root: string): string {
  const names = [
    "package.json",
    "components.json",
    "tsconfig.json",
    "tsconfig.app.json",
    "pnpm-lock.yaml",
    "package-lock.json",
    "yarn.lock",
    "bun.lockb",
    "bun.lock",
  ];
  return names
    .map((name) => {
      const path = join(root, name);
      try {
        const stats = statSync(path);
        return `${name}:${stats.mtimeMs}:${stats.size}`;
      } catch {
        return `${name}:-`;
      }
    })
    .join("|");
}
