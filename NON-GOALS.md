# Non-goals

Written in Phase 0 and kept current. Scope grows only by moving something off this list in a phase-boundary review, never by adding it silently.

## Not in v1

- **Non-React frameworks.** Vue, Svelte, Angular and Solid need their own compilers (`vue-tsc`, `svelte-check`) and adapter verification. v1 returns `UNSUPPORTED` for them.
- **More than three library adapters.** shadcn, MUI and Chakra v2 are the v1 set. A fourth adapter waits until the shared conformance suite and eval justify the maintenance.
- **Chakra v3 compound namespaces.** The current KB models one named root plus named parts; Chakra v3's dotted families would require a contract change and are not claimed by the v2 adapter.
- **`design_md_updates` feedback loop.** The gateway never edits the caller's Design MD; it reports conflicts and missing information instead.
- **Multi-orchestrator concurrency.** One gateway process owns the event log. Cross-process takeover and contention are out of scope.
- **Applying changes to a user's repository.** The gateway returns scaffolds and dependency changes; it never writes files, installs packages or opens pull requests.
- **Rendering, screenshots or visual regression.** Phase 8 only, and only if Phase 6 error analysis says visual checks would catch real failures.
- **axe / accessibility scoring.** Accessibility metadata is attached to KB entries, but automated audits are not run.
- **Bundle-size scoring and N-sample production sampling.** Phase 8, gated on measured need.
- **A hosted service or database.** The transport surface is an in-process API, a CLI and MCP over stdio. Persistence is a local SQLite file.
- **A UI or chat surface.** This is a gateway, not an application.
- **Model training or fine-tuning.** The selection stage is prompt-level only.

## Explicit quality limits, not goals

- The gateway does not promise the *best* component, only a verified acceptable one. Selection quality is measured (acceptable-set hit rate, silent-wrong rate), not assumed.
- Semantic errors inside an internally consistent wireframe are only catchable at the producer. The interpretation receipt exists so the caller can diff its meaning against the gateway's.
- Tier D sources (docs scraping) are never used for verification; the KB refuses to ingest them.
