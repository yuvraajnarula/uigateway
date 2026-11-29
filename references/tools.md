# Tools and MCP setup

The gateway exposes the same tools over MCP (stdio) and HTTP. The skill assumes
MCP. If MCP is unavailable, use the CLI equivalents in `README.md`.

## Tool order

Fast path (recommended):

```text
map_ui({ intents, path: "." })
  -> (write the returned scaffolds)
  -> verify_page (for composed pages)
```

`map_ui` composes detect -> derive Design MD -> build -> validate -> submit. Use
`mode: "lookup"` for a read-only ranking with no lease or event-log write.
Only use the granular flow when you need to inspect or edit an intermediate:

```text
detect_project
  -> describe_kb
  -> derive_design_md   (or import_design_md for an existing file)
  -> import_design_md   (reads DESIGN.md from disk, validates, returns content + hash)
  -> validate_design_md (repeat until ok)
  -> build_handoff
  -> validate_handoff (must be ok)
  -> submit_handoff
  -> (write files)
  -> verify_page (for composed pages)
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
`self_test`. Each library carries `library_version` (the version line its entries
were verified against, for example `6.x`) and `source_url`; each entry carries
the same `library_version` and mappings repeat it. Keep generated code on that
version line. Call it before choosing intents. Use the returned `version` as the
handoff's `kb_version` if you assemble a handoff manually.

If `library` is unknown, returns `UNSUPPORTED` with the available ids.

### `hash_design_md`

Input: `{ design_md: string }`.

Returns the normalized sha256. `build_handoff` already does this; use it only
when editing a handoff by hand.

### `import_design_md`

Input: `{ path: string, project_dir?: string, mode?: "greenfield" | "existing" }`.

Reads a Design MD file from the project filesystem, validates it against the
strict grammar, and returns its raw content, normalized hash, and full
validation report (`design_errors`, `satisfiable`, `contradictions`,
`unsupported`, `checks`, etc.). Use this before `build_handoff` so the Design
MD text and hash are pinned from the file on disk. Returns `ok: false` with
`design_errors` when the file is missing or the Design MD fails validation.

The workflow becomes:

```text
detect_project
  -> describe_kb
  -> import_design_md   (reads DESIGN.md from disk, validates, returns content + hash)
  -> build_handoff      (uses the imported design_md)
  -> validate_handoff
  -> submit_handoff
```

### `import_design_tokens`

Input: `{ path: string, project_dir?: string }`.

Reads a DTCG (Design Tokens Community Group) JSON file and converts its tokens
into Design MD token entries under a `## Tokens` section. Returns the token
list, the Design MD fragment, and any validation errors. Use this before
`import_design_md` / `build_handoff` when design tokens are defined in DTCG
format and need to be merged into the Design MD.

Example DTCG input:

```json
{
  "$design": {
    "tokens": {
      "color": {
        "primary": { "$value": "#0f172a", "$type": "color" }
      },
      "radius": {
        "md": { "$value": "8px", "$type": "dimension" }
      }
    }
  }
}
```

Produces:

