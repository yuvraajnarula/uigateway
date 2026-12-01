# Changelog

All notable changes to UI Gateway are documented in this file.

## [Unreleased]

## [0.1.3-upstage] - 2026-12-01

A staging build of the 0.1.3 line. Published under the `upstage` dist-tag, so
`latest` stays 0.1.3; it is not published to the MCP Registry.

### Added
- `io.github.yuvraajnarula/uigateway` 0.1.3 is published to the official MCP
  Registry (`active` since 2026-12-01T06:48:40Z), after `npm publish` supplied
  the `mcpName` ownership marker the registry reads.
- `ui-gateway mcp --http` serves the MCP server over Streamable HTTP
  (`POST /mcp`, stateless, JSON responses) from the same method table as stdio,
  so hosted deployments cannot drift from the local server.
- Hosting surface for that container: `docker-compose.yml` mounts one app read
  only, `UI_GATEWAY_TOKEN` puts a constant-time bearer check in front of `/mcp`
  (`/health` stays open for probes), and `npm run check:hosted` verifies a
  deployed URL — health, initialize, the 14 tools, `detect_project` and the
  anonymous refusal — without printing the token.
- `Dockerfile` and `docs/arcade-deploy.md`: Arcade Deploy only accepts Python
  `arcade-mcp` servers, so the supported Arcade path is a container registered
  as a remote MCP server, one mounted project per instance.

### Changed
- The `release` workflow publishes npm with trusted publishing (OIDC) instead
  of `NPM_TOKEN`: `id-token: write`, no token secret, provenance attached by
  npm, plus an early check that the runner's npm CLI is 11.5.1 or newer. It
  needs a trusted publisher entry for `ui-gateway` on npmjs.com naming this
  repository and `release.yml`.

### Fixed
- The MCP `initialize` response reported a stale hard-coded `0.1.1`; it now
  reads the shipped `package.json` version.
- The MCPB bundle's launcher starts npm's `npx-cli.js` with the running Node
  binary instead of spawning `npx` through `cmd.exe`, which failed when the
  host's `PATH` was minimal, and `server/package.json` pins CommonJS so an
  ancestor `"type": "module"` cannot break the entry.

## [0.1.3] - 2026-12-01

### Added
- `server.json` publishes the stdio server to the official MCP Registry
  (`io.github.yuvraajnarula/uigateway`) and `mcpName` in `package.json` proves npm
  ownership, so registries can index `npx ui-gateway mcp` with no manual config.
- `smithery.yaml` now uses Smithery's documented TypeScript runtime with
  `target: "local"`, served by `packages/transports/src/smithery.ts`: a default
  `createServer({ config })` on `@modelcontextprotocol/sdk` that returns the MCP
  server object, exports the `project` `configSchema`, and reuses `TOOLS`,
  `callTool` and `RESOURCES` (JSON Schemas converted to zod shapes) so the SDK
  surface cannot drift from the stdio server. `package.json` `module` points at
  the entry and `@modelcontextprotocol/sdk` is a dependency.
- `packages/transports/src/smithery.test.ts` connects the SDK server to a client
  over an in-memory transport and asserts tools, input schemas, a real tool call,
  error marking and resources all match.
- `docs/mcp-registry.md` documents the submission flow for the official MCP
  Registry, Smithery, PulseMCP and awesome-mcp-servers, plus the Marketplace
  release steps for `action.yml`.
- `npm run check:mcp-registry` downloads the official `mcp-publisher` and runs
  `validate` against the registry endpoint; the `mcp-registry` CI job fails on a
  schema or semantic error before a tag does, and the release workflow runs the
  same check before `npm publish`.
- `npm run check:smithery` validates `smithery.yaml` in the CI check job: the
  documented `runtime`/`target` shape and the legacy stdio `startCommand` shape
  (so a rollback does not break CI), `commandFunction` parseability, and
  `configSchema`/`exampleConfig` agreement.
- `docs/mcp-registry.md` records Smithery's current documented format, why the
  target is `local` (no filesystem in the edge runtime), and the MCPB fallback.
- `npm run plugin:bundle` now also emits an MCPB 0.3 `manifest.json` and a
  `server/index.js` launcher (`npx -y ui-gateway mcp --project <user_config>`),
  so the bundle directory zips into a publishable `.mcpb`.
