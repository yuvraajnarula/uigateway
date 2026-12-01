# Casa Verdé — restaurant demo

A restaurant site built the way the skill tells an agent to build one: pin a
Design MD, describe the page as intents, let the gateway return verified
component mappings, then write the page yourself (the gateway never writes).

| File | What it is |
| --- | --- |
| `DESIGN.md` | Pinned brand Design MD: deep green, cream, brass, Fraunces + Inter, no gradients, `max_new_dependencies: 1`. |
| `intents.json` | Seven intents and an explicit `page_plan` for the landing page. |
| `run-demo.ts` | detect → build → submit → write `out/`. |
| `out/result.json` | The gateway's `COMPLETED` result (7 mapped, acceptance passed). |
| `out/page.tsx` | Generated page shell: regions in plan order, nav targets, loading/empty/error states. |
| `out/*.tsx` | Generated scaffolds for the seven mapped intents. |
| `out/design-tokens.css` | Token projection for the shadcn adapter. |
| `site/index.html` | The page the agent wrote on top of those mappings. |
| `screenshots/` | Frames captured from the finished page (desktop, menu, reservation, mobile). |
| `shoot.mjs` | Playwright script that regenerates the screenshots from the installed Chrome. |
| `walkthrough.mjs` | Runnable, narrated walkthrough (9 beats) that runs every command and prints the frame cuts. |
| `VIDEO-SCRIPT.md` | Shot list, timings and production notes for recording the walkthrough. |

## Run it

```bash
npm run demo:restaurant                                    # offline fixture
npm run demo:restaurant -- --project templates/next-shadcn # real Next.js + shadcn app
node demo/restaurant/walkthrough.mjs --no-wait             # narrated walkthrough, no prompts
node demo/restaurant/shoot.mjs                             # refresh the screenshots
```

`run-demo.ts` also takes `--intents <file>` and `--out <dir>`, which the
walkthrough's fail-closed beat uses to run a broken variant without touching
`out/` or the committed intents.

The default target is `evals/fixtures/projects/greenfield-react` so the demo is
offline and deterministic. `--project` points the same intents at any app;
`templates/next-shadcn` is the real-app run: an existing Next.js 15 + shadcn
project with `components.json`, Tailwind tokens, `lib/utils.ts` and
`components/ui/*`.

Both runs **COMPLETED** with both acceptance checks passing. The real app reports
`libraries=shadcn` and maps at 0.95–0.96 confidence; on the incomplete template
(before `components.json` and `components/ui` were added) detection returned
`libraries=none` and validation returned `profile_needs_input`, which is the
`NEEDS_INPUT` refusal the skill tells an agent to stop on. `run-demo.ts` now runs
the same `validateHandoff` gate as the tools, so it prints that refusal and exits
`3` instead of submitting.

## What the gateway returned

```
project:     templates/next-shadcn (existing, next, tailwind, shadcn)
outcome:     COMPLETED
acceptance:  all_intents_mapped + scaffolds_compile passed
regions:     top-nav, hero, menu, story, reserve, footer
kb_version:  kb-2026.11.3

site-nav              mapped  shadcn/navigation-menu  0.95
hero                  mapped  shadcn/card             0.95
menu-list             mapped  shadcn/table            0.95
story-block           mapped  shadcn/card             0.95
reserve-form          mapped  shadcn/button           0.96
reserve-confirmation  mapped  shadcn/alert            0.96
footer                mapped  shadcn/separator        0.95
```

The scaffold imports resolve against the template's own component files
(`@/components/ui/card`, `button`, `table`, `alert`, `separator`,
`navigation-menu`), so the generated code lands on the app's real components.

Two mapping notes worth keeping in the write-up:

- shadcn has no hero component, so the hero intent is `content` and maps to
  `card`; the page composes the actual hero from that card's surface.
- `reserve-form` maps to `button`, because the form's action element is the
  submit button. The field markup comes from the scaffold and the design tokens,
  not from a guessed component.

## The "$100k site" framing

The demo is a workflow proof, not a revenue claim. What a studio actually bills
for in a build like this is the part that is visible here:

- a brand system with pinned tokens instead of ad-hoc hex values;
- a page plan with named regions, nav targets and required states;
- WCAG-minded markup (skip link, landmarks, labelled fields, alt text, no
  gradient-only meaning);
- component reuse decided by data (local → installed → new) instead of taste;
- scaffolds that type-check before anyone writes a line of page code.

The gateway supplies the verified surface. The agent still writes the copy, the
layout and the CSS in `site/index.html` — which is exactly the boundary the
skill describes.