```markdown
## Tokens
- color.primary: #0f172a
- radius.md: 8px
```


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
  "acceptance_criteria": [{ "type": "all_intents_mapped" }, { "type": "scaffolds_compile" }],
  "scaffold_mode": "page",
  "page_import_prefix": "@/components/intents"
}
```

Returns `{ ok: true, handoff, validation, composition_plan }`. `handoff` is
complete and hash-pinned. `validation` is the same report as
`validate_handoff`. `composition_plan` is the derived or explicit
`page_plan` (or `null`).

`scaffold_mode` is `"component"` (default) or `"page"`. In page mode
`submit_handoff` also returns a composed `page` shell. `page_plan` is optional;
when omitted the builder assigns one region per intent in intent order, nav
targets for navigation intents, a stack-below-`md` rule and
`loading`/`empty`/`error` required states. A supplied plan must cover every
intent exactly once, use unique region ids/orders, and reference existing
regions from responsive rules.

`page_import_prefix` changes generated page component imports from `./intent`
to that prefix, e.g. `@/components/intents/intent`. Write the scaffolds there.

Defaults:
- `project.dir` is the gateway's `--project` when omitted.
- `acceptance_criteria` is the same `DEFAULT_ACCEPTANCE` as the library:
  `[{ "type": "all_intents_mapped" }, { "type": "scaffolds_compile" }]`. The tool and
  the orchestrator no longer disagree; pass a narrower list to skip compilation.
- The wireframe is generated from the intents.
- `kb_version` is the gateway's current KB version.

If `validation.ok` is false or `validation.profile_needs_input` is non-empty,
fix the input or ask the user, then rebuild. Do not submit.

### `validate_handoff`

Input: `{ handoff: object, project_dir?: string }`.

A page-mode handoff without a page plan is rejected with `INVALID_HANDOFF`.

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

`ok` is true only when `outcome` is `COMPLETED`; every other outcome returns
`ok: false` with the result still attached (except `REJECTED`) and a single
`blocking` cause (`kind`, `code`, `message`, `retryable`, `fix`) — the same
object is on the result. Read `references/outcomes.md` before applying anything.

Extra result fields when present:
- `warnings`: typed non-fatal warnings, including `PREFERRED_COMPONENT_NOT_RETRIEVED`
  with `reason`, `suggested_fix` and the per-id `checks`.
- `page_plan`: the contract the result was built against.
- `page`: composed page shell (page mode only), with `region_order`,
  `missing_intents`, import wiring, `files` (`page.css`), `providers` for
  mixed-library wrappers, and `verification` — the page checks the gateway ran
  on its own output (`passed`, `checks`, `issues`). A failing page check
  downgrades `COMPLETED` to `PARTIAL`. Responsive code uses the mapped
  library's surface (Tailwind, MUI `sx`, Chakra props or external CSS).
- `token_projection`: Design MD tokens projected to each target adapter
  (`css-variables`, `theme-object` or `project-tokens`).

### Page file artifacts, page-state wiring, provider wrapper, and TypeScript compile

When `build_handoff` is given a `page_import_prefix`, the generated `Page` file imports the page components from that prefix (for example `"@/components/intents"`). If no prefix is set, the gateway infers one from the project's `tsconfig.json` `paths`: first `@/*`, then `~/`, then the first non-relative path alias; if inference succeeds it writes `${alias}/components/intents` into the page plan.

When the page plan includes `required_states`, the composed page writes two generated files in the returned scaffold:

- `page-state.ts` — the `PageState` union and `resolvePageState` helper. The page's `Page.tsx` imports `import type { PageState } from "./page-state";`; it no longer inlines `type PageState = ...`.
- `page.css` — the page's scoped CSS. When states are present, this is emitted as the second file so the order stays predictable; tests should locate `page.css` by filename, not by index.

The generated page no longer contains inline `<style>` blocks. It imports the CSS file with `import "./page.css";`. If an existing project page uses an external CSS file, `verify_page` now checks that file too when its relative path is given alongside the page code.

When the handoff's page plan includes providers, the scaffold can return a typed provider wrapper:

- `PageProviders.tsx` — a `PageProviders({ children, ...themes, ...props })` wrapper built from the scaffold's `providers` hint. Each provider contributes its `library`, `module`, and `component`; when the related token projection emits a per-library theme file (for the supported libraries: `theme.mui.ts`, `theme.chakra.ts`, `theme.mantine.ts`), the provider hint can include `theme_file`.
- `provider_filename` / `provider_code` on the scaffold tell the caller the wrapper file name and source.

Token projections now emit per-library theme files and a merge helper:

- MUI: `theme.mui.ts` exports `designThemeOverrides` and `designTheme = createTheme(designThemeOverrides)`. The accompanying file `theme.mui.merge.ts` exports `mergeDesignTheme(existing: Theme)`.
- Chakra: `theme.chakra.ts` exports `designThemeOverrides` and `designTheme = extendTheme(designThemeOverrides)`. Merge file: `theme.chakra.merge.ts` → `mergeDesignTheme(existing: Theme)`.
- Mantine: `theme.mantine.ts` exports `designThemeOverrides` and `designTheme = createTheme(designThemeOverrides)`. Merge file: `theme.mantine.merge.ts` → `mergeDesignTheme(existing: MantineThemeOverride)` using `mergeThemeOverrides(existing, designThemeOverrides)`.

If the app already has a theme, the merge helper is the recommended entry point: pass the project's existing theme object to `mergeDesignTheme(existing)`. Tokens that must be parsed to numbers (for example `shape.borderRadius`) remain numbers in the override; Mantine color tuples are preserved as arrays; white/black are promoted to the theme root.

`verify_page` now has two more typed failures:

- `UNRESOLVED_IMPORT` — the verifier could not resolve a relative import the scaffold used.
- `COMPILE_ERROR` — when `compile` is enabled, the throwaway-project TypeScript compilation returned a non-zero exit, and the verifier reports that along with whichever other conflict it already detected. The message says which kind of failure it was. `tsc reported errors in generated scaffolds; first diagnostic: …` means the code really does not type-check and needs a fix. `tsc timed out in the compile sandbox; first diagnostic: …` means the compile budget ran out — a slow machine, not necessarily bad code. Retry a timeout once; if it repeats, report the exact message instead of rewriting code that type-checks.

### `verify_page`

Input: `{ code: string, filename?: string, files?: [{ filename, code }], page_plan?: object, compile?: boolean }`.

Read-only check of a page source. Reports `issues` with `code`, `message` and
`file`, plus checks named `syntax`, `anchors`, `ids`, `imports`, `responsive`, `a11y`,
`landmarks` and `states`. It catches dead (`href="#"`) and broken anchors, missing page-plan
region ids, duplicate ids, unused imports, missing `img` alt, links/buttons
without an accessible name, a missing `<main>`, duplicate display utilities
and conflicting responsive utilities at the same breakpoint. When `page_plan`
declares `required_states`, the `states` check fails closed unless the page wires
each one as plain semantic HTML (a `state === "<state>"` branch, `aria-busy` for
`loading`, a `role="status"` message for `empty`/`error`) — no invented
components. Responsive checks
cover Tailwind `className`, MUI `sx`, Chakra responsive props and scoped CSS
declarations, including a supplied `page.css`. If related JS/TS files are
passed, relative imports must resolve to one of them. When `compile` is `true`,
the verifier also compiles the scaffolds with the page source against a throwaway
TypeScript project and reports `COMPILE_ERROR` if that fails (alongside any other
conflict it already detected). It does not run a browser, type-check or write
files.

#### How `compile: true` compiles the scaffolds (`compileScaffolds`)

When `compile` is `true`, `verify_page` passes the page source and the related
source files you supplied to an internal helper, `compileScaffolds`. The same
helper is also used by the gateway's `scaffolds_compile` acceptance path. Its
contract for each file's `name` is:

- A `name` with a recognized source extension (`.tsx`, `.ts`, `.jsx`, `.js`)
  keeps that extension. For example `"orders-table.tsx"` is written as
  `orders-table.tsx`.
- A `name` with no dot at all is a bare stem and defaults to `.tsx`. For
  example `"Page"` is written as `Page.tsx`. This is the form `verify_page` uses
  for the page code and for every file it receives: it strips the extension off
  the filename before passing it, so `"Page.tsx"` becomes `"Page"`.
- A `name` with a recognized non-source extension is skipped and not written at
  all, so those assets do not silently become `.tsx` files. The recognized
  non-source extensions are `.css`, `.json`, `.svg`, `.png`, `.jpg`, `.jpeg`,
  `.gif`, `.ico`, `.webp`, `.avif`, `.woff`, `.woff2`, `.ttf`, `.eot`, `.otf`,
  `.mp3`, `.mp4`, `.webm`, `.ogg`, `.pdf`, `.xml`, `.yaml`, `.yml`, `.toml`,
  `.geojson`, `.md`, `.txt`, `.html` and `.htm`.
- A `name` that contains a dot but does not end in a recognized extension
  (for example `"my.page"`, which would come from stripping `"my.page.tsx"`)
  is treated like a bare stem and defaults to `.tsx`, so it is compiled as
  `my.page.tsx` rather than silently dropped.
- Filenames are made case-unique in the throwaway project. Two files whose names
  differ only by case (for example `"Page"` and `"page"`) collide on Windows;
  the helper appends `-0`, `-1`, … to the later one so neither file is lost.
  Callers do not need to de-duplicate names themselves.

Because of these rules, a caller does not need to pass a file's extension at all
for source files — bare stems are enough — but the caller **must not** pass a
non-source asset (CSS, JSON, images, …) under a bare stem or under a source
extension, because the helper cannot tell that the content is not code once the
extension is gone or rewritten. `verify_page` enforces this: it filters `*.css`
out of `files` before passing anything to `compileScaffolds`, and the gateway's
`scaffolds_compile` path only ever passes intent scaffolds, which are TSX.

`compileScaffolds` resolves TypeScript via the workspace `typescript` package and
runs it in a throwaway directory with `target ES2022`, `module ESNext`,
`moduleResolution bundler`, `jsx preserve`, `strict`, `noEmit`, `skipLibCheck`,
`types: []` and `include: ["*.tsx", "*.d.ts"]`. The directory lives under the OS
temp directory, and every bare module those files import is declared as an
ambient stub, so the check never reads the host project's `node_modules`: the KB
is the pinned component surface and prop correctness comes from the AST check,
not from installed library types. It returns the tsc output and a boolean
`compiled` that is false when tsc exited non-zero or timed out; a timeout is
reported as `tsc timed out in the compile sandbox` with whatever output the
process produced.

### `map_ui`

Input: `{ intents: Intent[], path?: string, design_md?: string, mode?: "submit" | "lookup", scaffold_mode?: "component" | "page", k?: number }`.

Two-call happy path. Returns `design_md`, `design_hash`, `design_source`
(`derived` or `provided`), `handoff_id`, `outcome`, `acceptance`, per-intent
`mapping`/`scaffold`/`verification`/`missing_information`, `page`,
`token_projection` and `state`. In `lookup` mode it returns ranked candidates
per intent and writes nothing. A refused submit returns the typed response so
the caller can ask the user instead of retrying blindly.

### `derive_design_md`

Input: `{ path?: string, design_md?: string, mode?: "greenfield" | "existing" }`.

Derives a strict Design MD from CSS custom properties, Tailwind theme values,
DTCG token files or an existing `DESIGN.md`. Returns `design_md`, `hash`,
`inferred`, `defaults`, `unknown`, `questions`, `sources`, `satisfiable`,
contradictions and validation. The neutral palette fills only tokens the project
does not define; `questions` lists the precise next steps (which defaulted brand
tokens to confirm, which constraints to resolve) so the caller is never forced to
author a full Design MD from scratch.

### `refusal_ledger`

Input: `{ handoff_id?: string }`.

Reads the event log and groups repeated refusal reasons (`NEEDS_INPUT`,
`AMBIGUOUS`, `FAILED`, `PARTIAL`) with counts, affected handoffs and a suggested
fix. When the result carries a `blocking` object, its concrete `fix` steps are
used verbatim; otherwise a keyword heuristic fills in. Use it to turn recurring
refusals into a local component or a Design MD change.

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
| `ui-gateway://reference/patterns` | Page plan, dashboard pattern, page checks. |
| `ui-gateway://reference/composition` | Version-sensitive composition and token APIs. |
| `ui-gateway://reference/tools` | This file. |
| `ui-gateway://example/design-md` | Example Design MD. |
| `ui-gateway://example/handoff` | Complete example handoff. |

Read `ui-gateway://reference/handoff` before building your first handoff.

## MCP setup

One command detects the client, writes/merges the config and copies the skill:

```bash
npx ui-gateway init --project /absolute/path/to/your/app
```

To print a config without writing anything:

```bash
npx ui-gateway mcp:config --project /absolute/path/to/your/app
npx ui-gateway mcp:config --project /absolute/path/to/your/app --client cursor
```

`--client` accepts `generic`, `claude`, `cursor`, `vscode` and `opencode`. The
published command is:

```json
{
  "mcpServers": {
    "ui-gateway": {
      "command": "npx",
      "args": ["-y", "ui-gateway", "mcp", "--project", "/absolute/path/to/your/app"]
    }
  }
}
```

`--project` is the application the agent is editing, not the gateway repository.
Relative tool paths resolve against it. Restart the client after changing the
config. Without MCP, `npx ui-gateway init --project <app> --print-skill` prints
the CLI-mode skill.

If your client supports environment variables, set the project path there
instead of hard-coding it. Do not point `--project` at a parent directory that
contains unrelated projects; `detect_project` will read its files.

## HTTP alternative

```bash
npx ui-gateway http --project /absolute/path/to/your/app --port 3456
```

Then call `/tools`, `/tools/call`, `/handoff`, `/validate`, `/validate-design`,
`/project` or `/kb`. The HTTP server exposes the same tool payloads as MCP.
