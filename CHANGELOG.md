# Changelog

All notable changes to UI Gateway are documented in this file.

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
