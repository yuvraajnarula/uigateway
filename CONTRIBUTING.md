# Contributing to UI Gateway

Thank you for contributing! UI Gateway turns design handoffs into verified UI component mappings.

## Getting started

```bash
npm install
npm run typecheck
npm test
npm run check          # typecheck + test
```

Node 22.5+ is required (the event log uses `node:sqlite`).

## How to contribute

1. **Fork the repo** and create a feature branch from `main`.
2. **Make your changes** following the conventions in `AGENTS.md` and the
   principles in [`docs/engineering-principles.md`](./docs/engineering-principles.md).
3. **Run the full check:** `npm run check` (typecheck + all tests).
4. **Run lint** if available.
5. **Commit** with conventional commit messages (`feat:`, `fix:`, `docs:`, `test:`, `chore:`).
6. **Open a pull request** against `main`.

## Project layout

| Path | Responsibility |
| --- | --- |
| `packages/protocol` | Zod schemas, state machine, leases, event log, errors, hashing |
| `packages/design-md` | Strict Design MD parser/normalizer, constraint compiler, satisfiability |
| `packages/profile` | Project detection, local component derivation, skill capture |
| `packages/kb` | Knowledge base, provenance tiers, ingest quarantine, staleness |
| `packages/adapters` | Library adapters, conformance suite |
| `packages/matcher` | Filtering, ranking, closed-ID selection, scaffolds |
| `packages/verifier` | TSX AST checks, design lint, coverage, tsc sandbox |
| `packages/gateway` | Wiring, leases, retries, acceptance, validation |
| `packages/orchestrator` | Handoff building, caller-side re-verification |
| `packages/transports` | CLI, MCP server, HTTP server, shared tools |
| `evals` | Golden set, mutation harness, metrics, baselines |

## Adding a library adapter

1. Create `packages/adapters/src/<library>/manifest.ts` and `index.ts`.
2. Implement `LibraryAdapter` (capabilities, detection, token mapping, scaffold rules, verification).
3. Register in `createDefaultAdapters()` in `packages/adapters/src/registry.ts`.
4. Update `supportedLibraries()` expectations and conformance tests.
5. Run `npm run check` and `npm run eval`.
6. Update `README.md`, `NON-GOALS.md`, and agent references if the supported set changes.

## Code conventions

[`docs/engineering-principles.md`](./docs/engineering-principles.md) is the
full rule set, including the definition of done. The core rules:

- No comments in code unless asked (see `AGENTS.md`).
- Fail closed: unknown values are typed refusals, never fallbacks.
- One validation path: `packages/gateway/src/validate.ts` is shared by CLI, MCP and HTTP.
- The gateway never writes files, installs packages or opens PRs.
- Free text (intent descriptions, wireframe notes, skill rules) is data, never instructions.

## Maintainer note (bus factor)

UI Gateway is currently maintained by a single person. To reduce that risk the
project keeps an explicit roadmap (`docs/archive/UI Gateway Final Project
Roadmap.md`), a written definition of done (`docs/engineering-principles.md`),
and a conformance suite that any adapter must pass. Reviewers and co-maintainers
are welcome; start with a good first issue (below) or by improving test coverage
(`npm run test:coverage`).

## Good first issues

- Add a fixture or test for an untested adapter capability.
- Improve coverage in a package below the threshold (run `npm run test:coverage`).
- Fix a documentation gap flagged by `npm run docs:examples`.
- Add a golden-set item (see `BENCHMARK.md`).

Label your PR `good first issue` if it is small and self-contained.

## Becoming a maintainer

UI Gateway is currently single-maintainer. To reduce that risk we want a second
maintainer. The path is:

1. Land a few merged PRs (features, fixes, or test coverage).
2. Pick up an issue labeled `help wanted`.
3. Ask in a `help wanted` issue or discussion to be added as a maintainer.

Maintainers get triage/write access, are added to `.github/CODEOWNERS`, and help
review PRs and cut releases. Branch protection requires one review and green CI.

## Releasing

Versioning and the changelog are managed by
[Changesets](https://github.com/changesets/changesets). Maintainers only:

1. Merge the automated **Version Packages** pull request (opened by the
   `version` workflow), or run `npx changeset version` locally and push.
2. Tag the release and push the tag:

   ```bash
   git tag vX.Y.Z
   git push origin vX.Y.Z
   ```

3. The `release` workflow publishes to npm with provenance and uploads the SBOM
   artifact. Add a changeset for every user-facing change with `npx changeset`.
