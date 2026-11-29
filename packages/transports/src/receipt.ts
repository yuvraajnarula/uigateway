import type { GatewayResult } from "@uigw/protocol";

/**
 * Render a single self-contained HTML receipt for a gateway result: what was
 * mapped, what was refused, why, and the confidence signals behind each pick.
 * The receipt is a report, not generated UI; it is escaped by construction.
 */
export function renderReceipt(result: GatewayResult): string {
  const intents = result.intents
    .map((intent) => {
      const mapping = intent.mappings[0];
      return `
      <tr>
        <td><code>${escapeHtml(intent.intent_id)}</code></td>
        <td class="status ${escapeHtml(intent.status)}">${escapeHtml(intent.status)}</td>
        <td>${mapping ? `<code>${escapeHtml(mapping.component_id)}</code><br><small>${escapeHtml(mapping.library)} · ${escapeHtml(mapping.source)}</small>` : escapeHtml(intent.interpretation.summary)}</td>
        <td>${formatConfidence(intent.confidence)}</td>
        <td>${escapeHtml(intent.verification?.level ?? "—")}${intent.verification?.compiled === false ? " / compile failed" : ""}</td>
        <td>${intent.alternatives.length > 0 ? intent.alternatives.map((alternative) => `<code>${escapeHtml(alternative.component_id)}</code> (${alternative.score.toFixed(2)}): ${escapeHtml(alternative.reason)}`).join("<br>") : "—"}</td>
      </tr>`;
    })
    .join("");

  const refusals = [
    ...result.missing_information,
    ...result.intents.flatMap((intent) => [
      ...intent.interpretation.missing_information,
      ...(intent.error?.message ? [`${intent.intent_id}: ${intent.error.message}`] : []),
    ]),
  ];
  const checks = result.acceptance.checks
    .map(
      (check) =>
        `<li class="${check.passed ? "pass" : "fail"}">${check.passed ? "PASS" : "FAIL"} <strong>${escapeHtml(check.criterion)}</strong>${check.detail ? ` — ${escapeHtml(check.detail)}` : ""}</li>`,
    )
    .join("");

  // The single blocking cause is the most actionable part of a non-success
  // result: name it, then list the concrete fields the caller must change.
  const blocking = result.blocking
    ? `<section class="blocking">
  <h2>Blocking: ${escapeHtml(result.blocking.kind)} / <code>${escapeHtml(result.blocking.code)}</code></h2>
  <p>${escapeHtml(result.blocking.message)}</p>
  ${
    result.blocking.fix.length > 0
      ? `<h3>Do this next</h3><ul>${result.blocking.fix
          .map((step) => `<li>${escapeHtml(step)}</li>`)
          .join("")}</ul>`
      : ""
  }
</section>`
    : "";

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>UI Gateway receipt: ${escapeHtml(result.handoff_id)}</title>
<style>
  :root { color-scheme: light dark; --line: #d4d4d8; --muted: #71717a; --ok: #15803d; --bad: #b91c1c; }
  body { font: 15px/1.5 system-ui, sans-serif; margin: 2rem auto; max-width: 1100px; padding: 0 1rem; }
  h1 { font-size: 1.4rem; margin-bottom: .25rem; }
  .meta { color: var(--muted); margin-bottom: 1.5rem; }
  table { border-collapse: collapse; width: 100%; margin: 1rem 0 2rem; }
  th, td { border-bottom: 1px solid var(--line); padding: .55rem .5rem; text-align: left; vertical-align: top; }
  th { font-size: .8rem; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); }
  .status.mapped { color: var(--ok); font-weight: 600; }
  .status.error, .status.unmapped { color: var(--bad); font-weight: 600; }
  .pass { color: var(--ok); } .fail { color: var(--bad); }
  .blocking { border: 1px solid var(--bad); border-radius: 8px; padding: .5rem 1rem 1rem; margin: 1rem 0 1.5rem; }
  .blocking h2 { color: var(--bad); font-size: 1.1rem; margin: .5rem 0; }
  .blocking h3 { font-size: .85rem; text-transform: uppercase; letter-spacing: .04em; color: var(--muted); margin: .75rem 0 .25rem; }
  code { font-size: .9em; } ul { padding-left: 1.25rem; }
  .badge { display: inline-block; border: 1px solid var(--line); border-radius: 99px; padding: .1rem .55rem; font-size: .8rem; }
</style>
</head>
<body>
<h1>UI Gateway receipt</h1>
<div class="meta">
  <code>${escapeHtml(result.handoff_id)}</code> ·
  outcome <span class="badge">${escapeHtml(result.outcome)}</span> ·
  KB <code>${escapeHtml(result.kb_version)}</code> ·
  ${escapeHtml(result.started_at)} → ${escapeHtml(result.completed_at)}
</div>
${blocking}
<h2>Intents</h2>
<table>
  <thead><tr><th>Intent</th><th>Status</th><th>Mapping</th><th>Confidence</th><th>Verification</th><th>Closest rejected candidates</th></tr></thead>
  <tbody>${intents || `<tr><td colspan="6">no intents</td></tr>`}</tbody>
</table>
<h2>Acceptance</h2>
<ul>${checks || "<li>no acceptance criteria</li>"}</ul>
<h2>Refusals and missing information</h2>
${refusals.length > 0 ? `<ul>${refusals.map((reason) => `<li>${escapeHtml(reason)}</li>`).join("")}</ul>` : "<p>None.</p>"}
<h2>Errors</h2>
${result.errors.length > 0 ? `<ul>${result.errors.map((error) => `<li><code>${escapeHtml(error.code)}</code> ${escapeHtml(error.message)}</li>`).join("")}</ul>` : "<p>None.</p>"}
</body>
</html>
`;
}

function formatConfidence(value: number): string {
  const signals = Math.round(value * 100);
  return `<span title="derived from retrieval score, margin, verification and sample agreement">${signals}%</span>`;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}
