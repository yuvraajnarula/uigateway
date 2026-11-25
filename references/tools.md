# Tools and MCP setup

The gateway exposes the same tools over MCP (stdio) and HTTP. The skill assumes
MCP. If MCP is unavailable, use the CLI equivalents in `README.md`.

## Tool order

```text
detect_project
  -> describe_kb
  -> validate_design_md (repeat until ok)
  -> build_handoff
  -> validate_handoff (must be ok)
  -> submit_handoff
  -> get_handoff (if ownership/status is unclear)
```

Do not skip straight to `submit_handoff`. `build_handoff` and
`validate_handoff` are cheaper than a rejected submission and catch the same
pre-flight errors.

## Tools

### `detect_project`

Input: `{ path?: string }`.

Detects framework, styling, installed libraries, local components and project
skill files. Relative paths resolve against the gateway's `--project`; `"."`
means the target project. Returns `path`, `profile`, and `needs_input`.

Use it first. If `needs_input` is non-empty, ask the user before building a
handoff.

### `describe_kb`

Input: `{ library?: string, project_dir?: string, include_entries?: boolean }`.

The MCP/HTTP server normally returns the KB it was started with (`--project`);
`project_dir` is used only when no server KB is configured.

Returns the KB `version`, `content_hash`, `libraries`, `entries` and
`self_test`. Call it before choosing intents. Use the returned `version` as the
handoff's `kb_version` if you assemble a handoff manually.

If `library` is unknown, returns `UNSUPPORTED` with the available ids.

### `hash_design_md`

Input: `{ design_md: string }`.

Returns the normalized sha256. `build_handoff` already does this; use it only
when editing a handoff by hand.

### `validate_design_md`

Input: `{ design_md: string, project_dir?: string, mode?: "greenfield" | "existing" }`.

Returns `hash`, `design_errors`, `normalizations`, `warnings`, `policy`,
`preferred_libraries`, `token_count`, `satisfiable`, `contradictions`,
`unsupported` and `checks`. `ok` is true only when there are no design errors,
no project error, and the design is satisfiable.

Call until `ok: true`.

### `build_handoff`

Input:

```json
{
  "design_md": "...",
  "intents": [{ "id": "save", "intent_type": "action", "elements": ["save-button"] }],
  "project": { "dir": "." },
  "acceptance_criteria": [{ "type": "all_intents_mapped" }]
}
```

Returns `{ ok: true, handoff, validation }`. `handoff` is complete and
hash-pinned. `validation` is the same report as `validate_handoff`.

Defaults:
- `project.dir` is the gateway's `--project` when omitted.
- `acceptance_criteria` is `[{ "type": "all_intents_mapped" }]` when omitted.
- The wireframe is generated from the intents.
- `kb_version` is the gateway's current KB version.

If `validation.ok` is false or `validation.profile_needs_input` is non-empty,
fix the input or ask the user, then rebuild. Do not submit.

### `validate_handoff`

Input: `{ handoff: object, project_dir?: string }`.

Runs the gateway's pre-flight checks plus a strict semantic gate:

- JSON schema and supported `schema_version`;
- `design_md_hash` matches the normalized Design MD;
- Design MD compiles (unknown sections/keys/values are errors);
- semantic validation (duplicate ids, unknown wireframe nodes, impossible
  nesting, missing information); any error-severity issue blocks `ok`;
- project profile hash matches its own hash;
- Design MD is satisfiable against the profile;
- pinned `kb_version` is fresh;
- an adapter supports the project framework.

Validation is stricter than submission on intent-level semantic issues:
submission may accept such a handoff and return `PARTIAL` or `NEEDS_INPUT`,
but `validate_handoff` reports `ok: false` so you fix or ask first.

Returns `ok` plus `errors`, `design_errors`, `semantic_issues`,
`expected_design_md_hash`, `profile_hash_matches`, `profile_needs_input`,
`kb_fresh`, `satisfiable`, `contradictions`, `unsupported` and `checks`. Each
semantic issue has `code`, `severity` (`error` or `warning`), `disposition`
(`reject_handoff`, `quarantine_intent` or `needs_input`), `message` and optional
`intent_id` / `node_id`.

Submit only when `ok: true` and `profile_needs_input` is empty. If it is false,
read `errors` and fix the cause.

### `submit_handoff`

Input: `{ handoff: object }`.

Returns the gateway response plus `state` and `ownership_returned`. Read
`references/outcomes.md` before applying anything.

### `get_handoff`

Input: `{ handoff_id: string }`.

Returns `state`, `ownership_returned`, `content_hash`, `created_at`, `owner`,
`lease` and `result`. Use it after a submit whose ownership is unclear, or to
check whether a result already exists. Re-submitting the same id/content is
idempotent.

## Resources

MCP clients can read these without calling a tool:

| URI | Content |
| --- | --- |
| `ui-gateway://reference/design-md` | Design MD grammar and checklist. |
| `ui-gateway://reference/handoff` | Handoff schema, wireframe and examples. |
| `ui-gateway://reference/outcomes` | Outcome table, reporting template, writing rules. |
| `ui-gateway://reference/errors` | Error codes and retry policy. |
| `ui-gateway://reference/tools` | This file. |
| `ui-gateway://example/design-md` | Example Design MD. |
| `ui-gateway://example/handoff` | Complete example handoff. |

Read `ui-gateway://reference/handoff` before building your first handoff.

## MCP setup

From the gateway repository, print a ready-to-paste config:

```bash
npm install
npm run mcp:config -- --project /absolute/path/to/your/app
```

The output uses the repository's local `tsx` and the target project path. Add it
to your MCP client's config (for example `.mcp.json` or the client's settings).
The important parts are:

```json
{
  "mcpServers": {
    "ui-gateway": {
      "command": "node",
      "args": [
        "<gateway-repo>/node_modules/tsx/dist/cli.mjs",
        "<gateway-repo>/packages/transports/src/cli.ts",
        "mcp",
        "--project",
        "/absolute/path/to/your/app"
      ]
    }
  }
}
```

`--project` is the application the agent is editing, not the gateway repository.
Relative tool paths resolve against it. Restart the client after changing the
config.

If your client supports environment variables, set the project path there
instead of hard-coding it. Do not point `--project` at a parent directory that
contains unrelated projects; `detect_project` will read its files.

## HTTP alternative

```bash
npm run cli -- http --project /absolute/path/to/your/app --port 3456
```

Then call `/tools`, `/tools/call`, `/handoff`, `/validate`, `/validate-design`,
`/project` or `/kb`. The HTTP server exposes the same tool payloads as MCP.
