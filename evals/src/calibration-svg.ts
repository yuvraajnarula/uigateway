import type { CalibrationReport } from "./metrics";

export interface CalibrationSvgOptions {
  title?: string;
  subtitle?: string;
}

/**
 * Dependency-free reliability diagram: predicted confidence on x, observed
 * accuracy on y, the diagonal is perfect calibration, and points are bins.
 */
export function renderCalibrationSvg(report: CalibrationReport, options: CalibrationSvgOptions = {}): string {
  const width = 760;
  const height = 500;
  const plot = { left: 84, right: 724, top: 78, bottom: 402 };
  const plotWidth = plot.right - plot.left;
  const plotHeight = plot.bottom - plot.top;
  const x = (value: number): number => plot.left + value * plotWidth;
  const y = (value: number): number => plot.bottom - value * plotHeight;
  const title = options.title ?? "Confidence calibration";
  const subtitle =
    options.subtitle ??
    `n=${report.answered} answered · abstained=${report.abstained} · coverage=${report.coverage.toFixed(3)} · ECE=${report.ece.toFixed(3)} · Brier=${report.brier.toFixed(3)}`;

  const ticks = [0, 0.2, 0.4, 0.6, 0.8, 1];
  const grid = ticks
    .map(
      (tick) =>
        `<line x1="${x(tick).toFixed(1)}" y1="${plot.top}" x2="${x(tick).toFixed(1)}" y2="${plot.bottom}" class="grid"/>` +
        `<line x1="${plot.left}" y1="${y(tick).toFixed(1)}" x2="${plot.right}" y2="${y(tick).toFixed(1)}" class="grid"/>` +
        `<text x="${x(tick).toFixed(1)}" y="${plot.bottom + 22}" text-anchor="middle" class="tick">${tick.toFixed(1)}</text>` +
        `<text x="${plot.left - 14}" y="${(y(tick) + 4).toFixed(1)}" text-anchor="end" class="tick">${tick.toFixed(1)}</text>`,
    )
    .join("\n");

  const filled = report.bins
    .filter(
      (bin): bin is typeof bin & { mean_confidence: number; accuracy: number } =>
        bin.count > 0 && bin.mean_confidence !== null && bin.accuracy !== null,
    )
    .sort((a, b) => a.mean_confidence - b.mean_confidence);
  const points = filled.map((bin) => `${x(bin.mean_confidence).toFixed(1)},${y(bin.accuracy).toFixed(1)}`).join(" ");
  const pointNodes = filled
    .map((bin) => {
      const radius = 4 + Math.min(4, Math.sqrt(bin.count));
      return (
        `<circle cx="${x(bin.mean_confidence).toFixed(1)}" cy="${y(bin.accuracy).toFixed(1)}" r="${radius.toFixed(1)}" class="point">` +
        `<title>${(bin.mean_confidence * 100).toFixed(0)}% confidence · ${(bin.accuracy * 100).toFixed(1)}% accuracy · n=${bin.count}</title>` +
        `</circle>` +
        `<text x="${(x(bin.mean_confidence) + radius + 5).toFixed(1)}" y="${(y(bin.accuracy) + 4).toFixed(1)}" class="count">n=${bin.count}</text>`
      );
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" role="img" aria-labelledby="cal-title cal-desc">
  <title id="cal-title">${escapeXml(title)}</title>
  <desc id="cal-desc">${escapeXml(subtitle)}</desc>
  <style>
    .bg { fill: #ffffff; }
    .frame { fill: none; stroke: #94a3b8; stroke-width: 1; }
    .grid { stroke: #e2e8f0; stroke-width: 1; }
    .tick { fill: #475569; font: 12px ui-sans-serif, system-ui, sans-serif; }
    .axis { fill: #334155; font: 13px ui-sans-serif, system-ui, sans-serif; }
    .title { fill: #0f172a; font: 600 18px ui-sans-serif, system-ui, sans-serif; }
    .subtitle { fill: #475569; font: 12px ui-sans-serif, system-ui, sans-serif; }
    .perfect { stroke: #94a3b8; stroke-width: 1.5; stroke-dasharray: 6 5; }
    .observed { fill: none; stroke: #2563eb; stroke-width: 2; }
    .point { fill: #2563eb; fill-opacity: 0.9; stroke: #ffffff; stroke-width: 1.5; }
    .count { fill: #1d4ed8; font: 11px ui-sans-serif, system-ui, sans-serif; }
    .legend { fill: #334155; font: 12px ui-sans-serif, system-ui, sans-serif; }
    .note { fill: #64748b; font: 11px ui-sans-serif, system-ui, sans-serif; }
  </style>
  <rect class="bg" x="0" y="0" width="${width}" height="${height}"/>
  <text x="${plot.left}" y="32" class="title">${escapeXml(title)}</text>
  <text x="${plot.left}" y="54" class="subtitle">${escapeXml(subtitle)}</text>

  ${grid}
  <rect class="frame" x="${plot.left}" y="${plot.top}" width="${plotWidth}" height="${plotHeight}"/>
  <line class="perfect" x1="${plot.left}" y1="${plot.bottom}" x2="${plot.right}" y2="${plot.top}"/>
  ${points ? `<polyline class="observed" points="${points}"/>` : ""}
  ${pointNodes}

  <text x="${plot.left + plotWidth / 2}" y="${plot.bottom + 52}" text-anchor="middle" class="axis">Predicted confidence</text>
  <text x="26" y="${plot.top + plotHeight / 2}" text-anchor="middle" transform="rotate(-90 26 ${plot.top + plotHeight / 2})" class="axis">Observed accuracy</text>

  <line x1="${plot.right - 210}" y1="${plot.top + 14}" x2="${plot.right - 186}" y2="${plot.top + 14}" class="perfect"/>
  <text x="${plot.right - 178}" y="${plot.top + 18}" class="legend">perfect calibration</text>
  <circle cx="${plot.right - 198}" cy="${plot.top + 38}" r="4" class="point"/>
  <text x="${plot.right - 178}" y="${plot.top + 42}" class="legend">observed bins</text>

  <text x="${plot.left}" y="${height - 20}" class="note">${escapeXml(
    "Full-skill arm only. Abstentions carry no top prediction and are excluded from the bins.",
  )}</text>
</svg>
`;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
