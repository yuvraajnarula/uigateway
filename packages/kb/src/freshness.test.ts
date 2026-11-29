import { describe, expect, it } from "vitest";
import { checkFreshness, type FreshnessFetch } from "./freshness";

function stubFetch(pages: Record<string, { status?: number; body: string }>): FreshnessFetch {
  return async (url: string) => {
    const page = pages[url];
    if (!page) throw new Error(`unexpected fetch ${url}`);
    return { status: page.status ?? 200, body: page.body };
  };
}

const registry = "https://registry.npmjs.org/@mui%2Fmaterial";

describe("kb freshness", () => {
  it("proposes a version bump with citations and confidence", async () => {
    const report = await checkFreshness(
      {
        library: "mui",
        package_name: "@mui/material",
        current_version: "6.4.0",
        official_hosts: ["mui.com"],
        docs_urls: ["https://mui.com/material-ui/api/button/"],
      },
      {
        fetch: stubFetch({
          [registry]: { body: JSON.stringify({ name: "@mui/material", "dist-tags": { latest: "7.0.0" } }) },
          "https://mui.com/material-ui/api/button/": {
            body: "<html><title>Button API</title><body>Version 6.4.0 docs</body></html>",
          },
        }),
        now: () => 1_700_000_000_000,
      },
    );

    expect(report.ok).toBe(true);
    expect(report.fresh).toBe(false);
    expect(report.latest_version).toBe("7.0.0");
    expect(report.confidence_score).toBe(0.7);
    expect(report.confidence).toBe("medium");
    expect(report.citations.map((citation) => citation.url)).toContain(registry);
    expect(report.proposals).toHaveLength(1);
    expect(report.proposals[0]).toMatchObject({
      kind: "version_drift",
      confidence: "medium",
      applies_changes: false,
    });
    expect(report.proposals[0]!.citations).toHaveLength(2);
    expect(report.proposal_markdown).toContain("6.4.0 -> 7.0.0");
    expect(report.proposal_markdown).toContain("[Button API](https://mui.com/material-ui/api/button/)");
    expect(report.proposal_markdown).toContain("No files were written");
  });

  it("is fresh when the registry matches the pin", async () => {
    const report = await checkFreshness(
      { library: "mui", package_name: "@mui/material", current_version: "7.0.0" },
      {
        fetch: stubFetch({
          [registry]: { body: JSON.stringify({ name: "@mui/material", "dist-tags": { latest: "7.0.0" } }) },
        }),
      },
    );
    expect(report.ok).toBe(true);
    expect(report.fresh).toBe(true);
    expect(report.proposals).toEqual([]);
    expect(report.confidence_score).toBe(0.5);
    expect(report.confidence).toBe("medium");
  });

  it("fails closed when a source is unreachable", async () => {
    const report = await checkFreshness(
      {
        library: "mui",
        package_name: "@mui/material",
        current_version: "6.4.0",
        official_hosts: ["mui.com"],
        docs_urls: ["https://mui.com/docs"],
      },
      {
        fetch: stubFetch({
          [registry]: { body: JSON.stringify({ name: "@mui/material", "dist-tags": { latest: "6.4.0" } }) },
          "https://mui.com/docs": { status: 503, body: "" },
        }),
      },
    );
    expect(report.ok).toBe(false);
    expect(report.fresh).toBe(false);
    expect(report.proposals).toEqual([]);
    expect(report.confidence_score).toBe(0.3);
    expect(report.confidence).toBe("low");
    expect(report.warnings.join(" ")).toContain("503");
  });

  it("rejects and does not fetch a documentation URL outside the official hosts", async () => {
    let fetched = 0;
    const report = await checkFreshness(
      {
        library: "mui",
        package_name: "@mui/material",
        current_version: "6.4.0",
        official_hosts: ["mui.com"],
        docs_urls: ["https://mui-clone.example/material-ui/api/button/"],
      },
      {
        fetch: async (url) => {
          fetched += 1;
          if (url.includes("mui-clone.example")) throw new Error("should not fetch an unofficial host");
          return { status: 200, body: JSON.stringify({ name: "@mui/material", "dist-tags": { latest: "6.4.0" } }) };
        },
      },
    );
    expect(fetched).toBe(1);
    expect(report.ok).toBe(false);
    expect(report.warnings.join(" ")).toContain("not an official mui source");
    expect(report.citations.map((citation) => citation.url)).toEqual([registry]);
  });

  it("accepts an official docs subdomain", async () => {
    const report = await checkFreshness(
      {
        library: "mui",
        package_name: "@mui/material",
        current_version: "6.4.0",
        official_hosts: ["mui.com"],
        docs_urls: ["https://docs.mui.com/material-ui/api/button/"],
      },
      {
        fetch: stubFetch({
          [registry]: { body: JSON.stringify({ name: "@mui/material", "dist-tags": { latest: "6.4.0" } }) },
          "https://docs.mui.com/material-ui/api/button/": {
            body: "<title>Button docs</title> 6.4.0",
          },
        }),
      },
    );
    expect(report.ok).toBe(true);
    expect(report.confidence_score).toBe(0.7);
  });
});
