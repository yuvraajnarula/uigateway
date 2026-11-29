# Non-goals

Written in Phase 0 and kept current. Scope grows only by moving something off this list in a phase-boundary review, never by adding it silently.

## Completed in this phase

- **Non-React frameworks.** Vue, Svelte, Angular and Solid now have library adapters with their own compiler checks and scaffold rules.
- **Twelve library adapters.** shadcn, MUI, Chakra v2/v3, Mantine, Nuxt UI, unified Radix, Vue, Svelte, Angular, Solid, Bootstrap and Ant Design are supported.
- **Multi-process orchestration.** SQLite leases coordinate cross-process contention on handoffs across multiple gateway processes.
- **Hosted service.** Deployment and hosting infrastructure are in scope.
- **UI / chat surface.** Application layer on top of the gateway is in scope.
- **Model training / fine-tuning.** Selection training pipelines are in scope.

## Not in v2

- **Applying changes to a user's repository.** The gateway returns scaffolds,
  typed refusals and dependency changes. It never writes files, edits the
  caller's Design MD, installs packages or opens pull requests. The only writers
  are the CLI commands the user invokes: `--out` flags (which echo the path they
  wrote), `ui-gateway init` (which reports every file it copied or merged) and
  `ui-gateway label` (which appends the labels it recorded).

## Explicit quality limits, not goals

- The gateway does not promise the *best* component, only a verified acceptable one. Selection quality is measured (acceptable-set hit rate, silent-wrong rate), not assumed.
- Semantic errors inside an internally consistent wireframe are only catchable at the producer. The interpretation receipt exists so the caller can diff its meaning against the gateway's.
- Tier D sources (docs scraping) are never used for verification; the KB refuses to ingest them.
