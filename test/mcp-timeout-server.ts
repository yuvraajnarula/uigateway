/**
 * Test fixture: the real stdio MCP server with a 1 ms verify_page compile
 * budget, so the transport test can exercise the sandbox timeout over JSON-RPC.
 *
 * Usage: tsx test/mcp-timeout-server.ts <project-dir>
 */
import { startMcpServer } from "../packages/transports/src/mcp";
import { createRuntime } from "../packages/transports/src/runtime";

const projectDir = process.argv[2];
if (!projectDir) {
  process.stderr.write("usage: mcp-timeout-server.ts <project-dir>\n");
  process.exit(1);
}

const runtime = createRuntime({ projectDir, compile: false });
startMcpServer({
  gateway: runtime.gateway,
  projectDir,
  kb: runtime.kb,
  kbVersion: runtime.kb.version,
  compileTimeoutMs: 1,
});
