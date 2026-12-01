# Smithery listing

**Status: prepared, not published.** The MCPB bundle builds and validates against
the MCPB 0.3 schema (`npm run check:mcpb`). Two facts stand between that archive
and a live listing, and neither is this repository's to fix:

- Smithery became part of Arcade on 2026-08-05, and on 2026-10-31 it shut down
  its MCP proxy, managed identity, **API, accounts, API keys, CLI and SDKs**
  (<https://www.smithery.ai/future>). `smithery.ai` remains as a non-proxied
  directory, "now powered by Arcade.dev".
- The only credential offered to this task was an **Arcade** project key
  (`arc_...`), which authenticates `api.arcade.dev`. On 2026-12-01 it was set as
  `SMITHERY_API_KEY`: the bundle rebuilt and validated, then Smithery answered
  `Authentication failed: 401 Invalid API key or session token` on the release
  upload and on `GET /namespaces`. A public `GET /servers` read returns 200
  without any credential, so that response says nothing about the key. An
  acquisition does not share credentials: an Arcade key is not a Smithery key,
  and Arcade's own MCP server quickstart builds Arcade-hosted servers rather
  than listing anything on Smithery.

So publishing is a **browser sign-in** at <https://smithery.ai/new>, which no
CLI or agent session can complete on your behalf. The rest of this page is the
copy and checklist for that flow; treat every URL as the expected target, not a
live page.

## Listing identity

| Field | Value |
| --- | --- |
| Qualified name | `yuvraajnarula/ui-gateway` |
| Display name | UI Gateway |
| Version | the `package.json` version at publish time (`0.1.3-upstage` today) |
| Type | MCPB bundle, `server.type: node`, target local |
| Tagline | Verified UI component mappings for your app's real UI stack; refuses with typed errors instead of guessing. |
| Author | yuvraajnarula |
| Repository | <https://github.com/yuvraajnarula/uigateway> |
| Homepage | <https://github.com/yuvraajnarula/uigateway#readme> |
| License | MIT |
| Keywords | ui, gateway, design-system, component-mapping, shadcn, mui, chakra, mantine, mcp, typescript |

Long description:

> UI Gateway turns a design handoff into verified, library-specific UI component
> mappings. It detects the project's UI stack, returns vetted components and
> scaffolds, and fails closed with typed refusals. The gateway never writes
> files; the agent applies the returned code.

## What the listing exposes

Server card: **14 tools**, **9 resources**, no prompts. The tools come from
`packages/transports/src/tools.ts`; `smithery.test.ts` asserts the SDK surface and
this list cannot drift.

| Tool | Purpose |
| --- | --- |
| `detect_project` | Detect framework, styling, libraries, local components and skill files. |
| `describe_kb` | List supported libraries, licenses, availability and entries. |
| `hash_design_md` | Hash a Design MD after deterministic normalization. |
| `import_design_md` | Read and validate a Design MD from the project. |
| `import_design_tokens` | Convert a DTCG token file into Design MD tokens. |
| `validate_design_md` | Validate a Design MD against the grammar and profile. |
| `build_handoff` | Build a hash-pinned handoff from a Design MD and intents. |
| `validate_handoff` | Run pre-flight and semantic checks on a handoff. |
| `submit_handoff` | Submit a validated handoff and receive verified mappings. |
| `verify_page` | Read-only page check: syntax, anchors, regions, ids, alt text, landmarks. |
| `derive_design_md` | Infer a Design MD from CSS variables, Tailwind, DTCG and DESIGN.md. |
| `map_ui` | Two-call happy path over build and submit. |
| `refusal_ledger` | Summarize repeated refusals and suggest fixes. |
| `get_handoff` | Read a handoff's state, ownership and result. |

Resources: `design-md`, `handoff`, `outcomes`, `errors`, `patterns`,
`composition`, `tools` references plus the `example/design-md` and
`example/handoff` examples, all under the `ui-gateway://` scheme.

Configuration: one field, `project` (directory, required), which the launcher
passes to the published CLI as `--project`. The bundle does not vendor
`node_modules`; `server/index.js` runs `npx -y ui-gateway mcp`, so the listing
tracks npm.

## Publish

Primary path, in a browser. `npm run check:mcpb` first writes and validates the
archive; the upload itself is Smithery's MCPB flow
(<https://smithery.ai/docs/build/publish>):

```bash
npm run check:mcpb                 # writes and validates .tmp/ui-gateway.mcpb
```

1. Open <https://smithery.ai/new> and sign in (email, Google or GitHub).
2. Choose the local / **MCPB bundle** option rather than a server URL.
3. Upload `.tmp/ui-gateway.mcpb` and complete the publishing flow. Expect the
   qualified name `yuvraajnarula/ui-gateway`; the page shows the canonical name
   before you confirm if the workspace slug differs.
4. The bundle carries `manifest.json`, so the page should render the 14 tools and
   the `project` config from it instead of scanning a URL.

Secondary path, the release API. Smithery still documents
`PUT /servers/{qualifiedName}/releases` with a multipart `bundle`, even though the
shutdown notice lists the API and API keys as retired. `npm run publish:mcpb`
drives it through `@smithery/cli` 4.11.1 and re-runs `check:mcpb` first, so a
stale or schema-invalid archive cannot be sent:

```bash
SMITHERY_API_KEY=<smithery workspace key> npm run publish:mcpb
SMITHERY_SERVER=<namespace>/<server> npm run publish:mcpb    # if the name differs
```

The script rejects an `arc_...` key with an explanation instead of uploading,
because that is an Arcade credential. If Smithery reissued you a workspace key
this path is worth one attempt; otherwise use the browser flow.

## Verify after publishing

1. Open `https://smithery.ai/server/yuvraajnarula/ui-gateway` and confirm it
   resolves (the dashboard shows the canonical URL if the name differs).
2. Check the server card shows 14 tools and 9 resources, and that `project`
   renders as a required directory field.
3. Install through the listing, point `project` at a shadcn or MUI app, and call
   `detect_project`; the same payload the local server returns should come back.
4. Replace the status line at the top of this page with the live URL and date, and
   add the listing to the Discovery section of `README.md`.

## Known limits

- Local distribution (MCPB, `target: "local"`) is beta in Smithery's docs.
- The launcher needs `npx` and network access on first run; the bundle is small
  (42 KB) but not self-contained by design.
- Publishing needs an interactive sign-in, so it cannot run in CI or from an
  agent session. Only the archive build and validation are automatable.
- The listing's install UX for local bundles is Smithery's, not this
  repository's, so check the install flow on the live page rather than assuming
  it here.
