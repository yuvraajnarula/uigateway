# Distribution and registry submission

UI Gateway ships three ways: the npm package, the agent skill (`SKILL.md` +
`references/` + `examples/`) and the MCP server (`npx ui-gateway mcp`). This page
covers how the MCP server is listed and how to publish it.

## Registry metadata in this repo

| File | Purpose |
| --- | --- |
| `server.json` | Official MCP Registry record for `io.github.yuvraajnarula/uigateway`. |
| `package.json` `mcpName` | Proves npm ownership; must equal `server.json` `name`. |
| `smithery.yaml` | Smithery stdio start command and config schema. |

The name must stay `io.github.<owner>/<server>` because ownership is proven with
GitHub (and npm) auth rather than a paid namespace. Keep `server.json` `version`
and `packages[0].version` equal to `package.json` `version`:
`packages/transports/src/registry-metadata.test.ts` fails the build when they
drift, and the registry rejects a version that does not exist on npm.

## Validation

Two layers, because they fail differently:

| Check | Runs | Needs network | Catches |
| --- | --- | --- | --- |
| `packages/transports/src/registry-metadata.test.ts` | `npm test` (offline) | no | name/mcpName/version drift, description length, wrong registry type or transport, files not shipped in the npm package. |
| `npm run check:mcp-registry` | `ci.yml` job `mcp-registry`, and locally | yes | schema violations and registry semantic rules, via the official `mcp-publisher validate`. |
| `npm run check:smithery` | `ci.yml` check job (all three OSes), and locally | no | `smithery.yaml` shape: unknown keys, stdio without a parseable `commandFunction`, `configSchema.required` and `exampleConfig` disagreeing. |

The packed-tarball job also asserts `server.json`, `smithery.yaml`, `action.yml`,
`SKILL.md`, `references/tools.md` and `examples/handoff.json` are inside the npm
package, so a `files` entry cannot silently drop the metadata registries and
agent clients read.

Smithery publishes no machine-readable schema for `smithery.yaml` (its
`docs/build/*` pages document `runtime`, `build` and `startCommand` in prose), so
`scripts/check-smithery-config.ts` encodes that documented shape instead of
importing one. When Smithery changes the reference, update the zod schema there.

The script downloads the publisher release for the current OS/arch into
`.tmp/mcp-publisher/`, then runs `mcp-publisher validate server.json`, which
posts the file to the registry's validation endpoint (no login needed). It exits
non-zero on any schema or semantic error, and is intentionally not part of
`npm test` so the test suite stays offline.

```bash
npm run check:mcp-registry
# downloading mcp-publisher_linux_amd64.tar.gz
# Validating against https://registry.modelcontextprotocol.io...
# ✅ server.json is valid
```

`mcp-publisher validate` is the same gate `publish` applies, so a green CI run
means the release workflow's publish step will not fail on the manifest.

## Official MCP Registry

**Published.** `io.github.yuvraajnarula/uigateway` version `0.1.3` is live and
`active` in the registry as of 2026-12-01T06:48:40Z:
<https://registry.modelcontextprotocol.io/?q=io.github.yuvraajnarula%2Fuigateway>.
Query it directly with
`curl "https://registry.modelcontextprotocol.io/v0/servers?search=io.github.yuvraajnarula/uigateway"`.

That record was published from a checkout: the `v0.1.3` release run failed at
its `npm publish` step (its logs need repository auth to read), so 0.1.3 went to
npm by hand and then to the registry with the commands below after
`mcp-publisher login github`. The release workflow remains the automated path
for the next tag.

Ownership verification reads `mcpName` from the **published** npm package of the
version in `server.json`. A version published before `mcpName` was added cannot
be verified, so publish npm first, then the registry entry:

```bash
npm publish --access public           # release workflow does this on a v* tag
curl -L "https://github.com/modelcontextprotocol/registry/releases/latest/download/mcp-publisher_$(uname -s | tr '[:upper:]' '[:lower:]')_$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/').tar.gz" | tar xz mcp-publisher
./mcp-publisher login github          # device flow, once
./mcp-publisher publish               # reads ./server.json
```

The `release` workflow does the same non-interactively with
`mcp-publisher login github-oidc`, so a tag push updates npm, the GitHub Release
and the registry entry together.

