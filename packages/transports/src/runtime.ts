import { buildKnowledgeBase, createDefaultAdapters } from "@uigw/adapters";
import { createGateway, type Gateway } from "@uigw/gateway";
import type { KnowledgeBase } from "@uigw/kb";
import { InMemoryEventLog, SqliteEventLog, systemClock, type EventLog } from "@uigw/protocol";
import { detectProject } from "@uigw/profile";

export interface RuntimeOptions {
  projectDir?: string;
  sqlitePath?: string;
  kbVersion?: string;
  compile?: boolean;
}

export interface Runtime {
  gateway: Gateway;
  log: EventLog;
  kb: KnowledgeBase;
}

/** Shared wiring for the CLI, MCP server and HTTP server. */
export function createRuntime(options: RuntimeOptions = {}): Runtime {
  const log: EventLog = options.sqlitePath ? new SqliteEventLog(options.sqlitePath, systemClock) : new InMemoryEventLog(systemClock);
  const profile = options.projectDir ? detectProject(options.projectDir) : undefined;
  const kb = buildKnowledgeBase({
    adapters: createDefaultAdapters(),
    ...(profile ? { profile } : {}),
    ...(options.kbVersion ? { version: options.kbVersion } : {}),
  });
  const gateway = createGateway({
    eventLog: log,
    kb,
    ...(options.projectDir ? { projectDir: options.projectDir } : {}),
    ...(options.compile !== undefined ? { compile: options.compile ? "on" : "off" } : {}),
  });
  return { gateway, log, kb };
}
