/**
 * Web-grounded KB freshness checks.
 *
 * The check fetches the npm registry and any documentation pages the caller
 * names, records a citation for every claim, and returns *proposals* only. It
 * never edits a manifest, installs a package or opens a pull request: the
 * caller decides what to change and writes the PR.
 */

export interface FreshnessResponse {
  status: number;
  body: string;
}

export type FreshnessFetch = (url: string) => Promise<FreshnessResponse>;

export interface FreshnessTarget {
  library: string;
  /** npm package name, for example `@mui/material`. */
  package_name: string;
  /** Version the KB is pinned to. */
  current_version: string;
  /**
   * Hosts considered official for this library (for example `mui.com`). A
   * documentation URL on any other host, or any URL when this is empty, is
   * rejected rather than cited.
   */
  official_hosts?: string[];
  /** Documentation pages to cite, for example the component API index. */
  docs_urls?: string[];
}

export type FreshnessConfidence = "high" | "medium" | "low" | "none";

export interface FreshnessCitation {
  url: string;
  title: string;
  excerpt: string;
}

export interface FreshnessProposal {
  library: string;
  kind: "version_drift";
  summary: string;
  suggested_action: string;
  citations: string[];
  confidence: FreshnessConfidence;
  /** Proposals are advisory; this module applies nothing. */
  applies_changes: false;
}

export interface FreshnessReport {
  library: string;
  package_name: string;
  current_version: string;
  checked_at: number;
  /** Every source was reachable and parseable. */
  ok: boolean;
  /** No drift was detected, and the evidence was good enough to say so. */
  fresh: boolean;
  latest_version?: string;
  /** Human band derived from `confidence_score`. */
  confidence: FreshnessConfidence;
  /** 0..1 confidence in the finding: how many official sources back it. */
  confidence_score: number;
  citations: FreshnessCitation[];
  proposals: FreshnessProposal[];
  warnings: string[];
  /** Ready to paste into a KB PR description. No files are written. */
  proposal_markdown: string;
}

export interface FreshnessOptions {
  fetch: FreshnessFetch;
  now?: () => number;
  registryUrl?: string;
}

/**
 * Compare the KB pin with the registry's published latest version and cite the
 * documentation pages. Unreachable sources fail closed: the report is not
 * `fresh`, because absence of evidence is not evidence of freshness.
 */
export async function checkFreshness(
  target: FreshnessTarget,
  options: FreshnessOptions,
): Promise<FreshnessReport> {
  const now = options.now?.() ?? Date.now();
  const registryUrl = `${
    options.registryUrl ?? "https://registry.npmjs.org"
  }/${encodeURIComponent(target.package_name).replace(/^%40/, "@")}`;
  const citations: FreshnessCitation[] = [];
  const warnings: string[] = [];
  const proposals: FreshnessProposal[] = [];
  let ok = true;
  let latestVersion: string | undefined;

  try {
    const response = await options.fetch(registryUrl);
    if (response.status !== 200) {
      ok = false;
      warnings.push(`registry returned ${response.status} for ${registryUrl}`);
    } else {
      const parsed = JSON.parse(response.body) as {
        "dist-tags"?: { latest?: string };
        name?: string;
      };
      latestVersion = parsed["dist-tags"]?.latest;
      if (!latestVersion) {
        ok = false;
        warnings.push(`registry response for ${registryUrl} has no dist-tags.latest`);
      } else {
        citations.push({
          url: registryUrl,
          title: `${parsed.name ?? target.package_name} on the npm registry`,
          excerpt: `dist-tags.latest = ${latestVersion}`,
        });
      }
    }
  } catch (error) {
    ok = false;
    warnings.push(`could not read ${registryUrl}: ${(error as Error).message}`);
  }

  for (const url of target.docs_urls ?? []) {
    const host = hostOf(url);
    if (!host || !target.official_hosts?.length || !isOfficialHost(host, target.official_hosts)) {
      ok = false;
      warnings.push(
        `${url} is not an official ${target.library} source (expected ${(target.official_hosts ?? []).join(", ") || "a configured official host"}); it was not cited`,
      );
      continue;
    }
    try {
      const response = await options.fetch(url);
      if (response.status !== 200) {
        ok = false;
        warnings.push(`docs returned ${response.status} for ${url}`);
        continue;
      }
      const text = stripMarkup(response.body);
      citations.push({
        url,
        title: extractTitle(response.body) ?? url,
        excerpt: text.slice(0, 240),
      });
      if (!text.includes(target.current_version)) {
        warnings.push(
          `${url} does not mention the pinned version ${target.current_version}; docs may have moved on`,
        );
      }
    } catch (error) {
      ok = false;
      warnings.push(`could not read ${url}: ${(error as Error).message}`);
    }
  }

  const citedDocs = citations.filter((citation) => citation.url !== registryUrl).length;
  const confidenceScore = confidenceScoreFor(ok, citations.length, citedDocs);

  if (latestVersion && latestVersion !== target.current_version) {
    proposals.push({
      library: target.library,
      kind: "version_drift",
      summary: `${target.library} is pinned to ${target.current_version} but the registry publishes ${latestVersion}.`,
      suggested_action: `Review the ${target.current_version} -> ${latestVersion} changelog, run the adapter conformance suite against ${latestVersion}, then raise the KB pin in a PR.`,
      citations: citations.map((citation) => citation.url),
      confidence: confidenceFor(confidenceScore),
      applies_changes: false,
    });
  }

  return {
    library: target.library,
    package_name: target.package_name,
    current_version: target.current_version,
    checked_at: now,
    ok,
    fresh: ok && proposals.length === 0,
    ...(latestVersion ? { latest_version: latestVersion } : {}),
    confidence: confidenceFor(confidenceScore),
    confidence_score: confidenceScore,
    citations,
    proposals,
    warnings,
    proposal_markdown: renderProposalMarkdown(target, latestVersion, proposals, citations, warnings),
  };
}

