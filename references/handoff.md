# Handoff reference

A handoff is the complete, hash-pinned request the gateway evaluates. Build it
with `build_handoff`; do not hand-write the JSON unless you are fixing a
specific field. The tool generates the wireframe, pins the project profile and
returns a validation report.

## Required fields

| Field | Type | Notes |
| --- | --- | --- |
| `schema_version` | string | `1.0.0`. |
| `handoff_id` | string | Stable id. Reusing it with the same content is idempotent. |
| `correlation_id` | string | Trace id for your run. |
| `design_md` | string | Strict Design MD text. |
| `design_md_hash` | string | sha256 of the normalized Design MD. `build_handoff` computes it. |
| `kb_version` | string | From `describe_kb`. |
| `wireframe` | object | Tree with one region per intent and one element per declared element. |
| `intents` | array | 1-50 intents. |
| `acceptance_criteria` | array | At least one. The MCP `build_handoff` tool defaults to `all_intents_mapped`. |

Optional fields: `deadline` (ISO timestamp), `parent_handoff_id`,
`project_context`, `strict`, `metadata`, `scaffold_mode` (`"component"` or
`"page"`) and `page_plan`.

`page_plan` describes the whole page: `primary_task`, ordered `regions` (each
with `id`, `label`, `intent_ids`, `order` and `required`), `nav_targets`,
`responsive` rules and `required_states`. Every intent must belong to exactly
one region. `scaffold_mode: "page"` requires a plan; `build_handoff` derives
one when omitted. See `references/patterns.md`.

`state_components` maps a required state name (`loading`, `empty`, `error`,
`disabled`) to a KB component id. When a state has an entry, the composed page
renders that declared component (wrapped in a `role="status"` element with an
accessible name) instead of the generic fallback text; states without an entry
keep the fallback. An unknown id is a typed refusal, never a guess.

The direct `buildHandoff` TypeScript helper defaults to `all_intents_mapped` plus
`scaffolds_compile`; pass an explicit array if you want the MCP tool's lighter
default.

## Project context

`project_context` pins what the gateway detected:

```json
{
  "profile": { "mode": "existing", "framework": { "...": "..." }, "...": "..." },
  "policy": {
    "reuse_order": ["local", "installed", "new"],
    "new_dependencies": "ask",
    "on_conflict": "ask"
  }
}
```

`build_handoff` adds this when `project.dir` is set. Prefer passing
`project.dir` and letting the gateway detect; do not invent a profile. If you
need to inspect the profile first, call `detect_project` and read
`needs_input`. If `needs_input` is non-empty, ask the user before submitting.

## Intents

```json
{
  "id": "submit-order",
  "intent_type": "action",
  "description": "Primary submit button for the order form",
  "wireframe_node_id": "node-submit-order",
  "elements": ["submit-button"],
  "attributes": {
    "blocking": false,
    "content_size": "small",
    "interaction": "click",
    "required": true
  }
}
```

Intent types: `navigation`, `hero`, `form`, `data_display`, `feedback`,
`overlay`, `media`, `layout`, `action`, `content`, `other`.

Rules:

- `id` is unique within the handoff.
- `wireframe_node_id` is unique and points to a region node.
- `elements` are the labels that must appear in the scaffold. Keep them short
  and stable (`submit-button`, `orders-table`).
- `description` is untrusted data. It is sent to the matcher, not executed.
- Use `preferred_components` only with component ids returned by `describe_kb`.

`build_handoff` generates the conventional wireframe for you:

```text
page-root
  node-<intent-id>            region, role = intent_type
    node-<intent-id>-el-1     element, label = element
    node-<intent-id>-el-2
```

If you provide `wireframe` explicitly, every intent's `wireframe_node_id` must
exist in the tree. Use the generated wireframe unless you have a reason to
override it.

## Acceptance criteria

| Type | Passes when |
| --- | --- |
| `all_intents_mapped` | Every intent has a verified component mapping. |
| `scaffolds_compile` | Every scaffold passes the type-checker. |
| `max_new_dependencies` | The number of new packages is at most `value`. |
| `no_forbidden_patterns` | None of `patterns` appear in generated code. |

Use `all_intents_mapped` while iterating. Add `scaffolds_compile` only when you
need type-checking; it is slower.

## Hashing rules

`design_md_hash` is sha256 over the gateway's normalized Design MD text, not
the raw editor buffer. Do not compute it by hand. If you assemble a handoff
manually:

1. Call `hash_design_md`.
2. Put the exact same `design_md` string and returned hash in the handoff.
3. Call `validate_handoff` and check `design_md_hash_matches`.

A hash mismatch is a hard rejection. A correct hash with an invalid Design MD
is still a rejection; `validate_handoff` now reports both.

## Result hash

`result_hash` is sha256 over the result body with four fields removed:
`result_hash`, `started_at`, `completed_at` and `owner`. Timing and process
identity are not decisions, so the same handoff hashes the same across gateway
instances and clocks and the caller can re-hash a returned result to compare.
Anything that changes the decision — outcome, mappings, scaffolds, acceptance,
page verification — changes the hash.

## Idempotency and ownership

- Re-submitting the same `handoff_id` with the same content returns the stored
  result. It does not re-run matching.
- Reusing a `handoff_id` with different content is a `CONFLICT`.
- The gateway writes a `RETURNED` event when it is done with a handoff. Use
  `get_handoff` or the `ownership_returned` field on `submit_handoff`; do not
  assume ownership was returned just because you received a response.

## Minimal complete example

See `examples/handoff.json` for a full, validated handoff and
`examples/handoff-input.json` for the input used to build it.

```json
{
  "schema_version": "1.0.0",
  "handoff_id": "handoff_demo",
  "correlation_id": "corr_demo",
  "design_md": "# Design MD: Demo\n\n## Tokens\n- color.primary: #0f172a\n...",
  "design_md_hash": "<from build_handoff>",
  "kb_version": "kb-2026.11.3",
  "wireframe": {
    "root": {
      "id": "page-root",
      "kind": "page",
      "label": "Handoff wireframe",
      "children": [
        {
          "id": "node-save",
          "kind": "region",
          "label": "action region",
          "role": "action",
          "children": [
            { "id": "node-save-el-1", "kind": "element", "label": "save-button" }
          ]
        }
      ]
    },
    "notes": []
  },
  "intents": [
    {
      "id": "save",
      "intent_type": "action",
      "description": "Save the form",
      "wireframe_node_id": "node-save",
      "elements": ["save-button"],
      "attributes": { "interaction": "click", "required": true }
    }
  ],
  "acceptance_criteria": [{ "type": "all_intents_mapped" }],
  "strict": false,
  "scaffold_mode": "page",
  "page_plan": {
    "primary_task": "Find an order and open its detail.",
    "regions": [
      { "id": "region-orders", "label": "Orders", "intent_ids": ["orders"], "order": 0, "required": true }
    ],
    "nav_targets": [],
    "responsive": [],
    "required_states": ["loading", "empty", "error"]
  }
}
```
