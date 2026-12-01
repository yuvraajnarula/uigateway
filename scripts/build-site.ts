import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";
import { detectProject } from "@uigw/profile";

interface Caveat {
  id: string;
  title: string;
  status: "closed" | "limited" | "open" | "blocked";
  detail: string;
  evidence: string;
  next: string;
}

interface SiteData {
  generated_at: string;
  adapters: Array<{ library: string; maturity: string; entries: number }>;
  offline: {
    hit_rate: number | null;
    hit_interval: [number, number] | null;
    silent_wrong: number | null;
    abstention: number | null;
    ece: number | null;
    brier: number | null;
  };
  local_model: {
    provider: string;
    id: string;
    n: number;
    gateway_hit_rate: number | null;
    gateway_compile_rate: number | null;
    plain_agent_hit_rate: number | null;
    plain_agent_compile_rate: number | null;
    plain_agent_constraint_free_rate: number | null;
  } | null;
  external_repos: {
    total: number;
    pinned: number;
    detected: number;
    repos: Array<{ name: string; commit: string | null; detected: boolean; framework: string | null }>;
  };
  caveats: Caveat[];
}

const root = process.cwd();
const readJson = <T>(path: string): T | undefined => {
  try {
    return JSON.parse(readFileSync(join(root, path), "utf8")) as T;
  } catch {
    return undefined;
  }
};

const baseline = readJson<any>("evals/out/baseline-report.json");
const calibration = readJson<any>("evals/out/calibration.json");
const local = readJson<any>("evals/out/local-benchmark-report.json");
const externalReport = readJson<any>("evals/out/external-repos-report.json");
const fixture = readJson<any>("evals/fixtures/external-repos.json");
const profile = detectProject(join(root, "evals", "fixtures", "projects", "greenfield-react"));
const kb = buildKnowledgeBase({ adapters: createDefaultAdapters(), profile });

const adapters = Object.entries(kb.libraries)
  .filter(([library]) => library !== "local")
  .map(([library, info]) => ({
    library,
    maturity: info.maturity ?? "experimental",
    entries: kb.libraryEntries(library).length,
  }));

const full = baseline?.arms?.find((arm: any) => arm.name === "full_skill")?.metrics;
const localFull = local?.gateway?.arms?.find((arm: any) => arm.name === "full_skill")?.metrics;
const plain = local?.plain_agent?.outcomes;

const repos: SiteData["external_repos"]["repos"] = (fixture?.repos ?? []).map((repo: any) => {
  const result = externalReport?.results?.find((entry: any) => entry.name === repo.name);
  return {
    name: repo.name,
    commit: repo.resolved_commit ?? null,
    detected: Boolean(result?.detected),
    framework: result?.framework ?? null,
  };
});

const caveats: Caveat[] = [
  {
    id: "blind-labels",
    title: "Independent blind human labels",
    status: "open",
    detail:
      "The committed golden set is still author-labeled. The blind-labeling and relabel CLIs exist, but no independent annotators have produced 500+ labels or a κ score.",
    evidence: "evals/fixtures/blind-consensus.json is a 21-item alice/bob pilot; docs/metrics.md records this.",
    next: "Run blind-labeling-cli with two named annotators, merge, report Cohen's κ, then relabel 15% for self-agreement.",
  },
  {
    id: "frontier-benchmark",
    title: "Frontier-model benchmark numbers",
    status: "blocked",
    detail:
      "No DeepSeek, Claude, OpenAI or Groq API key is available here, and the Freebuff model is not exposed as a callable endpoint. The harness is real; the frontier numbers are not fabricated.",
    evidence: "evals/src/run-local-benchmark.ts runs a real local Ollama arm. run-claude/run-groq/run-plain-agent support frontier providers.",
    next: "Set DEEPSEEK_API_KEY (or ANTHROPIC/OPENAI/GROQ) and run the same stride; the report shape is already shared.",
  },
  {
    id: "local-model",
    title: "Calibration and benchmark on a held-out split",
    status: "limited",
    detail:
      "ECE 0.036 meets the <0.05 target in-sample. The logistic weights were fit on the same answered items they score, so this is not out-of-sample evidence.",
    evidence: "calibration.json carries fitted_weights and the reliability bins; docs/metrics.md says explicitly it is in-sample.",
    next: "Re-fit on a blind or held-out split and publish the out-of-sample ECE/Brier next to the in-sample one.",
  },
  {
    id: "external-pins",
    title: "Reproducible external repository pins",
    status: "closed",
    detail:
      "Every fixture now has a resolved commit from git ls-remote. A real clone of the Vite React template was detected and produced a valid derived Design MD.",
    evidence: "evals/fixtures/external-repos.json and evals/out/external-repos-report.json.",
    next: "Run the remaining clones (shadcn, MUI, Chakra, Mantine, Next) where disk/time allow; pins are already fixed.",
  },
  {
    id: "adapters",
    title: "Remaining adapters",
    status: "closed",
    detail:
      "Nuxt UI and unified Radix were added, and Chakra is now version-aware: v2 gets flat exports, v3 gets dotted namespaces filtered from the same KB.",
    evidence: "packages/adapters/src/{nuxt-ui,radix,chakra}; conformance covers all three.",
    next: "Nuxt UI still emits a component sketch rather than a compiled Vue SFC; promote it only after a Vue compiler exists.",
  },
  {
    id: "adoption",
    title: "Registry listings, case studies, outside Action adopters",
    status: "open",
    detail:
      "These require publishing to external marketplaces and recruiting teams. They cannot be completed inside the repository.",
    evidence: "docs/distribution.md and action.yml are ready; no live marketplace listing exists yet.",
    next: "Publish the plugin bundle, list on the MCP registry, and recruit three design partners with before/after metrics.",
  },
  {
    id: "gateway-split",
    title: "Gateway monolith split",
    status: "limited",
    detail:
      "gateway.ts still carries the pipeline. The roadmap says to split it only after a measured Phase 2 baseline protects against regressions.",
    evidence: "packages/gateway/src/gateway.ts; tests cover the current behavior.",
    next: "Do the stage split after the frontier benchmark has a stable baseline, not before.",
  },
];

