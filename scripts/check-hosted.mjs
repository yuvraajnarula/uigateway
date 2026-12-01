#!/usr/bin/env node
/**
 * Verify a hosted UI Gateway before registering it as a remote MCP server.
 *
 *   npm run check:hosted -- --url https://gateway.example.com --token "$UI_GATEWAY_TOKEN"
 *
 * or with UI_GATEWAY_URL / UI_GATEWAY_TOKEN in the environment. Needs network
 * access, so it is not part of `npm test`.
 *
 * Checks, in order:
 *  1. GET /health answers and does not need a token.
 *  2. POST /mcp initialize identifies ui-gateway and the version it reports.
 *  3. tools/list returns the 14 tools the local server serves.
 *  4. detect_project answers for the mounted app. A typed refusal is reported
 *     as such: it means the mount is not a project UI Gateway can detect.
 *  5. When a token is supplied, /mcp refuses requests without it.
 *
 * The token is never printed.
 */
const args = process.argv.slice(2);

function arg(name, fallback) {
  const index = args.indexOf(`--${name}`);
  if (index >= 0 && args[index + 1] && !args[index + 1].startsWith("--")) return args[index + 1];
  const inline = args.find((value) => value.startsWith(`--${name}=`));
  if (inline) return inline.slice(name.length + 3);
  return fallback;
}

const base = (arg("url", process.env.UI_GATEWAY_URL) ?? "").replace(/\/+$/, "");
const token = arg("token", process.env.UI_GATEWAY_TOKEN);
if (!base) {
  console.error("usage: npm run check:hosted -- --url https://<host> [--token <secret>]");
  console.error("       (or set UI_GATEWAY_URL / UI_GATEWAY_TOKEN)");
  process.exit(2);
}

const failures = [];
const check = (ok, label, detail) => {
  console.log(`${ok ? "✅" : "✗"} ${label}${detail ? `: ${detail}` : ""}`);
  if (!ok) failures.push(label);
};

async function rpc(payload, { auth = true } = {}) {
  const headers = { "Content-Type": "application/json", Accept: "application/json, text/event-stream" };
  if (auth && token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${base}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  const text = await response.text();
  let body;
  try {
    body = text ? JSON.parse(text) : undefined;
  } catch {
    body = undefined;
  }
  return { status: response.status, body, text };
}

const health = await fetch(`${base}/health`).catch((error) => ({ ok: false, statusText: error.message }));
check(health.ok === true && health.status === 200, "health", `HTTP ${health.status}`);

const init = await rpc({
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "check-hosted", version: "0" } },
});
const serverInfo = init.body?.result?.serverInfo;
let authenticated = true;
if (init.status === 401) {
  // Authentication is fatal for the rest: a token that cannot initialize
  // would turn every later check into a misleading failure.
  check(false, "initialize", "401 — the token is missing or wrong");
  authenticated = false;
} else {
  check(serverInfo?.name === "ui-gateway", "initialize", `${serverInfo?.name ?? "?"} ${serverInfo?.version ?? "?"}`);
}

if (authenticated) {
  const list = await rpc({ jsonrpc: "2.0", id: 2, method: "tools/list" });
  const tools = list.body?.result?.tools ?? [];
  const names = tools.map((tool) => tool.name);
  check(names.length === 14, "tools/list", `${names.length} tools`);
  for (const required of ["detect_project", "build_handoff", "validate_handoff", "submit_handoff"]) {
    check(names.includes(required), `tool ${required}`);
  }

  const detect = await rpc({
    jsonrpc: "2.0",
    id: 3,
    method: "tools/call",
    params: { name: "detect_project", arguments: {} },
  });
  let payload;
  try {
    payload = JSON.parse(detect.body?.result?.content?.[0]?.text ?? "null");
  } catch {
    payload = null;
  }
  if (payload?.ok === true) {
    const framework = payload.profile?.framework?.value ?? "unknown";
    const mode = payload.profile?.mode ?? "unknown";
    check(true, "detect_project", `${framework}, ${mode}`);
  } else {
    const reason = payload?.error?.code ?? payload?.code ?? "no result";
    check(false, "detect_project", `not ok (${reason}) — check the mounted project`);
  }
}

if (token) {
  const anonymous = await rpc({ jsonrpc: "2.0", id: 4, method: "ping" }, { auth: false });
  check(anonymous.status === 401, "anonymous request refused", `HTTP ${anonymous.status}`);
} else {
  console.log("ℹ️  no token supplied: skipping the anonymous-access check (hosted endpoints should set one)");
}

if (failures.length > 0) {
  console.error(`\n${failures.length} check(s) failed for ${base}`);
  // Set the code instead of calling process.exit: on Windows, exiting while
  // fetch keeps sockets open trips a libuv assertion (and masks the status).
  process.exitCode = 1;
} else {
  console.log(`\n${base} serves UI Gateway over MCP. Register ${base}/mcp as a remote MCP server.`);
}
