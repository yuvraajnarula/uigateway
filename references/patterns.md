# Full-page patterns

A page is more than a pile of components. Use a `page_plan` when the handoff
covers a whole screen, and `scaffold_mode: "page"` when you want the gateway to
compose the mapped components into a page shell.

## Page plan fields

```json
{
  "primary_task": "Let the operator find an order and open its detail.",
  "regions": [
    { "id": "region-toolbar", "label": "Search and filters", "intent_ids": ["search"], "order": 0 },
    { "id": "region-results", "label": "Orders", "intent_ids": ["orders-table"], "order": 1 },
    { "id": "region-detail", "label": "Order detail", "intent_ids": ["order-detail"], "order": 2 }
  ],
  "nav_targets": [
    { "label": "Orders", "target": "#region-results", "intent_id": "orders-table" }
  ],
  "responsive": [
    {
      "breakpoint": "md",
      "strategy": "cards",
      "detail": "Below md, render table rows as stacked cards and move detail under the row."
    }
  ],
  "required_states": ["loading", "empty", "error"]
}
```

Rules enforced by the gateway:

- every intent belongs to exactly one region;
- region ids and orders are unique;
- every `responsive.region_id` exists;
- `scaffold_mode: "page"` requires a page plan;
- nav anchors must resolve to an id on the page (`verify_page` checks this).

When `page_plan` is omitted, `build_handoff` derives one region per intent in
intent order, one nav target per navigation intent, a stack-below-`md`
responsive rule, and `loading`/`empty`/`error` required states. The plan is
returned as `composition_plan` by `build_handoff` and as `page_plan` by
`submit_handoff`.

## Responsive translation

Page mode translates each rule into the target library's styling surface:

| Target | Output |
| --- | --- |
| shadcn / Tailwind | utility classes such as `flex flex-col gap-4 md:flex-row` |
| MUI | `<Box component="section" sx={{ ... }}>` with `xs`/breakpoint values |
| Chakra v2 | `<Box as="section" ...>` with `base`/breakpoint object props |
| Mantine | `<Box component="section">` plus scoped CSS in `page.css` |
| local / unknown | semantic section plus scoped CSS in `page.css` |

A region-specific rule overrides the page-wide default for that region. Use a
page-wide rule for the default behavior, then add a region override only when
that region genuinely differs. `collapse` renders a checkbox/label disclosure:
collapsed below its breakpoint, expanded at and above it. Keep the label text
meaningful when you adapt the page.

Required states are rendered by the composed page: the generated `Page`
accepts `state="ready" | "loading" | "empty" | "error"` (plus any other
states in the plan), shows a status/alert message, and hides the regions for
the blocking states. When the plan has `required_states`, the return type and
the `resolvePageState` helper live in a separate `page-state.ts` file, and the
generated `Page.tsx` imports `import type { PageState } from "./page-state";`
instead of inlining the union. `page.css` is emitted as a separate file and is
imported by the page; there is no inline `<style>` block.

Mixed-library pages choose one responsive mode per region from that region's
mapped components. Keep every library provider used by a region in the page
tree; the shell does not flatten MUI and Chakra regions into one provider.

## Dashboard pattern

A dashboard that survives review has these parts, in this order:

1. **Page header** with the title, one primary action, and no more than one
   secondary action. The header is not a dumping ground for filters.
2. **Anchor navigation** for long pages. Every anchor maps to a region id and
   the current section is marked with `aria-current="page"` or `"location"`.
3. **Search and filters** above the data, with the search input labelled and a
   visible reset. Search is not a replacement for empty state copy.
4. **Primary data region** with a table on wide screens and cards below `md`.
   Keep column headers and a caption; do not hide the only copy of a value in
   a tooltip.
5. **Empty state** that names what is missing and gives the next action (clear
   filters, create the first item). It must not look like an error.
6. **Error state** with retry plus the operation that failed. Do not silently
   fall back to stale data.
7. **Row detail** in a side panel on wide screens and a full-width region or
   modal below `md`. Focus moves into the detail and returns to the row on
   close. Give the row control a name such as "Open order 1042".
8. **Mobile navigation** that is a real disclosure: a labelled button with
   `aria-expanded`, a drawer or menu, Escape to close, and focus return to the
   trigger.

## Example intents

| Intent | Type | Required elements |
| --- | --- | --- |
| `page-nav` | `navigation` | `nav`, section links with targets |
| `order-search` | `form` | `search-input`, `search-submit`, `reset-filters` |
| `order-filters` | `form` | `status-filter`, `date-filter` |
| `orders-table` | `data_display` | `orders-table`, `row-action` |
| `orders-empty` | `feedback` | `empty-state`, `clear-filters` |
| `orders-error` | `feedback` | `error-state`, `retry` |
| `order-detail` | `overlay` | `detail-panel`, `detail-title`, `close-detail` |
| `mobile-nav` | `navigation` | `menu-button`, `mobile-menu` |

Map empty and error as their own feedback intents. Do not hide them inside the
table intent: the verifier checks the elements the intent declares, and an
unmapped state is a visible failure rather than an invisible one.

## Check the page

After you write the files, call `verify_page` with the page source, the intent
scaffolds as `files`, and the same `page_plan`. It reports:

- dead (`href="#"`) and broken (`#missing-id`) anchors;
- page plan region ids that are not on the page;
- duplicate ids and unused imports;
- `img` without `alt`, links/buttons without an accessible name;
- a missing `<main>` landmark;
- duplicate display utilities and conflicting responsive utilities at the
  same breakpoint, including MUI `sx`, Chakra props and scoped CSS.

`verify_page` is read-only. Pass generated `page.files` (including `page.css`)
in `files` to check external CSS and resolve relative imports; when you supply
related JS/TS files it reports `UNRESOLVED_IMPORT`. It does not run TypeScript,
render or proofread copy. Use the site eval for rendered behavior. You can also
pass `compile: true` to have the verifier compile the page and related scaffolds
in a throwaway TypeScript project; if that fails it adds a `COMPILE_ERROR`
issue alongside any other conflict already detected.
