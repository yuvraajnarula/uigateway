#!/usr/bin/env tsx
import { existsSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

interface Args {
  project: string;
  client: "generic" | "opencode";
}

function parseArgs(): Args {
  const args = process.argv.slice(2);
  let project = process.cwd();
  let client: Args["client"] = "generic";
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--project" && i + 1 < args.length) {
      project = args[++i];
    } else if (args[i] === "--client" && i + 1 < args.length) {
      const value = args[++i];
      if (value !== "generic" && value !== "opencode") {
        throw new Error(`unknown client "${value}"; use "generic" or "opencode"`);
      }
      client = value;
    }
  }
  return { project: resolve(project), client };
}

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const tsxCli = join(repoRoot, "node_modules", "tsx", "dist", "cli.mjs");
const gatewayCli = join(repoRoot, "packages", "transports", "src", "cli.ts");

const { project, client } = parseArgs();
if (!existsSync(tsxCli)) {
  process.stderr.write(
    `tsx was not found at ${tsxCli}. Run "npm install" in ${repoRoot} first.\n`,
  );
  process.exit(1);
}
if (!existsSync(gatewayCli)) {
  process.stderr.write(`gateway CLI was not found at ${gatewayCli}.\n`);
  process.exit(1);
}
if (!existsSync(project)) {
  process.stderr.write(`project directory does not exist: ${project}\n`);
  process.exit(1);
}

const command = ["node", tsxCli, gatewayCli, "mcp", "--project", project];

if (client === "opencode") {
  process.stdout.write(
    `${JSON.stringify(
      {
        $schema: "https://opencode.ai/config.json",
        mcp: {
          "ui-gateway": {
            type: "local",
            command,
            enabled: true,
          },
        },
      },
      null,
      2,
    )}\n`,
  );
} else {
  process.stdout.write(
    `${JSON.stringify(
      {
        mcpServers: {
          "ui-gateway": {
            command: command[0],
            args: command.slice(1),
          },
        },
      },
      null,
      2,
    )}\n`,
  );
}

process.stderr.write(
  client === "opencode"
    ? `\nPaste the "mcp" entry above into your OpenCode config. --project is ${project}.\n`
    : `\nPaste the JSON above into your MCP client config. --project is ${project}.\n` +
        `Use "npm run mcp:config -- --project <dir> --client opencode" for OpenCode.\n`,
);
