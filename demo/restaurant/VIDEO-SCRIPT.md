# Demo video — shot list for the runnable walkthrough

**Status:** the walkthrough is runnable and every command in it executes; the
recording itself is still a manual step (start OBS/QuickTime, run the script).
Narration lives in `walkthrough.mjs` — this page is the shot list, timings and
production notes, so the two cannot drift.

```bash
node demo/restaurant/walkthrough.mjs              # paced: press Enter between beats
node demo/restaurant/walkthrough.mjs --no-wait    # transcript, no prompts (CI/docs)
node demo/restaurant/walkthrough.mjs --open       # also opens the finished page
node demo/restaurant/walkthrough.mjs --project templates/next-shadcn
```

It prints `FRAME demo/restaurant/screenshots/<name>.png` where the cut goes. The
frames are real captures of `demo/restaurant/site/index.html`, regenerated with
`node demo/restaurant/shoot.mjs`.

**Target length:** 3 min 40 s for 9 beats.

| Time | Beat (`walkthrough.mjs`) | Screen | Cut to |
| --- | --- | --- | --- |
| 0:00 | `cold-open` | Terminal, narration | `01-hero.png` |
| 0:15 | `brief` | `demo/restaurant/DESIGN.md` printed in full | — |
| 0:40 | `intents` | The intent table and page plan read from `intents.json` | — |
| 1:10 | `gateway` | Real `run-demo.ts` run against `templates/next-shadcn` | — |
| 1:30 | `acceptance` | `out/result.json`: outcome, kb_version, both checks | — |
| 1:55 | `scaffolds` | `out/page.tsx` (first 26 lines), `out/hero.tsx` | — |
| 2:20 | `page` | Narration over the finished page | `01-hero.png`, `03-menu.png`, `04-reserve.png` |
| 3:00 | `fail-closed` | Hero retyped as `hero`, run again, `PARTIAL` receipt | — |
| 3:20 | `outro` | Mobile, install line, repo URL | `05-mobile.png` |

## What each beat proves

- `brief` / `intents` — the input is a pinned token file and named intents, not a
  prompt or a screenshot.
- `gateway` / `acceptance` — the output is real: 7 intents mapped against the
  app's own `components/ui/*`, both acceptance criteria passed.
- `scaffolds` — the gateway returns a page shell with regions, nav targets and
  `loading`/`empty`/`error`, plus one scaffold per intent with its `library@line`.
- `page` — the agent writes the copy, layout and CSS on top of those mappings.
  The gateway never writes files.
- `fail-closed` — asking for a component the library does not have returns
  `PARTIAL` with `missing_information`, not an invented hero.

## Production notes

- Record at 1920×1080, 30 fps. Terminal font 16 px, light theme to match the
  cream palette, prompt hidden while not narrating.
- The walkthrough is the clock: once the recorder is running, every beat is one
  keypress. Use `--no-wait` for a transcript to paste into captions.
- Beat 8 mutates only `.tmp/restaurant-fail/intents.json`, never the committed
  intents, and writes its result to `.tmp/restaurant-fail/out`. The good result
  in `demo/restaurant/out/` is untouched.
- Hold the receipt in `fail-closed` for a full 3 seconds — it is the credibility
  beat.
- The `FRAME` lines are edit points, not something to show on screen. Do not
  claim a dollar figure; the demo argues process, not price.
- If a beat fails, fix the demo or the app — do not record past a refusal that
  the narration says passed.
