# Distribution

## What ships

`npm pack` includes `dist/`, `scripts/`, `evals/`, `references/`, `examples/`,
`docs/`, `templates/`, `skills/`, `action.yml`, `SKILL.md` and the policy files.
The CLI shebang is `node`; consumers do not need `tsx`.

## Listings

1. Build the plugin bundle: `npm run plugin:bundle` (writes `.tmp/ui-gateway-plugin`).
2. MCP registry: publish the server entry (`npx ui-gateway mcp`).
3. Claude Code plugin marketplace / skills directories: the bundle contains
   `SKILL.md`, `references/`, `examples/` and `.mcp.json`.
4. npm keywords already include `mcp`, `design-system`, `shadcn`, `mui`,
   `chakra`, `mantine`.

External listing submission, launch posts, demo videos and design-partner case
studies are outreach tasks; this repository cannot perform them. The assets they
need (templates, plugin bundle, benchmark method, refusal catalog) are here.

## Starter templates

- `templates/next-shadcn`
- `templates/vite-mui`
- `templates/vite-mantine`

Each has a working `.mcp.json`, a valid `DESIGN.md`, a CI workflow and a page the
agent can edit.

## Launch story

Lead with `BENCHMARK.md`, including where the gateway loses. The honest claim is
narrow: verified mappings and typed refusals, not "the model always picks right".

## Case studies

Use `evals/out/*.json` and `ui-gateway receipt` output as the before/after
evidence. A receipt is self-contained HTML: mapped intents, the single blocking
cause with its concrete fix, the closest rejected candidates and why, refusals
and confidence signals.