- `npm run check:mcpb` builds that bundle, zips it to `.tmp/ui-gateway.mcpb`
  with `manifest.json` at the archive root, validates the manifest against the
  official MCPB 0.3 JSON Schema, and re-reads the archive to check
  `server.entry_point`, relative paths and the version. The `mcpb` CI job runs it.
- `npm run publish:mcpb` re-runs `check:mcpb` and then uploads the archive with
  `SMITHERY_API_KEY`, and `docs/smithery-listing.md` records the listing copy,
  the 14 tools, the resources and the post-publish checklist. It is marked not
  live: Smithery stopped its API, accounts and API keys on 2026-10-31 and is now
  a non-proxied directory under Arcade, so publishing is a browser sign-in at
  <https://smithery.ai/new>. The script refuses an Arcade `arc_...` key, which
  authenticates api.arcade.dev rather than Smithery.
- The `sdk-entry` CI job builds on Node 20 and imports the compiled
  `createServer` entry with the real Node loader (`scripts/check-built-entry.mjs`),
  so an import-attribute or Node-22-only API regression in the Smithery entry
  fails CI. `tsx`/`vitest` rewrite `with { type: "json" }`, so typecheck and the
  unit tests cannot see that syntax.
- The packed-install job asserts `server.json`, `smithery.yaml`, `action.yml`,
  `SKILL.md`, `references/tools.md` and `examples/handoff.json` ship in the npm
  tarball.

### Fixed
- The Smithery entry now survives Smithery's CommonJS capability bundle. The
  scan blanks module-scope `import.meta`, so `packageRoot()` and the SQLite
  `createRequire` anchor threw at import time and the build produced an empty
  server card, and the profile package `require`d across into the gateway. The
  pure `buildLayerTree`/`applyLayerOperations` helpers moved to `@uigw/protocol`
  (re-exported from the gateway), and `paths.ts`, `event-log.ts` and the compile
  sandbox's tsc resolution now fall back to `__dirname` / the ambient `require`.
  `smithery.test.ts` bundles the entry with esbuild and asserts the 14 tools and
  9 resources, so the scan path cannot regress silently.
- `templates/next-shadcn` is now a complete shadcn app (`components.json`,
  Tailwind tokens and config, `@/*` alias, `lib/utils.ts`, `app/layout.tsx`,
  `components/ui/*`). Previously it detected as a Next.js app with no UI library
  and no local components, so `validate_handoff` returned `profile_needs_input`
  and a skill-following agent had to stop on the starter it ships itself.

### Changed
- The `release` workflow now creates a GitHub Release from the pushed tag and
  publishes `server.json` to the MCP Registry, so one tag push covers npm, the
  GitHub Release and the registry entry.
- `demo/restaurant` accepts `--project` and runs `validateHandoff`, so the demo
  exercises the same gate as the tools (exit `3` on `profile_needs_input`).
  `run-demo.ts` also takes `--intents` and `--out`.
- `demo/restaurant/walkthrough.mjs` is the runnable version of the demo video:
  nine narrated beats, real commands, frame cut markers and a fail-closed beat
  that writes only under `.tmp/`. It exits non-zero on a failed beat and the CI
  check job runs it with `--no-wait`, so the demo cannot rot silently.
- `docs/demo.gif` (built by `demo/restaurant/gif.py` from the captured frames)
  shows the demo in the README.
- `ui-gateway receipt` now renders the single `blocking` cause (kind, code,
  message) and its concrete `fix` steps, and labels the alternatives column
  "Closest rejected candidates" with the reason each was rejected. Every
  non-COMPLETED receipt names what was chosen, the closest rejected candidates
  and the exact fields the caller must change.
- `refusal_ledger` prefers a result's concrete `blocking.fix` over the keyword
  heuristic, so a refusal cluster carries the exact next action when the gateway
  already computed one.
- `derive_design_md` (tool and CLI) returns `questions`: precise next steps for
  defaulted brand tokens and unresolved constraints, so a caller gets a usable
  starting point plus a short question list instead of authoring a full Design
  MD from scratch.
- `verify_page` adds a `states` check: when `page_plan.required_states` is set,
  the page must wire each state as plain semantic HTML (`state === "<state>"`,
  `aria-busy` for loading, `role="status"` for empty/error) or it fails closed.
  No invented components are introduced.
- `SKILL.md` stays in sync: step 3 reads `derive_design_md` `questions`, step 7
  lists the `MISSING_STATE` check, and the reporting section points at
  `ui-gateway receipt` and `blocking.fix`.