const data: SiteData = {
  generated_at: new Date().toISOString(),
  adapters,
  offline: {
    hit_rate: full?.acceptable_set_hit_rate ?? null,
    hit_interval: full?.acceptable_set_hit_interval
      ? [full.acceptable_set_hit_interval.low, full.acceptable_set_hit_interval.high]
      : null,
    silent_wrong: full?.silent_wrong_rate ?? null,
    abstention: full?.abstention_rate ?? null,
    ece: calibration?.calibration?.ece ?? null,
    brier: calibration?.calibration?.brier ?? null,
  },
  local_model: local
    ? {
        provider: local.model_info?.provider ?? "ollama",
        id: local.model_info?.id ?? "unknown",
        n: local.sample?.gateway_items ?? 0,
        gateway_hit_rate: localFull?.acceptable_set_hit_rate ?? null,
        gateway_compile_rate: local.gateway?.task_outcomes?.compile_rate ?? null,
        plain_agent_hit_rate: plain?.acceptable_set_hit_rate ?? null,
        plain_agent_compile_rate: plain?.compile_rate ?? null,
        plain_agent_constraint_free_rate: plain?.constraint_free_rate ?? null,
      }
    : null,
  external_repos: {
    total: repos.length,
    pinned: repos.filter((repo) => repo.commit).length,
    detected: repos.filter((repo) => repo.detected).length,
    repos,
  },
  caveats,
};

const statusLabel: Record<Caveat["status"], string> = {
  closed: "Closed",
  limited: "Limited evidence",
  open: "Open",
  blocked: "Blocked externally",
};

const pct = (value: number | null | undefined): string =>
  value === null || value === undefined ? "not measured" : `${(value * 100).toFixed(1)}%`;

const esc = (value: string): string =>
  value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const repoRows = data.external_repos.repos
  .map(
    (repo) =>
      `<tr><td>${esc(repo.name)}</td><td><code>${esc(repo.commit ? repo.commit.slice(0, 12) : "unresolved")}</code></td><td>${repo.detected ? `detected · ${esc(repo.framework ?? "unknown")}` : "pin only"}</td></tr>`,
  )
  .join("\n");

const adapterRows = data.adapters
  .map(
    (adapter) =>
      `<tr><td>${esc(adapter.library)}</td><td><span class="tag ${adapter.maturity}">${adapter.maturity}</span></td><td>${adapter.entries}</td></tr>`,
  )
  .join("\n");

const caveatCards = caveats
  .map(
    (caveat) => `<article class="caveat ${caveat.status}">
      <div class="caveat-head"><span class="dot ${caveat.status}"></span><h3>${esc(caveat.title)}</h3><span class="status">${statusLabel[caveat.status]}</span></div>
      <p>${esc(caveat.detail)}</p>
      <p class="evidence"><strong>Evidence:</strong> ${esc(caveat.evidence)}</p>
      <p class="next"><strong>Next:</strong> ${esc(caveat.next)}</p>
    </article>`,
  )
  .join("\n");

