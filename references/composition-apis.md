# Version-sensitive composition APIs

The gateway pins a (library, version) pair in the KB. Generated scaffolds use
only APIs declared in that entry. When you compose a page or theme by hand,
check the installed major version first; a prop that worked last major often
does not exist in the next one.

## MUI

- **v5 / v6:** `<Stack direction="row" spacing={2} alignItems="center" />` and
  `<Box display="flex" gap={2} />` accept system props directly.
- **v7 / v9 (current line):** `Stack` still owns `direction`, `spacing`,
  `divider` and `useFlexGap`. Treat flex props such as `alignItems`,
  `justifyContent` and `flexWrap` as **`sx`-only**: use
  `<Stack direction="row" sx={{ alignItems: "center" }} />`. The newer major
  removed direct flex props from `Stack`; `Box` system props are also being
  narrowed to `sx`.
- Theme: `createTheme({ palette, typography, shape })` from
  `@mui/material/styles`; wrap with `ThemeProvider` and `CssBaseline`. Do not
  import from `@mui/styles` (removed in v6+).
- Slot APIs (`slots`, `slotProps`) replaced many `components`/`componentsProps`
  props in v5. Check the pinned entry before using the old spelling.

## Chakra UI

- **v2:** flat exports and prop-based style: `import { Stack, Table } from
  "@chakra-ui/react"` and `<Stack direction="row" spacing={4}>`. Theme comes
  from `extendTheme`; `ChakraProvider` takes the result.
- **v3:** dotted namespaces (`Table.Root`, `Table.Row`, `Table.Cell`) and
  `createSystem`/`defineConfig` replace `extendTheme`. The pinned v2 adapter
  intentionally emits flat exports; do not mix the two styles in one file.
- Do not use `useColorModeValue` in v3; use the semantic token system instead.

## shadcn/ui and Radix

- shadcn components are local source files, not a package: import from the
  project's `@/components/ui/<name>` path, not `shadcn` or `@shadcn/ui`.
- Radix primitives are installed separately and are imported directly by the
  generated component; do not add a second primitive package.
- `asChild` replaces wrapper elements on `Button`, `Dialog.Trigger` and
  similar composition points. It does not accept `children` plus `asChild`
  with an extra element.
- The `cn` helper and Tailwind classes are project-owned. Keep the generated
  class names and variants.

## Mantine

- **v7+:** CSS modules and CSS variables are the styling surface;
  `MantineProvider` takes `theme`. Imports come from `@mantine/core`
  (`Button`, `Table`, `Stack`, `TextInput`).
- `sx` is deprecated/removed in the v7 line; use `style`, `className` or the
  component's own props.
- Dark mode uses `colorScheme` on the provider and `light-dark()` variables;
  do not reach for the old `useMantineColorScheme` internals.

## Token projection

`submit_handoff` returns `token_projection` entries for the target adapters:

- `mui` -> `theme.tokens.ts` with `createTheme(...)`;
- `shadcn` -> `design-tokens.css` with `:root` CSS variables;
- theme-object libraries -> `theme.tokens.ts` with `designTokens`;
- local/project adapters -> `design-tokens.json` when they advertise token
  mapping.

The gateway describes the projection; it does not write or install it. MUI
emits `createTheme`; Chakra emits `extendTheme`; Mantine emits `createTheme`
with color tuples preserved as arrays and `white`/`black` promoted to the
theme root. If the project already has a theme file, merge the projected
values into it rather than replacing the file, and keep the project's
existing breakpoints.

## Page composition

`scaffold_mode: "page"` returns `page` with:

- `code` for `Page.tsx` using semantic `main`/`header`/`nav`/`section` and a
  `state` prop for the plan's required states;
- responsive code translated for the mapped library: Tailwind classes for
  shadcn, `Box` + `sx` for MUI, Chakra responsive props, or external `page.css`
  for Mantine/local projects and collapse disclosures;
- `files` with the `page.css` asset when scoped CSS is needed;
- `providers` naming the wrappers the page expects (`ThemeProvider`,
  `ChakraProvider`, `MantineProvider`), so mixed-library pages are explicit;
- `region_order` (status `mapped`, `partial`, `unmapped` or `error`);
- `imports` that match the intent scaffold filenames;
- `missing_intents` for regions that could not be composed.

Region-specific responsive rules override page-wide defaults. `collapse` is
emitted as a checkbox/label disclosure: collapsed below its breakpoint and
expanded above it, so content stays reachable without hiding it permanently.
Keep the label text meaningful when you adapt the page. Scoped CSS is returned
as `page.files` (`page.css`), not inlined in a `<style>` block, so strict CSP
projects can serve it normally.

`page_import_prefix` on the handoff changes the generated component imports
from `./intent-id` to e.g. `@/components/intents/intent-id`. Write the intent
scaffolds at that location.

Mixed-library pages select the responsive mode per region from that region's
mapped components. Keep each provider (`MantineProvider`, `ChakraProvider`,
`ThemeProvider`) in the page tree when regions use different libraries.

Check the installed library's layout component before swapping the shell. If a
project layout component drops the `main` landmark or the section ids, keep the
semantic elements: anchors and `verify_page` depend on them. MUI projects get
`Box` with `sx` rather than direct flex props on `Stack`, which avoids the v9
removal of those props.