- Adapter maturity is now gated by data: the conformance suite fails if a GA
  adapter has no labeled eval items, or if an adapter reaches the 50-item
  promotion target without being marked GA. No "supported on paper".
- The single-blocking stage is extracted from `gateway.ts` into `blocking.ts`
  (`blockingFor`/`fixForCode`) with its own tests, so the "one blocking object"
  rule is testable and swappable independently of the pipeline. Behavior is
  unchanged.
- The outcome stage is extracted into `outcome.ts` (`aggregateOutcome`,
  `IntentOutcome`) with unit tests covering strict mode and the
  all-unmapped-needs-input case. `gateway.ts` keeps only orchestration.
- The adapter-selection and install-package stages are extracted into
  `resolve.ts` (`selectTargetAdapters`, `collectInstallPackages`) with unit
  tests. Behavior is unchanged.
- The profile stage is extracted into `profile.ts` (`resolveProfile`) with its
  dependencies injected and unit tests for detection, greenfield and hash
  mismatch. `gateway.ts` is now a thin orchestrator over named stages.
- The intent result-assembly stage is extracted into `intent-result.ts`
  (`unmappedIntentResult`, `noMatchFailure`) with unit tests, so building an
  unmapped result and the NO_MATCH failure are testable independently of the
  `runIntent` loop. Behavior is unchanged.
- `SKILL.md` apply step now pins `library_version` (no cross-major reuse) and the
  reporting section shows a non-COMPLETED (PARTIAL) template with the blocking
  cause and fix.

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

## [0.1.2] - 2026-11-29

### Breaking
- `SubmitResponse.ok` is true only for `COMPLETED`; every other outcome returns
  `ok: false` with the result attached and a `blocking` cause. Read `outcome`,
  not `ok`, to decide what happened.
- CLI exit codes follow the outcome (0 `COMPLETED`, 1 `REJECTED`, 3
  `NEEDS_INPUT`, 4 `PARTIAL`, 5 `FAILED`, 6 `AMBIGUOUS`, 7 `EXPIRED`).
- Bundle-size ranking is gone: `bundle_size_kb` values were package-level
  duplicates, not measurements. The field, the `bundleSizeScoring` option and
  the `bundle-size` helpers are deprecated no-ops for one minor (below); the
  script that wrote the fabricated values is removed.

### Migration
- Replace `if (response.ok)` with a check on `response.outcome`, and report
  `blocking.code` / `blocking.fix` for non-success runs.
- Update CI scripts that treated any response as success: only exit 0 means
  `COMPLETED`; 3, 4, 6 and 7 still carry a result.
- Drop `bundleSizeScoring` from gateway/matcher calls. Passing it is accepted
  but ignored until 0.3.0; no per-component size data exists, and the
  `bundle-size` exports must not be used for size claims.
- Read `library_version` from `describe_kb` entries/mappings and keep generated
  scaffolds on the same major; the scaffold header records `library@line`.

### Deprecated
- `bundle_size_kb` (KB entry schema), `bundleSizeScoring` (gateway/matcher
  options) and the `@uigw/kb` `bundle-size` exports (`fetchBundleSizeFromBundlephobia`,
  `fetchBundleSizes`, `bytesToKb`, `estimateComponentBundleSize`) are accepted
  and ignored for one minor, then removed in 0.3.0.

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
- KB entries and mappings carry `library_version` (the version line the entries
  were verified against), `describe_kb` exposes it per library, and every
  scaffold starts with a `// library@line` header so it is not reused across
  majors. The KB version moves to `kb-2026.11.3`.
- Freshness checks accept an `official_hosts` allowlist: a documentation URL on
  any other host is rejected and never cited. Reports carry
  `confidence_score` (0–1) alongside the human confidence band.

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
- Scaffolds no longer invent placeholder content: the `"Item"` fallback,
  `option-1`/`tab-1` values and the fake `/avatar.png` are gone. Copy comes from
  the intent label, then element name, then description; with none the component
  renders without children. Loading/empty/error states come from the page shell
  (`page_plan.required_states`), not from advice text in each component.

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

  **Release note:** 0.1.2 is a pre-1.0 release that changes the
  `SubmitResponse` shape, CLI exit codes, the KB version and the bundle-size
  surface. The engineering-principles doc ships in the npm package's existing
  `docs/` directory.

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
