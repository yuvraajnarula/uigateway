# Examples

- `design-md.md` — a valid Design MD for a small operations dashboard.
- `handoff-input.json` — the builder input used to regenerate the handoff.
- `handoff.json` — a complete, hash-pinned handoff built from that Design MD
  against the `greenfield-react` fixture. It includes three intents and the
  generated wireframe.

The handoff is intentionally self-contained: it embeds the project profile and
the KB version, so it can be submitted without re-detecting the project.

Validate it from the repository root:

```bash
npm run cli -- validate examples/handoff.json
```

Validate the Design MD on its own:

```bash
npm run cli -- validate-design examples/design-md.md
```

If you edit the Design MD, update the `design_md` string in
`handoff-input.json` too, then rebuild instead of hand-editing the hash:

```bash
npm run cli -- build-handoff examples/handoff-input.json --out examples/handoff.json
```

An agent should normally use the MCP `build_handoff` tool, which performs the
same operation and returns a validation report.
