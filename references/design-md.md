# Design MD reference

Design MD is the constraint authority in a handoff. The gateway parses it
strictly: unknown sections, keys and values are errors. Meaning is never
guessed. Every deterministic normalization is recorded in `normalizations`.

Use `validate_design_md` until `ok: true` before building a handoff.

## Complete example

```markdown
# Design MD: Operations Dashboard

## Tokens
- color.primary: #0F172A
- color.surface: #ffffff
- color.text: #0f172a
- color.muted: #64748b
- radius.md: 8px
- font.sans: Inter
- space.md: 16px
- mode: light

## Preferences
- preferred_libraries: shadcn
- reuse_order: local, installed, new
- new_dependencies: allow
- on_conflict: ask

## Hard constraints
- forbid_pattern: gradient
- forbid_library: antd
- max_new_dependencies: 2
- require_token: color.primary

## Soft constraints
- preferred_library: shadcn
```

## Sections

| Heading | Recognised as |
| --- | --- |
| `Tokens` / `Design tokens` | token definitions |
| `Preferences` / `Policy` / `Preferences and policy` | policy and preferred libraries |
| `Hard constraints` / `Hard` | hard constraints |
| `Soft constraints` / `Soft` | soft preferences |

`###` sub-headings are ignored and recorded as normalizations. Prose outside a
section is ignored and recorded. Any other heading is an error.

## Tokens

Token names are free-form namespaced keys (`color.primary`, `radius.md`,
`shadow.card`). The prefix decides validation:

| Prefix | Kind | Accepted values |
| --- | --- | --- |
| `color` | color | 3, 6 or 8 digit hex; lowercased and 3-digit shorthand expanded |
| `font` | font | any string |
| `radius`, `space`, `spacing` | length | `<number>px` or `<number>rem` |
| `mode` | mode | `light` or `dark` |
| anything else | other | any string |

Colors must be hex. `#0F172A` becomes `#0f172a` with a normalization note.
`#abc` becomes `#aabbcc` with a note. A non-hex color is an `INVALID_VALUE`
error.

Duplicate token names are preserved in `token_definitions`. Two different
values for the same token are an `UNSATISFIABLE_CONSTRAINTS` contradiction
naming both.

## Preferences

| Key | Values | Default (recorded) |
| --- | --- | --- |
| `preferred_libraries` | comma-separated library ids | none |
| `reuse_order` | subset of `local, installed, new` | `local, installed, new` |
| `new_dependencies` | `forbid` \| `ask` \| `allow` | `ask` |
| `on_conflict` | `project` \| `design_md` \| `ask` | `ask` |

Policy precedence: a field the Design MD sets explicitly wins. Otherwise the
handoff's `project_context.policy` applies.

## Constraints

| Key | Meaning | Enforcement |
| --- | --- | --- |
| `forbid_pattern` | forbidden visual technique | lint on generated code |
| `forbid_library` | library may not be used | candidate filter + import lint |
| `preferred_library` | soft ordering hint | ranking only |
| `max_new_dependencies` | cap on new packages | satisfiability + acceptance |
| `require_token` | token must exist | satisfiability |

Supported patterns: `gradient`, `inline-style`, `arbitrary-tailwind`,
`important`, `animation`, `shadow`. Anything else is a compile error.

Soft constraints use the same keys. They never fail verifier checks; they are
reported and used only for ranking.

## Satisfiability errors

Before matching, the gateway checks the Design MD against itself and the
project profile. Each failure names the pair:

- a preferred library that is also forbidden;
- a required token that is not defined;
- two different values for one token;
- `max_new_dependencies: 0` in an existing project where no preferred library
  is installed;
- a preferred library with no adapter (`UNSUPPORTED`).

## Token mapping

Adapters translate tokens into their own theme surface:

- shadcn: `color.primary` -> `--primary` CSS variable, `radius.md` -> `--radius`.
- MUI: `color.primary` -> `palette.primary.main`, `radius.md` -> `shape.borderRadius`.
- Chakra UI v2/v3: `color.primary` -> `colors.primary.500`, `radius.md` -> `radii.md`.
- Nuxt UI: `color.primary` -> `--ui-primary`, `radius.md` -> `--ui-radius`.
- Unified Radix: project tokens; primitives are unstyled.
- Mantine: `color.primary` -> `colors.blue[6]`, `radius.md` -> `radius.md` (theme paths).
- Local components: `project-tokens` strategy; no remote theme.

Unknown tokens are kept and reported; they are not silently dropped into a
library theme.

## Agent checklist

1. Start with a `# Design MD: <name>` title.
2. Use only the four section headings above.
3. Use `key: value` list items, one per line.
4. Quote nothing; values are plain strings.
5. Call `validate_design_md`. Fix every `design_errors` entry and every
   contradiction before proceeding.
6. Keep the final text. `build_handoff` pins its hash.
