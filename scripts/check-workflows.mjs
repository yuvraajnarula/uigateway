#!/usr/bin/env node
/**
 * Fail when a workflow reintroduces a long-lived npm credential.
 *
 *   npm run check:workflows
 *
 * npm publishing uses trusted publishing (OIDC): the release job holds no npm
 * token, and npm exchanges the job's GitHub OIDC token for a short-lived
 * credential. A `NPM_TOKEN` secret, a `NODE_AUTH_TOKEN` env var or an
 * `//registry.npmjs.org/:_authToken` line silently restores the long-lived
 * credential this repo removed, so CI refuses it.
 *
 * The files are parsed as YAML rather than grepped, so prose in comments and
 * docs ("no NPM_TOKEN") does not trip the check.
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import yaml from "js-yaml";

const dir = join(process.cwd(), ".github", "workflows");
if (!existsSync(dir)) {
  console.error(`missing ${dir}`);
  process.exit(2);
}

const banned = [
  { test: /(^|[^A-Za-z0-9_])NPM_TOKEN([^A-Za-z0-9_]|$)/, why: "long-lived npm publish secret" },
  { test: /NODE_AUTH_TOKEN/, why: "npm token environment variable" },
  { test: /_authToken/i, why: ".npmrc auth token entry" },
];

/** Every string in a parsed document, with a dotted path for the report. */
function walk(value, path, visit) {
  if (typeof value === "string") {
    visit(value, path);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => walk(entry, `${path}[${index}]`, visit));
    return;
  }
  if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      visit(key, `${path}.${key} (key)`);
      walk(entry, `${path}.${key}`, visit);
    }
  }
}

const problems = [];
const files = readdirSync(dir).filter((name) => name.endsWith(".yml") || name.endsWith(".yaml"));
for (const name of files.sort()) {
  const file = join(dir, name);
  let doc;
  try {
    doc = yaml.load(readFileSync(file, "utf8"));
  } catch (error) {
    problems.push(`${name}: not valid YAML (${error.message})`);
    continue;
  }
  walk(doc, name, (text, path) => {
    for (const rule of banned) {
      if (rule.test.test(text)) {
        problems.push(`${path}: ${rule.why}`);
      }
    }
  });
}

// The positive half: the tokenless path must stay in place, or the guard above
// is trivially satisfied by a release workflow that simply stopped publishing.
const releasePath = join(dir, "release.yml");
if (existsSync(releasePath)) {
  const release = yaml.load(readFileSync(releasePath, "utf8"));
  const job = release?.jobs?.publish;
  if (!job) {
    problems.push("release.yml: no publish job");
  } else {
    if (job.permissions?.["id-token"] !== "write") {
      problems.push("release.yml: publish job needs `id-token: write` for trusted publishing");
    }
    const publish = (job.steps ?? []).find(
      (step) => typeof step?.run === "string" && step.run.includes("npm publish"),
    );
    if (!publish) {
      problems.push("release.yml: no step runs `npm publish`");
    } else if (publish.env && Object.keys(publish.env).length > 0) {
      problems.push(`release.yml: npm publish step sets ${Object.keys(publish.env).join(", ")}; trusted publishing needs no credential`);
    }
  }
}

if (problems.length > 0) {
  console.error("✗ workflows carry an npm credential or lost the trusted-publishing setup:");
  for (const problem of problems) console.error(`  - ${problem}`);
  process.exit(1);
}

console.log(`✅ ${files.length} workflows use trusted publishing: no npm tokens, release.yml has id-token: write`);
