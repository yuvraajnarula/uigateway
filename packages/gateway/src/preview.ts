import type { GatewayResult, SubmitResponse } from "@uigw/protocol";

export interface PreviewOptions {
  title?: string;
}

/**
 * Renders a submit response or result as a standalone HTML page. This is a
 * static view of the mapping (intent, component, confidence, scaffold source),
 * not a React app: it needs no build step, no dependencies and no JavaScript.
 * All gateway data is untrusted and is escaped before it reaches the markup.
 */
export function renderPreview(
  input: GatewayResult | SubmitResponse,
  options: PreviewOptions = {},
): string {
  const outcome = input.outcome;
  const result = "ok" in input ? input.result : input;
  const blocking = "ok" in input ? (input.ok ? undefined : input.blocking) : result?.blocking;
  const error = "ok" in input ? (input.ok ? null : input.error) : result?.errors[0];
  const title = options.title ?? "UI Gateway preview";

  const intents = result?.intents ?? [];
  const mapped = intents.filter((intent) => intent.status === "mapped").length;

  const cards = intents
    .map((intent) => {
      const mapping = intent.mappings[0];
      return [
        '<article class="card">',
        '<header class="card-head">',
        `<span class="chip ${escapeHtml(intent.status)}">${escapeHtml(intent.status)}</span>`,
        `<code>${escapeHtml(intent.intent_id)}</code>`,
        "</header>",
        `<h2>${escapeHtml(mapping?.component_id ?? "unmapped")}</h2>`,
        intent.interpretation?.summary
          ? `<p class="muted">${escapeHtml(intent.interpretation.summary)}</p>`
          : "",
        intent.confidence !== undefined
          ? `<p class="muted">confidence ${escapeHtml(String(intent.confidence))}</p>`
          : "",

        intent.scaffold
          ? `<details><summary>scaffold</summary><pre><code>${escapeHtml(intent.scaffold)}</code></pre></details>`
          : "",
        "</article>",
      ]
        .filter(Boolean)
        .join("\n");
    })
    .join("\n");

  const blockingBlock = blocking
    ? `<section class="blocking">
  <h2>Blocking: ${escapeHtml(blocking.kind)}</h2>
  <p><code>${escapeHtml(blocking.code)}</code> ${escapeHtml(blocking.message)}</p>
  ${blocking.fix.length > 0 ? `<ul>${blocking.fix.map((fix) => `<li>${escapeHtml(fix)}</li>`).join("")}</ul>` : ""}
</section>`
    : error
      ? `<section class="blocking"><h2>${escapeHtml(error.code)}</h2><p>${escapeHtml(error.message)}</p></section>`
      : "";

  const pageBlock = result?.page
    ? `<section class="page">
  <h2>Composed page</h2>
  <p>${escapeHtml(String(result.page.files.length))} file(s); checks ${
    result.page.verification?.passed === false ? "failed" : "passed"
  }</p>
  ${(result.page.verification?.issues ?? [])
    .map(
      (issue) =>
        `<p class="muted">${escapeHtml(issue.code)}: ${escapeHtml(issue.message)}</p>`,
    )
    .join("")}
</section>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>
  :root { color-scheme: light dark; --fg: #111827; --muted: #6b7280; --bg: #ffffff; --line: #e5e7eb; --card: #f9fafb; }
  @media (prefers-color-scheme: dark) {
    :root { --fg: #f9fafb; --muted: #9ca3af; --bg: #0b1220; --line: #1f2937; --card: #111827; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; padding: 2rem; background: var(--bg); color: var(--fg); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
  main { max-width: 1100px; margin: 0 auto; }
  h1 { font-size: 1.5rem; margin: 0 0 .25rem; }
  h2 { font-size: 1rem; margin: 0 0 .5rem; overflow-wrap: anywhere; }
  .muted { color: var(--muted); margin: .25rem 0; }
  .summary { display: flex; gap: 1rem; flex-wrap: wrap; color: var(--muted); margin: 0 0 2rem; }
  .grid { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); }
  .card, .blocking, .page { border: 1px solid var(--line); background: var(--card); border-radius: 10px; padding: 1rem; }
  .blocking { border-color: #f59e0b; margin-bottom: 1rem; }
  .card-head { display: flex; justify-content: space-between; align-items: center; gap: .5rem; margin-bottom: .5rem; }
  .chip { font-size: .75rem; padding: .1rem .5rem; border-radius: 999px; border: 1px solid var(--line); }
  .chip.mapped { border-color: #10b981; }
  .chip.error, .chip.unmapped { border-color: #ef4444; }
  code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: .8rem; }
  pre { overflow: auto; padding: .75rem; background: var(--bg); border: 1px solid var(--line); border-radius: 6px; }
  footer { color: var(--muted); font-size: .8rem; margin-top: 2rem; }
</style>
</head>
<body>
<main>
  <h1>${escapeHtml(title)}</h1>
  <p class="summary">
    <span>outcome <strong>${escapeHtml(outcome)}</strong></span>
    <span>${escapeHtml(String(mapped))} of ${escapeHtml(String(intents.length))} intents mapped</span>
    ${result ? `<span>result hash <code>${escapeHtml(result.result_hash.slice(0, 12))}…</code></span>` : ""}
  </p>
  ${blockingBlock}
  ${pageBlock}
  ${cards ? `<section class="grid">${cards}</section>` : "<p class=\"muted\">No intents in this result.</p>"}
  <footer>Static preview generated by UI Gateway. Component names and scaffold source only; nothing here is interactive.</footer>
</main>
</body>
</html>
`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
