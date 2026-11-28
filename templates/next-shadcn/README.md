# Next.js + shadcn/ui starter

1. `npm install`
2. `npx ui-gateway init --project .`
3. Restart your agent, then call `map_ui` with your intents.

Files:

- `.mcp.json` — Claude Code / generic MCP client entry.
- `DESIGN.md` — a valid Design MD; replace the tokens with your brand.
- `.github/workflows/ui-check.yml` — runs `ui-gateway check` on every PR.
- `app/page.tsx` — the page the agent edits.

The gateway never writes files; the agent writes the returned scaffolds.