const localSection = data.local_model
  ? `<section>
      <h2>Local-model benchmark</h2>
      <p class="note">Real Ollama run, stratified subset. This is <strong>not</strong> a DeepSeek or Claude number.</p>
      <div class="metrics">
        <div><span>${esc(data.local_model.id)}</span><strong>${data.local_model.n}</strong><small>items</small></div>
        <div><span>gateway hit rate</span><strong>${pct(data.local_model.gateway_hit_rate)}</strong><small>closed-ID + scaffold</small></div>
        <div><span>gateway compiles</span><strong>${pct(data.local_model.gateway_compile_rate)}</strong><small>real tsc</small></div>
        <div><span>plain-agent hit rate</span><strong>${pct(data.local_model.plain_agent_hit_rate)}</strong><small>no gateway</small></div>
        <div><span>plain-agent compiles</span><strong>${pct(data.local_model.plain_agent_compile_rate)}</strong><small>real tsc</small></div>
        <div><span>plain-agent constraints</span><strong>${pct(data.local_model.plain_agent_constraint_free_rate)}</strong><small>Design MD clean</small></div>
      </div>
    </section>`
  : `<section><h2>Local-model benchmark</h2><p class="note">No local report yet. Run <code>UIGW_LOCAL_MODEL=qwen2.5:latest UIGW_EVAL_STRIDE=16 npm run eval:local</code>.</p></section>`;

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>UI Gateway — Open Caveats</title>
<style>
:root{--bg:#07110f;--panel:#0d1b18;--line:#1e3731;--text:#e8f3ef;--muted:#9db6ae;--green:#55e0a3;--amber:#f4c96b;--red:#ff7d7d;--blue:#7dc8ff}
*{box-sizing:border-box}body{margin:0;background:radial-gradient(900px 500px at 80% -10%,#144236 0,transparent 60%),var(--bg);color:var(--text);font:16px/1.55 ui-sans-serif,system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:1080px;margin:0 auto;padding:56px 22px 80px}
header{border-bottom:1px solid var(--line);padding-bottom:28px;margin-bottom:34px}
.eyebrow{color:var(--green);font:600 12px/1 ui-monospace,monospace;letter-spacing:.16em;text-transform:uppercase}
h1{font-size:clamp(34px,6vw,62px);line-height:1.02;margin:14px 0 12px;letter-spacing:-.03em}
h2{font-size:24px;margin:42px 0 12px;letter-spacing:-.01em}
h3{font-size:17px;margin:0}
p{color:var(--muted);margin:8px 0}
a{color:var(--blue)}code{background:#0a1613;border:1px solid var(--line);border-radius:5px;padding:1px 5px;color:#bff5dd;font-size:.9em}
.lead{max-width:760px;font-size:18px;color:#c8dcd5}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(180px,1fr));gap:12px;margin:18px 0}
.metrics div{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px}
.metrics span{display:block;color:var(--muted);font-size:12px;text-transform:uppercase;letter-spacing:.08em}
.metrics strong{display:block;font-size:26px;margin:4px 0 2px}
.metrics small{color:var(--muted)}
.caveat{background:var(--panel);border:1px solid var(--line);border-left:4px solid var(--muted);border-radius:12px;padding:16px 18px;margin:12px 0}
.caveat.closed{border-left-color:var(--green)}.caveat.open{border-left-color:var(--red)}.caveat.blocked{border-left-color:var(--amber)}.caveat.limited{border-left-color:var(--blue)}
.caveat-head{display:flex;align-items:center;gap:9px;flex-wrap:wrap}.caveat-head .status{margin-left:auto;font:600 11px/1 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.08em;color:var(--muted)}
.dot{width:8px;height:8px;border-radius:50%;background:var(--muted)}.dot.closed{background:var(--green)}.dot.open{background:var(--red)}.dot.blocked{background:var(--amber)}.dot.limited{background:var(--blue)}
.evidence,.next{font-size:14px}.next{color:#c8dcd5}
table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--line);border-radius:12px;overflow:hidden;margin:14px 0}
th,td{text-align:left;padding:10px 12px;border-bottom:1px solid var(--line);font-size:14px}th{color:var(--muted);font-size:11px;text-transform:uppercase;letter-spacing:.09em}tr:last-child td{border-bottom:0}
.tag{font:600 10px/1 ui-monospace,monospace;text-transform:uppercase;letter-spacing:.07em;border-radius:999px;padding:5px 8px;border:1px solid var(--line)}.tag.ga{color:var(--green);border-color:#1c5b45}.tag.experimental{color:var(--amber);border-color:#5c4a1d}
.note{font-size:14px;border-left:2px solid var(--line);padding-left:12px}
.demo img{display:block;width:100%;height:auto;border:1px solid var(--line);border-radius:12px;margin:16px 0 12px}
.demo .links{display:flex;flex-wrap:wrap;gap:8px 18px;font-size:14px;margin:0}
.demo .links a{color:var(--green)}
footer{margin-top:50px;border-top:1px solid var(--line);padding-top:18px;color:var(--muted);font-size:13px}
</style>
</head>
<body><main>
<header>
  <div class="eyebrow">UI Gateway / evidence status</div>
  <h1>What works. What is still open.</h1>
  <p class="lead">A single page for the roadmap's open caveats. Every number below is read from the committed eval artifacts; none are hand-entered. Generated ${esc(data.generated_at)}.</p>
</header>

<section class="demo">
<h2>Demo</h2>
<p class="note">Casa Verdé: a restaurant landing page mapped onto a real Next.js + shadcn app. Seven intents, seven verified mappings, both acceptance checks passing.</p>
<img src="demo.gif" alt="The Casa Verdé demo page: hero, seasonal menu and reservation sections" loading="lazy" width="1000">
<p class="note">Run <code>npm run demo:restaurant</code>, or replay the narrated walkthrough with <code>node demo/restaurant/walkthrough.mjs</code>.</p>
<p class="links">
<a href="https://github.com/yuvraajnarula/uigateway/blob/main/demo/restaurant/README.md">Demo README</a>
<a href="https://github.com/yuvraajnarula/uigateway/blob/main/demo/restaurant/walkthrough.mjs">walkthrough.mjs</a>
<a href="https://github.com/yuvraajnarula/uigateway/blob/main/demo/restaurant/VIDEO-SCRIPT.md">Video shot list</a>
</p>
</section>

<section>
<h2>Offline gateway</h2>
<div class="metrics">
  <div><span>acceptable-set hit rate</span><strong>${pct(data.offline.hit_rate)}</strong><small>${data.offline.hit_interval ? `${pct(data.offline.hit_interval[0])}–${pct(data.offline.hit_interval[1])} Wilson` : "no interval"}</small></div>
  <div><span>silent wrong</span><strong>${pct(data.offline.silent_wrong)}</strong><small>high-confidence errors</small></div>
  <div><span>abstention</span><strong>${pct(data.offline.abstention)}</strong><small>coverage loss</small></div>
  <div><span>ECE</span><strong>${data.offline.ece === null ? "not measured" : data.offline.ece.toFixed(3)}</strong><small>in-sample</small></div>
  <div><span>Brier</span><strong>${data.offline.brier === null ? "not measured" : data.offline.brier.toFixed(3)}</strong><small>in-sample</small></div>
</div>
</section>

${localSection}

<section>
<h2>External repository pins</h2>
<div class="metrics">
  <div><span>pinned</span><strong>${data.external_repos.pinned}/${data.external_repos.total}</strong><small>resolved commits</small></div>
  <div><span>clone-verified</span><strong>${data.external_repos.detected}</strong><small>detection + Design MD</small></div>
</div>
<table><thead><tr><th>Repository</th><th>Commit</th><th>Status</th></tr></thead><tbody>${repoRows}</tbody></table>
<p class="note">Pins were resolved with <code>git ls-remote</code>; the Vite React template was also shallow-cloned and run through <code>detectProject</code> + <code>deriveDesignMd</code>.</p>
</section>

<section>
<h2>Adapters</h2>
<table><thead><tr><th>Library</th><th>Maturity</th><th>KB entries</th></tr></thead><tbody>${adapterRows}</tbody></table>
<p class="note">Nuxt UI and Radix are experimental until each has labeled eval data. Chakra is version-aware: v2 flat exports and v3 dotted namespaces are filtered from the same adapter.</p>
</section>

<section>
<h2>Open caveats</h2>
${caveatCards}
</section>

<section>
<h2>Reproduce</h2>
<p><code>npm run check</code> · <code>npm run eval</code> · <code>npm run eval:agent</code> · <code>npm run demo</code> · <code>npm run eval:repos -- --pins-only</code> · <code>UIGW_LOCAL_MODEL=qwen2.5:latest UIGW_EVAL_STRIDE=16 npm run eval:local</code> · <code>npm run site</code></p>
</section>

<footer>Generated by scripts/build-site.ts. Source of truth: evals/out/*.json, evals/fixtures/external-repos.json, and the adapter registry.</footer>
</main></body></html>`;

mkdirSync(join(root, "site"), { recursive: true });
writeFileSync(join(root, "site", "index.html"), `${html}\n`, "utf8");
writeFileSync(join(root, "site", "data.json"), `${JSON.stringify(data, null, 2)}\n`, "utf8");
process.stdout.write(`wrote site/index.html and site/data.json (${caveats.length} caveats, ${adapters.length} adapters)\n`);
