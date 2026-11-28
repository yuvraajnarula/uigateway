# Changelog

All notable changes to UI Gateway are documented in this file.

## [0.1.1] - 2026-11-28

### Added
- `ui-gateway mcp:config` CLI command that prints a ready-to-paste config for
  generic, Claude Code, Cursor, VS Code and OpenCode clients using the published
  `npx -y ui-gateway mcp` command.
- `ui-gateway init` one-command setup: detects the client, writes/merges the MCP
  config, copies the skill/references/examples and prints project detection with
  `needs_input` questions.
- `ui-gateway init --print-skill` lean skill-only mode for clients without MCP.
- `map_ui` two-call tool (`submit` and read-only `lookup`) and `derive_design_md`.
- `refusal_ledger` tool that groups repeated refusals and suggests fixes.
- `ui-gateway check` for existing files, a composite GitHub Action with inline PR
  comments, `ui-gateway receipt` HTML reports and `import-figma` intent import.
- `ui-gateway derive-design-md` and derivation from CSS variables, Tailwind
  config, DTCG files or an existing DESIGN.md.
- BM25 retrieval, rules-first/LLM escalation selection, fitted confidence
  weights, isotonic calibration and ECE reporting.
- Adapter maturity metadata (GA vs experimental) in `describe_kb`.
- Type-derived KB snapshots, a nightly KB freshness workflow, SBOM generation and
  a provenance release workflow.
- `eval:plain-agent`, `eval:repos`, task-outcome metrics and `BENCHMARK.md`.
- Adversarial skill-injection and parser/schema fuzz tests.
- Starter templates for Next + shadcn, Vite + MUI and Vite + Mantine.
- `examples/`, `docs/`, `templates/`, `skills/` and `action.yml` are now shipped
  in the npm package.

### Fixed
- The CLI shebang is `node`, not `tsx`, so an installed package runs without a
  devDependency on tsx.
- Reference and example resources resolve from both source and compiled layouts.
- `--sqlite` now fails with an explicit "Node 22.5+" message instead of a raw
  `node:sqlite` import error; the default in-memory log runs on Node 20.
- README tool list matches `TOOLS` (11 tools) and documents `mcp:config`, `init`
  and the CLI fallback.

## [Unreleased]

### Added
- Library adapters for Vue, Svelte, Angular, SolidJS, Bootstrap and Ant Design (10 total)
- Compiled output build (`tsconfig.build.json`, `npm run build`, `dist/`)
- npm `main`, `types`, `exports` and `bin` fields pointing to compiled output
- CI workflow runs `npm run build` to verify compilation

### Changed
- README updated to reflect 10 adapters and npm publishing
- `NON-GOALS.md` updated for 10-adapter support

## [0.1.0] - 2026-11-28

### Added
- Initial public release of UI Gateway as `ui-gateway` on npm
- shadcn/ui, MUI, Chakra UI v2 and Mantine library adapters
- Local components adapter for existing projects
- Knowledge base with provenance tiers, ingest quarantine and staleness checks
- Design MD strict parser, normalizer, constraint compiler and satisfiability
- Gateway with leases, hash-chained event log, idempotency and typed refusals
- CLI, MCP server (stdio JSON-RPC) and HTTP server transports
- Phase 9 eval harness with vendor MCP + tsc comparison
- Token projection and per-library theme generation
