# Quick start

## 1. Install

```bash
npm install ui-gateway
# or, without adding a dependency:
npx -y ui-gateway --help
```

Node 20+ is enough. `--sqlite` needs Node 22.5+.

## 2. Configure your agent

```bash
npx ui-gateway init --project .
```

`init` detects Claude Code, Cursor, VS Code, OpenCode or a generic MCP client,
writes/merges the config, copies the skill to `.ui-gateway/skill`, and prints
project detection with `needs_input` questions. Use `--dry-run` to preview.

No MCP support? Print the lean CLI skill:

```bash
npx ui-gateway init --project . --print-skill
```

## 3. Map UI

Fast path, two calls:

```text
map_ui({ intents: [
  { id: "save", intent_type: "action", elements: ["save-button"] },
  { id: "orders", intent_type: "data_display", description: "recent orders table" }
]})
```

The response contains mappings, scaffolds, confidence and verification. The
agent writes the files. The gateway never writes, installs or pushes.

## 4. Check existing code

```bash
npx ui-gateway check src --project .   # JSON by default; add --text for a readable list
npx ui-gateway check src --design DESIGN.md
```

Add the GitHub Action (`action.yml`) to post inline PR comments and fail on hard
Design MD violations.

## 5. Derive a Design MD

```bash
npx ui-gateway derive-design-md --project . --out DESIGN.md
npx ui-gateway validate-design DESIGN.md --project .
```

The derivation reads CSS variables, Tailwind theme values, DTCG token files and
an existing `DESIGN.md`; only undefined tokens get the neutral palette.

## 6. See what is still open

```bash
npm run site
```

`site/index.html` is generated from the eval artifacts: benchmark numbers,
external commit pins, adapter maturity and every open caveat with its evidence
and next action. It is not a marketing page; it is the status page for this
repository.
