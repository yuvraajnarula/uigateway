import { describe, expect, it } from "vitest";
import { renderPreview } from "./preview";
import { makeGateway, sampleHandoff } from "../../../test/helpers";

describe("preview", () => {
  it("renders a completed result as standalone HTML", async () => {
    const response = await makeGateway().submit(sampleHandoff());
    const html = renderPreview(response);
    expect(html.startsWith("<!doctype html>")).toBe(true);
    expect(html).toContain("shadcn/button");
    expect(html).toContain("COMPLETED");
    expect(html).toContain("<pre><code>");
    // Static: no scripts, no framework runtime.
    expect(html).not.toContain("<script");
    expect(html).not.toContain("react-dom");
  });

  it("escapes hostile labels and descriptions", async () => {
    const response = await makeGateway().submit(
      sampleHandoff({
        intents: [
          {
            id: "hostile-card",
            intent_type: "content",
            description: "</script><script>alert('x')</script>",
            elements: ["hostile-card"],
            labels: { "hostile-card": "<img src=x onerror=alert(1)>" },
          },
        ],
      }),
    );
    const html = renderPreview(response);
    expect(html).not.toContain("<img");
    expect(html).not.toContain("<script");
    // The label reaches the scaffold as escaped JSX text; the preview escapes
    // the scaffold source once more so the code block shows literal entities.
    expect(html).toContain("&amp;lt;img");
  });

  it("renders the blocking cause for a refusal", () => {
    const html = renderPreview({
      ok: false,
      outcome: "REJECTED",
      result: null,
      error: {
        code: "INVALID_HANDOFF",
        message: "unexpected <xml>",
        retryable: false,
        details: {},
      },
      blocking: {
        kind: "error",
        code: "INVALID_HANDOFF",
        message: "unexpected <xml>",
        retryable: false,
        fix: ["Fix the payload."],
      },
    });
    expect(html).toContain("INVALID_HANDOFF");
    expect(html).toContain("Fix the payload.");
    expect(html).toContain("unexpected &lt;xml&gt;");
  });
});
