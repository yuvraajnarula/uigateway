import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { deriveDesignMd } from "@uigw/design-md";
import { detectProject, profileNeedsInput } from "@uigw/profile";

export interface ExternalRepo {
  name: string;
  repo: string;
  ref: string;
  subdir?: string;
  library: string;
  framework: string;
  resolved_commit?: string;
}

export interface ExternalRepoResult {
  name: string;
  repo: string;
  ref: string;
  resolved_commit: string | null;
  cloned: boolean;
  detected: boolean;
  framework: string | null;
  styling: string[];
  libraries: string[];
  local_components: number;
  needs_input: string[];
  design_md_ok: boolean;
  design_sources: string[];
  error?: string;
}

const DEFAULT_CACHE = ".tmp/external-repos";

/**
 * Resolve pins without cloning. Useful in CI and on machines where cloning the
 * full shallow history is expensive: `git ls-remote` still returns the exact
 * commit for a branch or tag, which is all reproducibility needs.
 */
export function resolveExternalPins(options: {
  fixturePath?: string;
  only?: string[];
} = {}): { results: Array<{ name: string; repo: string; ref: string; resolved_commit: string | null; error?: string }>; fixturePath: string } {
  const fixturePath = resolve(options.fixturePath ?? join("evals", "fixtures", "external-repos.json"));
  const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as { repos: ExternalRepo[] };
  const results: Array<{ name: string; repo: string; ref: string; resolved_commit: string | null; error?: string }> = [];
  for (const repo of fixture.repos) {
    if (options.only && options.only.length > 0 && !options.only.includes(repo.name)) continue;
    try {
      const output = execFileSync("git", ["ls-remote", repo.repo, repo.ref], { encoding: "utf8" });
      const lines = output
        .split("\n")
        .map((line) => line.trim().split(/\s+/))
        .filter((parts) => parts.length === 2);
      const exactRef = (suffix: string) =>
        lines.find((parts) => parts[1] === `refs/tags/${repo.ref}${suffix}`)?.[0] ??
        lines.find((parts) => parts[1] === `refs/heads/${repo.ref}`)?.[0] ??
        lines.find((parts) => parts[1] === `refs/tags/${repo.ref}`)?.[0];
      const commit = exactRef("^{}") ?? exactRef("") ?? lines[0]?.[0] ?? null;
      if (!commit) throw new Error(`could not resolve ${repo.ref}`);
      repo.resolved_commit = commit;
      results.push({ name: repo.name, repo: repo.repo, ref: repo.ref, resolved_commit: commit });
    } catch (error) {
      results.push({
        name: repo.name,
        repo: repo.repo,
        ref: repo.ref,
        resolved_commit: repo.resolved_commit ?? null,
        error: (error as Error).message,
      });
    }
  }
  writeFileSync(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`, "utf8");
  return { results, fixturePath };
}

/**
 * Clone pinned open-source repos and run real detection + Design MD derivation
 * on them. Clones are shallow and cached; `updatePins` writes the resolved
 * commit back to the fixture so a later run checks out the same code.
 */
export function runExternalRepos(options: {
  fixturePath?: string;
  cacheDir?: string;
  updatePins?: boolean;
  only?: string[];
} = {}): { results: ExternalRepoResult[]; fixturePath: string } {
  const fixturePath = resolve(options.fixturePath ?? join("evals", "fixtures", "external-repos.json"));
  const cacheDir = resolve(options.cacheDir ?? DEFAULT_CACHE);
  const fixture = JSON.parse(readFileSync(fixturePath, "utf8")) as { repos: ExternalRepo[] };
  mkdirSync(cacheDir, { recursive: true });
  const results: ExternalRepoResult[] = [];

  for (const repo of fixture.repos) {
    if (options.only && options.only.length > 0 && !options.only.includes(repo.name)) continue;
    const checkout = join(cacheDir, repo.name);
    let cloned = false;
    try {
      if (!existsSync(join(checkout, ".git"))) {
        execFileSync("git", ["clone", "--depth", "1", "--branch", repo.ref, repo.repo, checkout], {
          stdio: "pipe",
        });
        cloned = true;
      } else {
        execFileSync("git", ["fetch", "--depth", "1", "origin", repo.ref], { cwd: checkout, stdio: "pipe" });
        execFileSync("git", ["checkout", "--force", "FETCH_HEAD"], { cwd: checkout, stdio: "pipe" });
      }
      if (repo.resolved_commit) {
        try {
          execFileSync("git", ["checkout", "--force", repo.resolved_commit], { cwd: checkout, stdio: "pipe" });
        } catch {
          // The pin may be unreachable in a shallow clone; the resolved commit
          // below records what was actually checked out.
        }
      }
      const commit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: checkout, encoding: "utf8" }).trim();
      const dir = repo.subdir ? join(checkout, ...repo.subdir.split("/")) : checkout;
      if (!existsSync(dir)) throw new Error(`subdirectory not found: ${repo.subdir}`);
      const profile = detectProject(dir);
      const derived = deriveDesignMd(dir, {
        libraries: profile.libraries.value.map((library) => library.id),
        supportedLibraries: [
          "shadcn",
          "mui",
          "chakra",
          "mantine",
          "nuxt-ui",
          "radix",
          "antd",
          "bootstrap",
          "vue",
          "svelte",
          "angular",
          "solid",
        ],
        mode: profile.mode,
      });
      results.push({
        name: repo.name,
        repo: repo.repo,
        ref: repo.ref,
        resolved_commit: commit,
        cloned,
        detected: true,
        framework: profile.framework.value,
        styling: profile.styling.value,
        libraries: profile.libraries.value.map((library) => library.id),
        local_components: profile.local_components.value.length,
        needs_input: profileNeedsInput(profile),
        design_md_ok: derived.ok,
        design_sources: derived.sources,
      });
      if (options.updatePins) repo.resolved_commit = commit;
    } catch (error) {
      results.push({
        name: repo.name,
        repo: repo.repo,
        ref: repo.ref,
        resolved_commit: repo.resolved_commit ?? null,
        cloned,
        detected: false,
        framework: null,
        styling: [],
        libraries: [],
        local_components: 0,
        needs_input: [],
        design_md_ok: false,
        design_sources: [],
        error: (error as Error).message,
      });
    }
  }

  if (options.updatePins) {
    writeFileSync(fixturePath, `${JSON.stringify(fixture, null, 2)}\n`, "utf8");
  }
  return { results, fixturePath };
}
