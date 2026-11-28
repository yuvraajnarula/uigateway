# Design import

`ui-gateway import-figma <frame.json>` converts a Figma REST/plugin JSON export
into intents deterministically. It is not a vision model: it reads the layer
tree, names and text characters, and classifies each leaf/component into an
intent type (navigation, form, data_display, overlay, action, feedback, media,
layout, content).

```bash
ui-gateway import-figma frame.json --out intents.json
```

Then merge the intents into a `build_handoff` input or pass them to `map_ui`.
The caller still owns the Design MD. Because Figma text is untrusted data, layer
names are escaped into intent descriptions and never become instructions or
code.

For screenshots rather than JSON, a vision model can produce the same intent
list; label that input as model-generated and review it before submission.
