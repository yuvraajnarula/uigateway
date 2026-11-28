# Design MD format

The Design MD is the constraint authority in a handoff. It is parsed strictly: unknown sections, keys and values are errors, because the gateway cannot enforce what it did not understand. Meaning is never guessed; every deterministic normalization is recorded in `normalizations`.

## Example

```markdown
# Design MD: Operations Dashboard

## Tokens
- color.primary: #0F172A
- color.surface: #ffffff
- color.text: #0f172a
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

Sub-headings (`###`) are ignored and recorded as normalizations. Prose outside a section is ignored and recorded. Anything else is an error.

## Tokens

Token names are free-form namespaced keys (`color.primary`, `radius.md`, `shadow.card`) but the prefix decides validation:

| Prefix | Kind | Accepted values |
| --- | --- | --- |
| `color` | color | 3, 6 or 8 digit hex; lowercased and 3-digit shorthand expanded |
| `font` | font | any string |
| `radius`, `space`, `spacing` | length | `<number>px` or `<number>rem` |
| `mode` | mode | `light` or `dark` |
| anything else | other | any string |

Normalizations are recorded, never inferred: `#0F172A` becomes `#0f172a` with a note; `#abc` becomes `#aabbcc` with a note. A color that is not hex is an `INVALID_VALUE` error.

Duplicate tokens are preserved in `token_definitions`; two different values for one token are an `UNSATISFIABLE_CONSTRAINTS` contradiction naming both.

## Preferences

| Key | Values | Default (recorded) |
| --- | --- | --- |
| `preferred_libraries` | comma-separated library ids | none |
| `reuse_order` | subset of `local, installed, new` | `local, installed, new` |
| `new_dependencies` | `forbid` \| `ask` \| `allow` | `ask` |
| `on_conflict` | `project` \| `design_md` \| `ask` | `ask` |

Policy precedence: a field the Design MD sets explicitly wins. Otherwise the handoff's `project_context.policy` applies.

## Constraints

| Key | Meaning | Enforcement |
| --- | --- | --- |
| `forbid_pattern` | forbidden visual technique | lint on generated code |
| `forbid_library` | library may not be used | candidate filter + import lint |
| `preferred_library` | soft ordering hint | ranking only |
| `max_new_dependencies` | cap on new packages | satisfiability + acceptance |
| `require_token` | token must exist | satisfiability |

Supported patterns: `gradient`, `inline-style`, `arbitrary-tailwind`, `important`, `animation`, `shadow`. Anything else is a compile error rather than a rule the gateway pretends to enforce.

Soft constraints use the same keys. They never fail verifier checks; they are reported and used only for preference.

## Satisfiability

Before matching, the gateway checks the Design MD against itself and the project profile. Each failure names the pair:

- a preferred library that is also forbidden;
- a required token that is not defined;
- two different values for one token;
- `max_new_dependencies: 0` in an existing project where no preferred library is installed;
- a preferred library with no adapter (`UNSUPPORTED`).

## Token mapping

Adapters translate tokens into their own theme surface:

- shadcn: `color.primary` → `--primary` CSS variable, `radius.md` → `--radius`, and so on.
- MUI: `color.primary` → `palette.primary.main`, `radius.md` → `shape.borderRadius`.
- Chakra UI v2: `color.primary` → `colors.primary.500`, `radius.md` → `radii.md`. Chakra v3 uses the same theme paths; component names are version-filtered.
- Mantine: `color.primary` → `colors.blue[6]`, `radius.md` → `radius.md` (theme paths).
- Nuxt UI: `color.primary` → `--ui-primary`, `radius.md` → `--ui-radius` (CSS variables).
- Unified Radix: `project-tokens` strategy; primitives are unstyled and the project owns the CSS.
- Local components: `project-tokens` strategy, no remote theme.

Unknown tokens are kept and reported; they are not silently dropped into a library theme.
