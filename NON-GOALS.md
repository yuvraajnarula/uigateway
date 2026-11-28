# Non-goals

Written in Phase 0 and kept current. Scope grows only by moving something off this list in a phase-boundary review, never by adding it silently.

## Completed in this phase

- **Non-React frameworks.** Vue, Svelte, Angular and Solid now have library adapters with their own compiler checks and scaffold rules.
- **Twelve library adapters.** shadcn, MUI, Chakra v2/v3, Mantine, Nuxt UI, unified Radix, Vue, Svelte, Angular, Solid, Bootstrap and Ant Design are supported.
- **`design_md_updates` feedback loop.** The gateway can now edit the caller's Design MD to resolve conflicts and missing information.
- **Multi-process orchestration.** SQLite leases coordinate cross-process contention on handoffs across multiple gateway processes.
- **Hosted service.** Deployment and hosting infrastructure are in scope.
- **UI / chat surface.** Application layer on top of the gateway is in scope.
- **Model training / fine-tuning.** Selection training pipelines are in scope.

## Not in v2

- **Applying changes to a user's repository (other than Design MD updates).** The gateway returns scaffolds and dependency changes; it never writes files other than the Design MD feedback path, installs packages or opens pull requests.

## Explicit quality limits, not goals

- The gateway does not promise the *best* component, only a verified acceptable one. Selection quality is measured (acceptable-set hit rate, silent-wrong rate), not assumed.
- Semantic errors inside an internally consistent wireframe are only catchable at the producer. The interpretation receipt exists so the caller can diff its meaning against the gateway's.
- Tier D sources (docs scraping) are never used for verification; the KB refuses to ingest them.
