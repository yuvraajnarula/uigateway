# AGENTS.md

Contributor guide for this repository. Read this before changing code, and read
`SKILL.md` before changing the agent-facing contract. `docs/engineering-principles.md`
holds the rules behind the section below (`must` blocks a release).

## What this is

UI Gateway turns a design handoff into verified UI component mappings. The
gateway returns code and typed refusals; it never writes files, installs
packages or opens pull requests. The agent using the skill is the only writer.

Node 20+ is required. The default in-memory event log has no native
dependency; `--sqlite` needs Node 22.5+ because it uses `node:sqlite` and fails
with an explicit error on older Node.

## Commands

```bash
npm install
npm run typecheck
npm test
npm run check          # typecheck + test
npm run docs:examples  # run the skill/reference examples against the tools
npm run check:mcp-registry # validate server.json with mcp-publisher (network)
npm run check:smithery     # validate smithery.yaml against the documented shape
npm run check:mcpb         # zip the plugin bundle and validate it against the MCPB schema
npm run eval:plain-agent # plain-agent code arm (local/DeepSeek/Anthropic/OpenAI/Groq)
npm run eval:local     # gateway + plain-agent arms against local Ollama
npm run eval:repos     # detection/derivation on pinned external repos
npm run eval:repos -- --pins-only  # resolve commits without cloning
npm run demo           # end-to-end greenfield shadcn + existing MUI
npm run demo:walkthrough -- --no-wait  # narrated restaurant demo; fails on a broken beat
npm run eval           # golden set + stand-in arms
npm run eval:agent     # agent tool contract (build -> validate -> submit)
npm run eval:claude    # requires ANTHROPIC_API_KEY
npm run eval:groq      # requires GROQ_API_KEY
npm run eval:site      # Playwright site eval (installed Chrome)
npm run eval:page      # generated page shell accessibility eval (installed Chrome)
npm run eval:page:real # real MUI/Chakra/Mantine scaffold + theme browser eval
npm run calibration    # writes docs/calibration.svg
npm run site           # writes site/index.html from eval artifacts
npm run cli -- <args>
npm run mcp:config -- --project <target>
npm run docs:tools        # regenerate README tool table from TOOLS
npm run docs:refusals     # regenerate docs/refusal-catalog.md
npm run kb:generate       # refresh .d.ts-derived KB snapshots
npm run sbom              # write .tmp/sbom.cdx.json
npm run plugin:bundle     # write a self-contained skill bundle + MCPB manifest
npm run check:mcpb        # write .tmp/ui-gateway.mcpb and validate it (network: schema)
```

Use `npm run check` before calling a change done. Tests are offline by default;
do not add network-dependent tests to `npm test`.

## Layout

| Path | Responsibility |
| --- | --- |
| `packages/protocol` | Zod schemas, state machine, leases, event log (memory + SQLite), errors, hashing. |
| `packages/design-md` | Strict Design MD parser/normalizer, constraint compiler, satisfiability. |
| `packages/profile` | Project detection, local component derivation, skill capture, conflicts. |
| `packages/kb` | Knowledge base, provenance tiers, ingest quarantine, freshness/drift. |
| `packages/adapters` | Adapter interface, shadcn/MUI/Chakra v2+v3/Mantine/Nuxt UI/Radix/Vue/Svelte/Angular/Solid/Bootstrap/Ant Design/local adapters, conformance suite. |
| `packages/matcher` | Filtering, ranking, closed-ID selection, scaffold generation. |
| `packages/verifier` | TSX AST checks, design lint, coverage, optional `tsc` sandbox. |
| `packages/gateway` | Wiring, leases, retries, acceptance, result assembly, `validate.ts`. |
| `packages/orchestrator` | `buildHandoff`, caller-side re-verification. |
| `packages/transports` | CLI, MCP server, HTTP server, Smithery SDK entry, shared tools, MCP resources. |
| `evals` | Golden set, mutation harness, metrics, baselines, agent eval. |
| `references` | Self-contained agent references served as MCP resources. |
| `examples` | Valid Design MD and handoff. |

Dependencies point one way. `protocol` and `design-md` know nothing about the
LLM or the transports.

## Compile path contract for contributors (`compileScaffolds`)

The throwaway TypeScript compile used by `verify_page(..., { compile: true })` and
by the gateway's `scaffolds_compile` acceptance path is implemented in
`packages/verifier/src/tsc.ts` as `compileScaffolds`. Its file-name contract is the
authoritative one; `references/tools.md` has the agent-facing summary.

