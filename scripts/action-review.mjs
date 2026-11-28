#!/usr/bin/env node
/**
 * Post inline PR review comments for ui-gateway check findings.
 * Uses the REST review-comment API, so it works with the default GITHUB_TOKEN
 * and does not need Octokit. Failures are reported but never fail the build;
 * the check step owns the exit status.
 */
import { readFileSync } from "node:fs";

const reportPath = process.argv[2];
const token = process.env.GITHUB_TOKEN;
const repository = process.env.GITHUB_REPOSITORY;
const eventPath = process.env.GITHUB_EVENT_PATH;

if (!reportPath || !token || !repository || !eventPath) {
  console.error("action-review: missing report path, token, repository or event payload");
  process.exit(0);
}

const report = JSON.parse(readFileSync(reportPath, "utf8"));
const event = JSON.parse(readFileSync(eventPath, "utf8"));
const pull = event.pull_request;
if (!pull) process.exit(0);

const findings = (report.findings ?? []).filter(
  (finding) => finding.line && finding.severity === "error",
);
if (findings.length === 0) process.exit(0);

const [owner, repo] = repository.split("/");
const body = (finding) =>
  `**ui-gateway:** ${finding.code}\n\n${finding.message}\n\n` +
  `Fix or, if this is intentional, change the Design MD so the constraint matches.`;

let posted = 0;
for (const finding of findings.slice(0, 50)) {
  const response = await fetch(
    `https://api.github.com/repos/${owner}/${repo}/pulls/${pull.number}/comments`,
    {
      method: "POST",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "content-type": "application/json",
        "user-agent": "ui-gateway-check",
      },
      body: JSON.stringify({
        body: body(finding),
        commit_id: pull.head.sha,
        path: finding.file,
        line: finding.line,
        side: "RIGHT",
      }),
    },
  );
  if (response.ok) posted += 1;
  else console.error(`action-review: ${response.status} ${await response.text()}`);
}
console.error(`action-review: posted ${posted} inline comment(s)`);
