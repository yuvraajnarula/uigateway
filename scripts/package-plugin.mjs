#!/usr/bin/env node
/**
 * Bundle the skill, references, examples, a ready MCP config and an MCPB
 * manifest into one directory that can be dropped into a plugin marketplace,
 * copied to a client's skill location, or zipped to `.mcpb` and published
 * (`smithery mcp publish <bundle>.mcpb`). Run with `npm run plugin:bundle`.
 *
 * The MCPB manifest (schema 0.3) points at `server/index.js`, a launcher that
 * runs `npx -y ui-gateway mcp` so the bundle stays small and always tracks the
 * published CLI. `user_config.project` is passed through as
 * `UI_GATEWAY_PROJECT`, which the launcher turns into `--project`.
 */
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const out = join(root, ".tmp", "ui-gateway-plugin");
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

for (const entry of ["SKILL.md", "references", "examples"]) {
  const source = join(root, entry);
  if (!existsSync(source)) {
    console.error(`missing ${entry}`);
    process.exit(1);
  }
  cpSync(source, join(out, entry), { recursive: true });
}

writeFileSync(
  join(out, ".mcp.json"),
  `${JSON.stringify(
    {
      mcpServers: {
        "ui-gateway": { command: "npx", args: ["-y", "ui-gateway", "mcp", "--project", "."] },
      },
    },
    null,
    2,
  )}\n`,
);

const manifest = {
  manifest_version: "0.3",
  name: "ui-gateway",
  display_name: "UI Gateway",
  version: pkg.version,
  description:
    "Verified UI component mappings for your app's real UI stack; refuses with typed errors instead of guessing.",
  long_description:
    "UI Gateway turns a design handoff into verified, library-specific UI component mappings. It detects the project's UI stack, returns vetted components and scaffolds, and fails closed with typed refusals. The gateway never writes files; the agent applies the returned code.",
  author: { name: pkg.author ?? "yuvraajnarula", url: pkg.homepage },
  repository: { type: "git", url: pkg.repository.url },
  homepage: pkg.homepage,
  license: pkg.license,
  keywords: pkg.keywords,
  server: {
    type: "node",
    entry_point: "server/index.js",
    mcp_config: {
      command: "node",
      args: ["${__dirname}/server/index.js"],
      env: { UI_GATEWAY_PROJECT: "${user_config.project}" },
    },
  },
  user_config: {
    project: {
      type: "directory",
      title: "Project directory",
      description: "The app UI Gateway should detect and map against.",
      required: true,
    },
  },
  tools_generated: true,
};

mkdirSync(join(out, "server"), { recursive: true });
writeFileSync(join(out, "manifest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
writeFileSync(
  join(out, "server", "index.js"),
  `#!/usr/bin/env node
// MCPB launcher: run the published CLI so the bundle tracks npm instead of
// vendoring node_modules. The host passes the chosen directory as
// UI_GATEWAY_PROJECT via mcp_config.env.
//
// CommonJS on purpose: the bundle has no package.json, so a .js entry is
// parsed as CJS by Node.
const { spawn } = require("node:child_process");

const args = ["-y", "ui-gateway", "mcp"];
const project = process.env.UI_GATEWAY_PROJECT;
if (project) args.push("--project", project);

const child = spawn("npx", args, { stdio: "inherit", shell: process.platform === "win32" });
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
child.on("exit", (code, signal) => {
  process.exit(code || (signal ? 1 : 0));
});
`,
);

writeFileSync(
  join(out, "README.md"),
  [
    "# UI Gateway plugin",
    "",
    "This directory is a self-contained skill bundle and an MCPB bundle.",
    "",
    "## As a skill",
    "",
    "1. Copy `SKILL.md`, `references/` and `examples/` to your client's skill location.",
    "2. Merge `.mcp.json` into the client's MCP config.",
    "3. Or run `npx ui-gateway init --project <app>` to do both.",
    "",
    "## As an MCPB bundle",
    "",
    "`manifest.json` (schema 0.3) points at `server/index.js`, which runs",
    "`npx -y ui-gateway mcp --project <chosen directory>`. Zip the contents of this",
    "directory so `manifest.json` sits at the archive root:",
    "",
    "```bash",
    "cd .tmp/ui-gateway-plugin && zip -r ../ui-gateway.mcpb .",
    "smithery mcp publish .tmp/ui-gateway.mcpb -n <namespace>/ui-gateway",
    "```",
    "",
    "The bundle needs Node 20+ and network access on first run (npx downloads the CLI).",
    "",
  ].join("\n"),
);

console.log(`plugin bundle written to ${out}`);
console.log(`mcpb manifest:  ${join(out, "manifest.json")} (ui-gateway@${pkg.version}, tools_generated)`);
