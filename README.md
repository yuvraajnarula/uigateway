# UI Gateway

A library-agnostic, project-aware gateway that turns a design handoff into **verified** UI component mappings. It fails closed: when it cannot answer safely it returns a typed refusal that names what is missing.

- **Three adapters, one conformance suite.** shadcn/ui (registry metadata, tier B), MUI (published TypeScript types, tier A) and Chakra UI v2 (published TypeScript types, tier A). Every adapter implements the same interface and passes the same suite.
- **Project-aware.** Detects framework, styling systems, installed UI libraries, local components and project skill files. Mode is `greenfield` or `existing`, detected and overridable.
- **Code writes the scaffold.** The selection stage may only pick from vetted candidate IDs. Imports, props, variants and composition come from the knowledge base.
- **Per-intent isolation.** One bad intent returns a typed per-intent error; the rest still map. `strict` is opt-in.
- **Protocol with ownership.** Leases, a hash-chained append-only event log, idempotency, and `RETURNED` as the only exit.

This repo implements Phases 0–7 of [`UI Gateway Final Project Roadmap.md`](./UI%20Gateway%20Final%20Project%20Roadmap.md). Phase 8 is deliberately not built; see [NON-GOALS.md](./NON-GOALS.md).

## Quick start

```bash
npm install
npm run typecheck
npm test
npm run demo     # end-to-end: greenfield shadcn + existing MUI
npm run eval     # pre-registered eval harness (offline stand-in arms)
npm run calibration  # reliability curve -> docs/calibration.svg
npm run eval:claude  # real Claude three-arm run (requires ANTHROPIC_API_KEY)
```

Node 22.5+ is required (the event log uses `node:sqlite`; Node prints an experimental warning).

### CLI

```bash
npm run cli -- detect evals/fixtures/projects/existing-mui
npm run cli -- kb --library shadcn
npm run cli -- validate handoff.json
npm run cli -- submit handoff.json --project evals/fixtures/projects/existing-mui
npm run cli -- submit handoff.json --sqlite .tmp/events.sqlite
npm run cli -- label evals/fixtures/labels.jsonl
```

`submit` prints the full `SubmitResponse` JSON. Exit code 1 means the gateway refused the handoff.

### HTTP Transport

The gateway can also run as an HTTP server exposing the same tools:

```bash
# Start HTTP server on port 3456
npm run cli -- http --port 3456 --project .
```

Endpoints:
- `GET /health` - Health check
- `GET /tools` - List available tools
- `POST /tools/call` - Call a tool (JSON-RPC compatible)
- `POST /handoff` - Submit handoff directly
- `POST /validate` - Validate handoff
- `GET /project?path=.` - Detect project profile
- `GET /kb?library=shadcn` - Describe knowledge base

### MCP

The gateway exposes four tools over stdio (`submit_handoff`, `validate_handoff`, `detect_project`, `describe_kb`):

```json
{
  "mcpServers": {
    "ui-gateway": {
      "command": "npx",
      "args": ["tsx", "packages/transports/src/cli.ts", "mcp", "--project", "."]
    }
  }
}
```

## How a handoff flows

```
CREATED → VALIDATED → ACCEPTED → IN_PROGRESS → terminal → RETURNED
```

Terminal states are `COMPLETED`, `PARTIAL`, `NEEDS_INPUT`, `AMBIGUOUS`, `FAILED`, `EXPIRED`, `REJECTED`, `CANCELLED`. Illegal transitions throw.

Before any matching, the gateway checks:

1. schema (Zod) and `schema_version` support;
2. integrity (`design_md_hash`, pinned `profile_hash`, handoff content hash for idempotency);
3. shared semantic validators (duplicate ids, impossible nesting, cross-field contradictions);
4. the Design MD compiler and its satisfiability check against the project profile;
5. adapter capability for the detected framework;
6. KB freshness against the pinned `kb_version`.

Then each intent is filtered, ranked, selected, scaffolded, verified and scored independently. Verification runs the schema check, KB existence, import roots, prop/variant AST checks, lint rules compiled from the Design MD, two-way coverage and adapter-specific import rules. Failed candidates are retried up to twice, then the intent fails with typed detail.

The result and its `RETURNED` event are written in one transaction. A crash mid-task leaves an expiring lease; `recoverExpired()` returns ownership with `EXPIRED`.

Error codes (retryable in brackets): `INVALID_HANDOFF`, `INTEGRITY_MISMATCH` [retry], `UNSATISFIABLE_CONSTRAINTS`, `NO_MATCH`, `KB_STALE` [retry], `LEASE_EXPIRED` [retry], `UNSUPPORTED`, `INTERNAL`.

## Packages