function confidenceFor(score: number): FreshnessConfidence {
  if (score >= 0.8) return "high";
  if (score >= 0.5) return "medium";
  if (score > 0) return "low";
  return "none";
}

/**
 * A numeric confidence, not just a label: the registry is worth 0.5, each
 * official docs page adds 0.2, and an unreachable source costs 0.2. Capped at
 * 0.95 because a web check is never proof.
 */
function confidenceScoreFor(ok: boolean, citationCount: number, docsCount: number): number {
  if (citationCount === 0) return 0;
  const base = 0.5 + 0.2 * docsCount - (ok ? 0 : 0.2);
  return Math.round(Math.max(0, Math.min(0.95, base)) * 100) / 100;
}

function hostOf(url: string): string | undefined {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

function isOfficialHost(host: string, officialHosts: string[]): boolean {
  return officialHosts.some((official) => {
    const allowed = official.toLowerCase().replace(/^\*?\./, "");
    return host === allowed || host.endsWith(`.${allowed}`);
  });
}

function renderProposalMarkdown(
  target: FreshnessTarget,
  latestVersion: string | undefined,
  proposals: FreshnessProposal[],
  citations: FreshnessCitation[],
  warnings: string[],
): string {
  const lines = [
    `## KB freshness: ${target.library}`,
    "",
    `- Package: \`${target.package_name}\``,
    `- Pinned: \`${target.current_version}\``,
    `- Registry latest: \`${latestVersion ?? "unknown"}\``,
    "",
  ];
  if (proposals.length === 0) {
    lines.push("No drift proposal. Nothing to change.", "");
  } else {
    for (const proposal of proposals) {
      lines.push(`### ${proposal.kind}`, "", proposal.summary, "", `Action: ${proposal.suggested_action}`, "");
    }
  }
  lines.push("### Citations", "");
  for (const citation of citations) {
    lines.push(`- [${citation.title}](${citation.url}) — ${citation.excerpt.replace(/\s+/g, " ").trim()}`);
  }
  if (warnings.length > 0) {
    lines.push("", "### Warnings", "");
    for (const warning of warnings) lines.push(`- ${warning}`);
  }
  lines.push("", "_Proposals only. No files were written; open a PR from these notes._", "");
  return lines.join("\n");
}

function stripMarkup(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}

function extractTitle(html: string): string | undefined {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return match ? stripMarkup(match[1]!) : undefined;
}