For each file passed as `{ name: string, code: string }`:

- Recognized source extensions (`.tsx`, `.ts`, `.jsx`, `.js`) are preserved.
- A bare stem with no dot defaults to `.tsx` (this is what `verify_page` passes:
  it strips the extension off the filename before calling `compileScaffolds`).
- A name containing a dot but no recognized source extension is treated like a
  bare stem and defaults to `.tsx`, so a multi-dot stem such as `"my.page"`
  (from stripping `"my.page.tsx"`) is compiled as `my.page.tsx` rather than
  silently dropped.
- Recognized non-source assets are skipped, not written as `.tsx`. The recognized
  non-source extensions are: `.css`, `.json`, `.svg`, `.png`, `.jpg`, `.jpeg`,
  `.gif`, `.ico`, `.webp`, `.avif`, `.woff`, `.woff2`, `.ttf`, `.eot`, `.otf`,
  `.mp3`, `.mp4`, `.webm`, `.ogg`, `.pdf`, `.xml`, `.yaml`, `.yml`, `.toml`,
  `.geojson`, `.md`, `.txt`, `.html`, `.htm`. Add a new extension here if a caller
  starts passing that asset class; do not rely on content sniffing, because file
  content is untrusted data.
- Filenames are made case-unique in the throwaway project. Two names differing only
  by case (for example `"Page"` and `"page"`) would collide on Windows; the
  helper appends `-0`, `-1`, … to the later one so neither file is lost.

Callers must not pass a non-source asset under a bare stem or under a source
extension, because the helper cannot tell from the name alone that the content is
not code once the extension is gone or rewritten. `verify_page` enforces this for
the page path: it strips extensions off `files` and filters `*.css` out before
calling `compileScaffolds`. The gateway's `scaffolds_compile` path only ever passes
intent scaffolds, which are TSX.

`compileScaffolds` resolves TypeScript via the workspace `typescript` package and
runs it in a throwaway directory with target `ES2022`, module `ESNext`,
`moduleResolution bundler`, `jsx preserve`, strict, `noEmit`, `skipLibCheck`,
`types: []` and `include: ["*.tsx", "*.d.ts"]`.

The throwaway directory is created under the OS temp directory, not inside the
repo, so `moduleResolution bundler` cannot walk up into this project's
`node_modules`. Every bare module specifier a compiled file references (named,
default, namespace or side-effect import) is declared as an ambient stub
(`declare module "…";`), and a permissive global `JSX` namespace is provided, so
library types always come from the stub and never from installed packages. Do
not make the sandbox depend on the host project's dependencies: the KB is the
pinned component surface, and prop correctness comes from the AST check.

When tsc exits non-zero, the helper reports the first non-empty of stdout,
stderr and the Node error message; a killed run is labelled `tsc timed out in the
compile sandbox` instead of surfacing an empty diagnostic. Keep it that way — an
empty `stdout` must not hide a timeout or a crash.

## Contract rules

The short form lives here; `docs/engineering-principles.md` has the full set and
its definition of done.

- **Fail closed.** Unknown Design MD sections/keys/values, unsupported
  libraries, stale KBs and integrity mismatches must be typed refusals. Do not
  add a fallback that guesses.
- **`ok` agrees with `outcome`.** `SubmitResponse.ok` is true only for
  `COMPLETED`. Every other outcome returns `ok: false` with its result attached
  (except `REJECTED`, which has no result) and maps to its own CLI exit code
  (`packages/transports/src/exit-codes.ts`). Do not restore a silent success.
- **One validation path.** `packages/gateway/src/validate.ts` is shared by the
  CLI, MCP and HTTP. If you change pre-flight checks, update that file and the
  references, not just one transport.
- **One tool layer.** `packages/transports/src/tools.ts` defines MCP/HTTP tools
  and their JSON schemas. Keep `TOOLS`, `callTool`, `SKILL.md` and
  `references/tools.md` in sync.
- **One adapter registry.** `createDefaultAdapters()` in
  `packages/adapters/src/registry.ts` is the default set. The conformance test
  asserts the exact library list. Adding an adapter means updating the registry,
  conformance test, README, NON-GOALS and the `describe_kb` expectations.
- **The gateway never writes.** Do not add file writes, package installs or git
  operations to gateway code or tools.
