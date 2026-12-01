# Next.js + shadcn/ui starter

A real shadcn app, not a bare Next.js folder: the config, tokens and components
UI Gateway detects are all present, so `detect_project` reports
`libraries=shadcn` and `ui-gateway check` has something to check.

1. `npm install`
2. `npx ui-gateway init --project .`
3. Restart your agent, then call `map_ui` with your intents.

Files:

- `components.json` — shadcn config; without it the project detects as a plain
  Next.js app with no UI library, and validation returns `profile_needs_input`.
- `tailwind.config.ts`, `postcss.config.mjs`, `app/globals.css` — Tailwind with
  the shadcn CSS variables the tokens map onto.
- `tsconfig.json` — the `@/*` alias the components and scaffolds import through.
- `lib/utils.ts` — the `cn` helper every component uses.
- `components/ui/` — `alert`, `button`, `card`, `input`, `label`,
  `navigation-menu`, `separator`, `table` (the surface the restaurant demo in
  `demo/restaurant` maps onto).
- `app/layout.tsx`, `app/page.tsx` — root layout and the page the agent edits.
- `DESIGN.md` — a valid Design MD; replace the tokens with your brand.
- `.mcp.json` — Claude Code / generic MCP client entry.
- `.github/workflows/ui-check.yml` — runs `ui-gateway check` on every PR.

The gateway never writes files; the agent writes the returned scaffolds.
