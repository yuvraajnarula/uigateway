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
- Every non-success `SubmitResponse` (and its result) carries one `blocking`
  object: `kind` (`error`, `input`, `acceptance`, `page_check`), `code`,
  `message`, `retryable` and concrete `fix` steps.
- `ui-gateway preview <result.json>` renders a result as standalone HTML with no
  React, build step or JavaScript.
- `ui-gateway kb-freshness <library> --current <version>` (and the
  `checkFreshness` module) compares the KB pin with the npm registry and cited
  `--docs` pages. It returns proposals only and never edits the KB or opens a PR.
- Validation reports now carry typed `errors` (`code`, `message`, `retryable`);
  `design_errors` entries carry a `code` and `retryable` too.
- Agent eval reports rounds: `tool_calls_total`, `tool_calls_per_item` and
  `max_tool_calls`.
- Tests for Design MD prose and hostile wireframe labels, a Brew Atlas
  card/form/feedback regression, and adapter-count/changelog drift checks.

### Changed
- README updated to reflect the current adapter set and npm publishing
- `NON-GOALS.md` updated for the current adapter support
- `--out` on the CLI echoes `wrote <path>` on stderr, so stdout stays machine
  readable. `check` prints JSON by default; `--text` keeps the readable list.
- `NO_MATCH` now names the closest candidate, the verification failure that
  rejected it and a suggested fix instead of only reporting an attempt count.
- `INTEGRITY_MISMATCH` is `retryable: false` (the same bytes always fail), the
  skill and reference tables agree, and the tool error helper uses the code's
  real retryability instead of a hard-coded `false`.
- Runtime dependencies are pinned exactly (`typescript`, `undici`, `zod`).
- A near-tie in selection is resolved when exactly one close candidate declares
  a prop that the wireframe element names (element `customer-email` selects the
  input whose `type` includes `email`). Candidate scores are unchanged; two prop
  matches, or a match far behind the top two, still abstain. Golden-set hit rate
  moves 0.983 → 0.988 with silent-wrong unchanged at 0.012.

### Changed
- `SubmitResponse.ok` is true only when `outcome` is `COMPLETED`. `PARTIAL`,
  `NEEDS_INPUT`, `AMBIGUOUS`, `FAILED` and `EXPIRED` now return `ok: false` with
  the result still attached; only `REJECTED` has no result. **Breaking** for
  callers that read `ok` as "a response arrived": read `outcome` instead.
- `ui-gateway submit` and the other submit-style commands exit 0, 1, 3, 4, 5, 6
  or 7 for `COMPLETED`, `REJECTED`, `NEEDS_INPUT`, `PARTIAL`, `FAILED`,
  `AMBIGUOUS` and `EXPIRED`; 2 remains an internal error. The table is in
  `references/outcomes.md` and the CLI usage text.
- `result_hash` now covers the result body minus `result_hash`, `started_at`,
  `completed_at` and `owner`, so identical handoffs hash identically across
  clock values and gateway processes.

### Fixed
- Scaffolds no longer emit `href="#"`. A navigation intent uses its pinned
  `target`; without one the scaffold renders no link and adds a cleanup note.
- Composed pages are checked by the page verifier before they are returned.
  Failing checks downgrade `COMPLETED` to `PARTIAL` and are reported in
  `result.page.verification` (`passed`, `checks`, `issues`).
- Removed the stale duplicate `DEFAULT_KB_VERSION` (`kb-2026.11.1`) from
  `packages/protocol`; the adapters registry value is the only source.
- `NON-GOALS.md` no longer claims a `design_md_updates` write path or that the
  gateway may edit a Design MD; it now states the read-only contract and the
  three CLI writers.
- `examples/handoff.json`, `examples/website-demo-handoff.json` and
  `references/handoff.md` pinned the previous KB version; they match the KB
  again, and the demo handoff's navigation intents carry real targets.
- Wireframe labels are escaped before they reach JSX text or attributes, so a
  label containing markup, quotes or braces renders as text and cannot inject
  elements or statements into a scaffold.

### Removed
- Bundle-size scoring and the per-component `bundle_size_kb` values: they were
  package-level duplicates, not measurements. The schema field, ranking option,
  `packages/kb/src/bundle-size.ts` and `scripts/fetch-bundle-sizes.ts` are gone,
  and `docs/parking-lot.md` says so.

### Documentation
- `docs/engineering-principles.md`: the rules behind the contract section of
  `AGENTS.md`, split into ten areas (correctness, honest interfaces, errors,
  agent-first design, output quality, testing, security, KB freshness, change
  management, definition of done) and using "must" only for rules a release can
  be blocked on. Linked from `AGENTS.md` and `CONTRIBUTING.md`.

  **Version note:** documentation only. No handoff schema, error code, tool
  contract, output shape or `kb_version` change, and no behavior change, so this
  is a patch release. The file ships in the npm package's `docs/` directory,
  which is already listed in `files`; no packaging change is needed.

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