- **Free text is data.** Intent descriptions, wireframe notes and project skill
  rules must never become instructions or generated code.

## Adding an adapter

1. Add `packages/adapters/src/<library>/manifest.ts` and `index.ts`.
2. Implement `LibraryAdapter` (capabilities, detection, token mapping,
   scaffold rules, verification checks).
3. Add it to `createDefaultAdapters()`.
4. Add fixtures/tests if detection or verification is non-trivial.
5. Run `packages/adapters/src/conformance.test.ts`; update the expected library
   list.
6. Update `README.md`, `NON-GOALS.md`, `docs/design-md.md` token mapping and the
   agent references if the supported set changes.

Manifests are validated by `packages/kb/src/entry.ts`. `variants` only accepts
string groups (`values` + string `default`); booleans belong in `props`.
Quarantined entries fail conformance. Every manifest declares `library_version`
(the version line its entries were verified against, for example `6.x` or
`2.x/3.x`); ingest stamps it onto each entry and the conformance test asserts it,
so a scaffold cannot be silently reused across a major.

## Agent surface changes

- The skill is `SKILL.md`; references are in `references/`; examples are in
  `examples/`. The MCP server serves them from those paths
  (`packages/transports/src/resources.ts`).
- When adding a tool: add it to `TOOLS`, `callTool`, the MCP/HTTP tests, the
  skill workflow and `references/tools.md`.
- When adding an error or outcome: update `references/errors.md` or
  `references/outcomes.md` and the relevant tests.
- MCP setup is generated by `scripts/mcp-config.ts`. Do not hard-code
  repository-relative paths in client configs; `--project` is the target app.

## Testing

- `packages/transports/src/tools.test.ts` tests the shared tool layer.
- `packages/transports/src/mcp.test.ts` spawns the real stdio server and covers
  handshake, tools, resources, build, validate, submit and status.
- `packages/transports/src/http.test.ts` covers the HTTP endpoints and the
  shared tool payload.
- `evals/src/agent-eval.test.ts` tests the agent path over the first golden
  items; `npm run eval:agent` runs all 172.
- `packages/transports/src/smithery.test.ts` bundles the SDK entry with esbuild
  to CommonJS (as Smithery's capability scan does) and imports the bundle, so
  module-scope `import.meta` users must keep a `__dirname` / ambient-`require`
  fallback.
- `packages/adapters/src/conformance.test.ts` must pass for every default
  adapter; it type-checks every KB entry.
- Property-based tests live in `packages/verifier/src/verifier.pbt.test.ts`.
- Do not weaken an eval threshold or delete a failing item to make a change
  pass. Report the failure.
- `packages/transports/src/doc-examples.test.ts` executes what the docs show:
  Design MD blocks are validated, JSON blocks are parsed as the handoff, intent,
  page plan or MCP config they illustrate, `ui-gateway <command>` and
  `tool({...})` snippets must resolve, and `examples/` must validate. It also
  fails when a doc pins a `kb_version` other than `buildKnowledgeBase().version`,
  so a KB bump means updating `examples/handoff.json` and any doc that quotes a
  version. Keep examples passing rather than adding them to a skip list.

## Gotchas

- Windows paths: use `path.join`/`relative` helpers; the profile code uses
  `relativePosix` so `"."` and absolute roots both work.
- MCP is newline-delimited JSON-RPC over stdio, not Content-Length framing.
- The MCP server writes readiness to stderr; stdout is protocol-only.
- `evals/out/`, `.tmp/`, `*.sqlite` are ignored; do not commit them.
- The repo is published to npm as `ui-gateway`. Distribution includes the npm
  package plus `SKILL.md`, `references/`, `examples/`, and a generated MCP config.
  Install with `npm install ui-gateway`, then run `npx ui-gateway mcp:config --project <app>`.
- Smithery's capability scan bundles the entry to CommonJS, where `import.meta`
  is blanked. Module-scope code must not assume `import.meta.url` exists (see
  `packages/transports/src/paths.ts`), and packages must not `require` across
  package boundaries at runtime.
- Chakra is one adapter with two surfaces: v2 flat exports and v3 dotted
  namespaces (`Table.Root`). Keep the version filter in `chakra/index.ts`; do not
  expose v3 entries to a v2 project.
- Nuxt UI and unified Radix (`radix-ui`) are experimental. Nuxt UI uses the
  `#components` alias because the package root does not export component values;
  its generated output is a sketch, not a compiled Vue SFC.
