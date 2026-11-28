import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fixturesDir } from "./golden";
import { resolveExternalPins, runExternalRepos } from "./external-repos";

async function main(): Promise<number> {
  const args = process.argv.slice(2);
  const updatePins = args.includes("--update-pins");
  const pinsOnly = args.includes("--pins-only");
  const onlyIndex = args.indexOf("--only");
  const only = onlyIndex >= 0 ? (args[onlyIndex + 1] ?? "").split(",").filter(Boolean) : undefined;
  if (pinsOnly) {
    const { results, fixturePath } = resolveExternalPins({
      fixturePath: join(fixturesDir(), "external-repos.json"),
      ...(only && only.length > 0 ? { only } : {}),
    });
    process.stdout.write(`${JSON.stringify({ fixture_path: fixturePath, results }, null, 2)}\n`);
    return results.every((result) => result.resolved_commit !== null) ? 0 : 1;
  }
  const { results } = runExternalRepos({
    fixturePath: join(fixturesDir(), "external-repos.json"),
    ...(updatePins ? { updatePins: true } : {}),
    ...(only && only.length > 0 ? { only } : {}),
  });
  const out = join(fixturesDir(), "..", "out", "external-repos-report.json");
  try {
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, `${JSON.stringify({ generated_at: new Date().toISOString(), results }, null, 2)}\n`, "utf8");
  } catch {
    // stdout is the primary contract.
  }
  process.stdout.write(`${JSON.stringify({ results }, null, 2)}\n`);
  return results.every((result) => result.detected && result.design_md_ok) ? 0 : 1;
}

main()
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`${(error as Error).message}\n`);
    process.exitCode = 2;
  });