That workflow now publishes npm with [trusted
publishing](https://docs.npmjs.com/trusted-publishers) instead of `NPM_TOKEN`:
the publish job has `id-token: write`, and npm exchanges the job's GitHub OIDC
token for a short-lived credential, attaching provenance automatically. It
requires npm CLI 11.5.1+ on Node 22.14+ (the job runs Node 24 and fails early
with the installed version if npm is older) and a trusted publisher entry for
`ui-gateway` on npmjs.com naming this repository and
`.github/workflows/release.yml`. Without that entry the publish fails with a
permission/404 error, so register it before the first tagged release and delete
the old `NPM_TOKEN` secret afterwards.

To re-publish the same version after editing metadata, bump `version` first: the
registry is append-only per version.

`npx ui-gateway mcp --project <app>` is what the record resolves to; agents that
only read the registry still need the project path, which is why `smithery.yaml`
exposes it as a required `project` config field.

Prerelease versions such as `0.1.3-upstage` are a staging channel: npm publishes
them under the `upstage` dist-tag (never `latest`), the GitHub Release is marked
as a prerelease, and the registry step is skipped because the listing is the
stable one clients resolve. `server.json` still carries the prerelease version
so `registry-metadata.test.ts` keeps it in step with `package.json`.

A hosted alternative, for Arcade and other remote-server hosts, is
`ui-gateway mcp --http` in the repo `Dockerfile`; see
[arcade-deploy.md](./arcade-deploy.md). The registry record stays stdio because
its `packageArguments` describe the npm package, and a remote record needs a
public URL, which this repo does not publish on every release.

## Smithery

### What Smithery's docs currently say (checked 2026-11-30)

`smithery.yaml` is defined by
<https://smithery.ai/docs/build/deployments/typescript> as:

```yaml
runtime: "typescript"                 # remote edge deploy (default)
runtime: "typescript"
target: "local"                       # local distribution (MCPB bundle, beta)
```

Prerequisites for `runtime: "typescript"`: a TypeScript MCP server built on
`@modelcontextprotocol/sdk` that exports a default `createServer` function and a
`package.json` `module` field pointing at that entry. `startCommand` /
`commandFunction` are **not** part of the current documented format.

The published CLI has no local build command any more. `@smithery/cli` v4 only
publishes a URL or an `.mcpb` bundle (`smithery mcp publish`), and the TypeScript
bundle is built by Smithery server-side. The last CLI line with `smithery build`
is v3, so that is what reproduces the bundler locally (checked 2026-11-30).

### How this repo satisfies it

`smithery.yaml` is now `runtime: "typescript"` with `target: "local"` — local
because the gateway reads the target project's files and Smithery's edge runtime
forbids filesystem access and process spawning.

The entry is `packages/transports/src/smithery.ts`, declared by `package.json`
`module`:

- default export `createServer({ config })` returns the MCP server object, built
  on `@modelcontextprotocol/sdk`;
- `configSchema` (a zod object with `project`, default `"."`) is exported from
  the same module, which is how Smithery renders session configuration;
- the 14 tools and the reference resources come from the existing `TOOLS`,
  `callTool` and `RESOURCES` — the entry converts the tool JSON Schemas to the
  SDK's zod shapes instead of maintaining a second tool list;
- `packages/transports/src/smithery.test.ts` connects the real SDK server to a
  real client over an in-memory transport and asserts the tool and resource
  surfaces match the stdio server.
- `createSandboxServer()` returns a server for Smithery's config-less capability
  scan. The scan bundles the entry to CommonJS, where module-scope `import.meta`
  is blanked, so `packages/transports/src/paths.ts` and
  `@uigw/protocol`'s SQLite anchor fall back to `__dirname` / the ambient
  `require`; both used to throw at import time and produce an empty server card.

Verification (network: installs the v3 CLI):

```bash
npx -y @smithery/cli@3.5.0 build
# ✓ Built MCP server ...
# ✓ Smithery shttp bundle created at .smithery/shttp
```

That command bundles the entry and runs the same capability scan Smithery runs
before a deploy. It exits `0` and writes `.smithery/shttp/manifest.json` with a
server card of 14 tools, 9 resources and the `project` config field. The
`import.meta` and jsdom `require.resolve` warnings from the CommonJS pass are
expected. `smithery.test.ts` rebuilds the entry with esbuild and imports the
bundle, so a return of the import-time crash fails `npm test`.

The compiled entry is checked with the real Node loader too: the `sdk-entry` CI
job builds on Node 20 and runs

```bash
node scripts/check-built-entry.mjs
```

which imports `dist/packages/transports/src/smithery.js` and asserts the default
`createServer`, `configSchema` and a constructible `createSandboxServer`. This
matters because the entry reads `package.json` through `with { type: "json" }`,
and `tsx`/`vitest` rewrite import attributes, so typecheck and the unit tests
never exercise the syntax on the minimum supported Node.

`package.json` `module` points at the TypeScript source for Smithery's bundler;
npm consumers are unaffected because `exports` takes precedence and still maps
to `dist/`.

Local distribution is beta in Smithery's docs. Until a listing is live, the
supported install path remains `npx ui-gateway init --project <app>`.
`npm run check:smithery` accepts both this shape and the legacy `startCommand`
one, so a rollback does not break CI.

### Alternative: MCPB bundle

`npm run plugin:bundle` writes an MCPB 0.3 `manifest.json` and
`server/index.js` at the root of `.tmp/ui-gateway-plugin/`. `npm run check:mcpb`
turns that directory into the publishable artifact:

```bash
npm run check:mcpb
# ✅ .tmp/ui-gateway.mcpb: 19 files, 42 KB, ui-gateway@0.1.3 validates against MCPB 0.3
```

`check:mcpb` zips the bundle with `manifest.json` at the archive root, validates
the manifest against the official MCPB 0.3 JSON Schema (draft-07, cached in
`.tmp/mcpb/`, `MCPB_SCHEMA_URL` overrides it), then re-reads the archive to
assert `server.entry_point` exists, every path is relative, and the manifest's
name and version match `package.json`. The `mcpb` CI job runs it, so a schema or
packaging regression fails before a publish.

The upload is a browser flow: sign in at <https://smithery.ai/new> and upload
`.tmp/ui-gateway.mcpb` through the MCPB option. `npm run publish:mcpb` still
drives the documented release API for a workspace that holds a key, and rejects
an `arc_...` key instead of uploading it. Smithery stopped its own API, accounts
and API keys on 2026-10-31 (deprecating its CLI and SDKs), when it became a
non-proxied directory under Arcade. The
listing copy and the post-publish checklist live in
[smithery-listing.md](./smithery-listing.md); the listing is prepared but **not
live**.

The launcher runs `npx -y ui-gateway mcp --project <chosen directory>`, so the
bundle stays small and tracks npm instead of vendoring `node_modules`; the
chosen directory arrives as `UI_GATEWAY_PROJECT` through `user_config.project`.
This path does not depend on Smithery's TypeScript runtime and is the fallback if
local distribution stays beta.

## PulseMCP and awesome-mcp-servers

- PulseMCP indexes the official registry automatically once the entry is live;
  no separate submission. Its "claim" flow only links an existing record to the
  maintainer.
- `punkpeye/awesome-mcp-servers` is a README PR. Add one line under
  *Developer Tools*, matching the existing format, and mention Node 20+:

  ```markdown
  - [yuvraajnarula/uigateway](https://github.com/yuvraajnarula/uigateway) 📇 🏠 🍎 🪟 🐧 - Turns a design handoff into verified UI component mappings for a project's real UI stack (shadcn, MUI, Chakra, Mantine, Nuxt UI, Radix, local components) and refuses with typed errors instead of guessing.
  ```

## GitHub Action and Marketplace

`action.yml` is a composite action; the Marketplace listing is a property of the
release that contains it.

1. Push the tag: `git tag v0.1.3-upstage && git push origin v0.1.3-upstage`. The `release`
   workflow verifies the tag matches `package.json`, publishes to npm and then
   creates the GitHub Release for that tag with this changelog section as notes.
2. Open the created release on GitHub, click **Edit**, tick **Publish this Action
   to the GitHub Marketplace**, pick a primary category (**Developer Tools**) and
   the second category (**Continuous Integration**), accept the Marketplace
   Developer Agreement and save.
3. Verify the badge and usage snippet render on the listing page.

GitHub has no API or workflow input for step 2: the checkbox in the release UI is
the only way to publish an action to the Marketplace. Steps 1 and 3 are
automated; step 2 is a one-time maintainer action per release (later releases can
reuse the same categories by editing the release).

The published listing requires `name`, `description`, `branding` and `runs` in
`action.yml`, all of which are present. The action needs a public repository,
`action.yml` at the tag root, and either a tag or a release event, so keep the
file at the root and do not move it under `.github/` if the Marketplace listing
matters. Both `uses: yuvraajnarula/uigateway@v0.1.3` and the floating
`uses: yuvraajnarula/uigateway@v0.1` (create a moving tag if you want it) resolve
from the same file.
