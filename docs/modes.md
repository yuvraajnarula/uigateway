# Which mode do I need?

| Situation | Mode | Command / tool |
| --- | --- | --- |
| Normal agent task in a supported project | MCP submit | `map_ui` |
| "Which component should I use?" | MCP lookup | `map_ui({ mode: "lookup" })` |
| Need to inspect/edit the handoff | Granular MCP | `detect_project` → `derive_design_md` → `build_handoff` → `validate_handoff` → `submit_handoff` |
| No MCP client | CLI | `init --print-skill`, then `detect`, `kb`, `derive-design-md`, `build-handoff`, `validate`, `submit` |
| Check existing code in CI | Verifier | `ui-gateway check` or the `action.yml` GitHub Action |
| Figma frame → intents | Deterministic import | `ui-gateway import-figma frame.json` |
| Multi-process coordination | SQLite leases | `--sqlite <file>` (Node 22.5+) |
| Screenshot regression | Optional diff | `npm run visual:diff -- <baseline> <current>` |

`lookup` deliberately writes no lease and no event-log entry: it is a read-only
ranking. `submit` is idempotent per `handoff_id` + content hash.

## Adapter maturity

GA (labeled eval data): `shadcn`, `mui`, `chakra` (v2), `mantine`.
Experimental (no labeled data yet): `vue`, `svelte`, `angular`, `solid`,
`bootstrap`, `antd`. `describe_kb` returns `libraries[].maturity`, so an agent can
say "experimental" instead of overclaiming.