| Package | Responsibility |
| --- | --- |
| `@uigw/protocol` | Zod schemas, state machine, leases, hash-chained event log (memory + SQLite), semantic validators, hashing |
| `@uigw/design-md` | strict Design MD parser, normalizer, constraint compiler, satisfiability |
| `@uigw/profile` | project detector with provenance/confidence, local component derivation, skill capture, conflicts |
| `@uigw/kb` | three-layer knowledge base, provenance tiers, ingest quarantine, staleness, drift |
| `@uigw/adapters` | adapter interface, shadcn, MUI, Chakra, local-components adapter, conformance suite |
| `@uigw/matcher` | filter, rank, closed-ID selection, code-written scaffolds |
| `@uigw/verifier` | TSX AST checks, design lint, coverage, optional tsc sandbox |
| `@uigw/gateway` | wiring, leases, retries, acceptance, result assembly |
| `@uigw/orchestrator` | handoff builder and caller-side re-verification |
| `@uigw/transports` | CLI, MCP server, labeling CLI |
| `evals` | golden set, mutation harness, metrics, baseline comparison |

Dependencies point one way. `protocol` and `design-md` know nothing about the LLM.

## Writing a handoff

Normally the orchestrator does it:

```ts
import { buildHandoff, Orchestrator } from "@uigw/orchestrator";
import { createGateway } from "@uigw/gateway";

const gateway = createGateway({ projectDir: "." });
const orchestrator = new Orchestrator({ gateway });

const handoff = buildHandoff({
  design_md: myDesignMd,                     // see docs/design-md.md
  project: { dir: ".", policy: { new_dependencies: "ask" } },
  intents: [
    { id: "submit", intent_type: "action", description: "Submit the order", elements: ["submit-button"], attributes: { interaction: "click" } },
    { id: "orders", intent_type: "data_display", description: "Recent orders table", elements: ["orders-table"] },
  ],
});

const outcome = await orchestrator.run(handoff);
console.log(outcome.status, outcome.result?.intents.map((i) => i.mappings[0]?.component_id));
```

## Design decisions you will notice

- **No guessing.** A Design MD with an unknown section, key or unenforceable pattern is rejected rather than silently ignored.
- **Policy precedence.** Policy fields the Design MD sets explicitly win; otherwise the project context policy applies.
- **`new_dependencies`.** `forbid` removes catalog candidates, `ask` returns `NEEDS_INPUT` with a `dependency_changes` entry that has `requires_approval: true`, `allow` proceeds and records the change.
- **Skills are advisory.** Rules from `SKILL.md`/`AGENTS.md` may break ties between vetted candidates and are reported as conflicts; they never override a hard constraint.
- **Free text is data.** Intent descriptions, wireframe notes and project skill rules never reach an instruction position and never reach generated code.
- **Confidence is computed.** Retrieval score, top-two margin, first-pass verification and sample agreement; model self-reports are ignored.

## Known limitations

- The default selector is deterministic (`rules`). A real Claude client is available (`createAnthropicModelCall` / `createLlmSelectionModel`) and `npm run eval:claude` runs all three arms against the Messages API, pinned to `claude-sonnet-5-5` unless `UIGW_CLAUDE_MODEL` overrides it. **Offline evals now support real model evaluation via Ollama (`--local-llm`) or simulated behaviors (`--simulatedBehavior confident|conservative|random|intent-aware|adversarial`)**. See `docs/metrics.md`.
- The `tsc` sandbox stubs library types. It catches syntax and local type errors; prop correctness comes from the KB AST check.
- Local component derivation handles exported function and arrow components with object destructuring or type aliases. Class components and re-exported library components are not derived.
- v1 supports React-family frameworks only. Vue/Svelte/Angular return `UNSUPPORTED`.
- The Chakra adapter targets Chakra UI v2's flat named exports. Chakra v3 moved most families to dotted namespaces (`Table.Root`, `Dialog.Root`), which the current KB/scaffold contract does not model; v3 support is parked.
- The golden set meets the Phase 6 count gate (100 dev + 40 test) across greenfield, existing-shadcn and existing-MUI fixtures. Its labels are author-labeled against the KB, not blind human labels, and there has been no 15% relabel for self-agreement; calibration is therefore still open. **Blind label subset (21 items, 15%) and blind labeling pipeline implemented; self-agreement measurement available via `--blindOnly --nSamples`.**
- The event log is single-process. Multi-orchestrator concurrency is post-v1.
- The MCP server is exercised with a stdio handshake (`initialize`, `tools/list`); no live Claude client was available in this environment to run the Phase 7 exit demo end to end.
- An idempotent resubmission with different content is now reported as `CONFLICT` (previously `INTEGRITY_MISMATCH`).
