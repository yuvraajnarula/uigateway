# Phase 0 spike: source discovery

Recorded 24 November 2026. Purpose: assign every candidate library a source-quality tier and a license before adapter design, and pre-decide a fallback.

## Source-quality ladder

| Tier | Source | Verifier trust |
| --- | --- | --- |
| A | Published TypeScript types / `.d.ts` | authoritative |
| B | Library registry or manifest | authoritative for what it covers |
| C | Source parsing (TypeScript compiler API, `cva`) | authoritative if it compiles |
| D | Docs scraping | advisory only, never used by the verifier |

## Decisions

| Library | Tier | Evidence | License | Adapter in v1 |
| --- | --- | --- | --- | --- |
| shadcn/ui | **B** | Published registry metadata plus copied-in TSX source; prop shapes read from the published TypeScript components. Component code lives in the project, so imports are project-local. | MIT | yes |
| MUI (`@mui/material`) | **A** | Published `.d.ts` declarations with prop unions and enums; registry only used for the package name. | MIT | yes |
| Chakra UI | **A** | Published `.d.ts` for the v2 flat named-component surface. v3 dotted namespaces are not modelled by the current contract. | MIT | yes (v2) |
| Mantine | A (types) | Published `.d.ts`. | MIT | no |
| Ant Design | A (types) | Published `.d.ts`; large surface, different styling model. | MIT | no |
| Radix primitives | C | Source parsing is required for composition APIs; not a design system on its own. | MIT | no |
| DaisyUI | D | Docs/class names only; no typed surface for verification. | MIT | no (rejected) |

## Consequences

- shadcn entries carry `verification_level: partial` and tier B. The verifier trusts import roots and prop shapes from the KB; it does not trust shadcn docs.
- MUI and Chakra v2 entries carry `verification_level: derived` and tier A.
- The local-components adapter derives entries with the TypeScript compiler API from the project's own wrapper types (tier C, `derived`). This is the answer to "wrapped components hide real props": the wrapper's own signature is used, not the wrapped library's.
- The KB stores metadata and imports, never copied library source, so licenses are recorded per library and redistribution is avoided.
- Tier D ingestion is refused by `ingestManifest`; a docs-scraped manifest produces zero trusted entries and a quarantine report.

## Pre-decided fallback

If MUI's typed surface had not covered composition props, the second adapter would have been Chakra (also tier A). MUI passed, so it remained the second adapter. Chakra was later added as the third adapter against its v2 flat exports; its v3 compound namespaces would require dotted-part support in the KB and scaffold contract, so they are explicitly out of scope. Mantine was added as the fourth adapter against its published types. All four adapters now pass the same conformance suite.
