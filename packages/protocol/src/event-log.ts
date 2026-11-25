import { createRequire } from "node:module";
import { GENESIS_HASH } from "./canonical";
import { iso, systemClock, type Clock } from "./clock";
import { applyEvent, hashEvent, replayEvents, stateForDraft, type EventDraft, type Projection, type StoredEvent } from "./events";

export interface VerifyReport {
  ok: boolean;
  error?: string;
  projection?: Projection | null;
}

export interface EventLog {
  append(handoffId: string, drafts: EventDraft[]): StoredEvent[];
  read(handoffId: string): StoredEvent[];
  project(handoffId: string): Projection | null;
  listHandoffIds(): string[];
  verify(handoffId: string): VerifyReport;
  close(): void;
}

/**
 * Shared append logic. Subclasses only provide storage. Every event is
 * validated against the projection before it is persisted, and the hash chain
 * starts at a fixed genesis hash.
 */
export abstract class BaseEventLog implements EventLog {
  constructor(protected readonly clock: Clock = systemClock) {}

  protected abstract load(handoffId: string): StoredEvent[];
  protected abstract loadIds(): string[];
  protected abstract persist(handoffId: string, events: StoredEvent[]): void;
  abstract close(): void;

  append(handoffId: string, drafts: EventDraft[]): StoredEvent[] {
    if (!handoffId) throw new Error("handoffId is required");
    if (drafts.length === 0) return [];
    const existing = this.load(handoffId);
    let projection = replayEvents(existing);
    const appended: StoredEvent[] = [];
    for (const draft of drafts) {
      const seq = (projection?.last_seq ?? -1) + 1;
      const at = draft.at ?? iso(this.clock.now());
      const payload = draft.payload ?? {};
      const state = stateForDraft(draft.type, payload);
      const body = {
        handoff_id: handoffId,
        seq,
        type: draft.type,
        state,
        at,
        actor: draft.actor,
        payload,
        prev_hash: projection?.last_hash ?? GENESIS_HASH,
      };
      const event: StoredEvent = { ...body, hash: hashEvent(body) };
      projection = applyEvent(projection, event);
      appended.push(event);
    }
    this.persist(handoffId, appended);
    return appended;
  }

  read(handoffId: string): StoredEvent[] {
    return this.load(handoffId);
  }

  project(handoffId: string): Projection | null {
    return replayEvents(this.load(handoffId));
  }

  listHandoffIds(): string[] {
    return this.loadIds();
  }

  verify(handoffId: string): VerifyReport {
    try {
      const projection = replayEvents(this.load(handoffId));
      return { ok: true, projection };
    } catch (error) {
      return { ok: false, error: error instanceof Error ? error.message : String(error) };
    }
  }
}

type SqliteModule = typeof import("node:sqlite");
type SqliteDatabase = InstanceType<SqliteModule["DatabaseSync"]>;
const nodeRequire = createRequire(import.meta.url);

function loadSqlite(): SqliteModule {
  // Loaded lazily: Vite's dev server cannot resolve node:sqlite statically.
  return nodeRequire("node:sqlite") as SqliteModule;
}

export class InMemoryEventLog extends BaseEventLog {
  private readonly events = new Map<string, StoredEvent[]>();

  protected load(handoffId: string): StoredEvent[] {
    return [...(this.events.get(handoffId) ?? [])];
  }

  protected loadIds(): string[] {
    return [...this.events.keys()];
  }

  protected persist(handoffId: string, events: StoredEvent[]): void {
    const existing = this.events.get(handoffId) ?? [];
    this.events.set(handoffId, [...existing, ...events]);
  }

  close(): void {
    this.events.clear();
  }
}

/**
 * SQLite-backed append-only log. A result and its ownership-return transition
 * are written inside one transaction, so a crash can never leave a result
 * without RETURNED or the reverse.
 */
export class SqliteEventLog extends BaseEventLog {
  private readonly db: SqliteDatabase;

  constructor(path = ":memory:", clock: Clock = systemClock) {
    super(clock);
    const { DatabaseSync } = loadSqlite();
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS events (
        handoff_id TEXT NOT NULL,
        seq INTEGER NOT NULL,
        type TEXT NOT NULL,
        state TEXT NOT NULL,
        at TEXT NOT NULL,
        actor TEXT NOT NULL,
        payload TEXT NOT NULL,
        prev_hash TEXT NOT NULL,
        hash TEXT NOT NULL,
        PRIMARY KEY (handoff_id, seq)
      );
      CREATE TABLE IF NOT EXISTS results (
        handoff_id TEXT PRIMARY KEY,
        result_hash TEXT NOT NULL,
        outcome TEXT NOT NULL,
        returned_at TEXT NOT NULL
      );
    `);
  }

  protected load(handoffId: string): StoredEvent[] {
    const rows = this.db
      .prepare("SELECT * FROM events WHERE handoff_id = ? ORDER BY seq ASC")
      .all(handoffId) as Array<Record<string, unknown>>;
    return rows.map((row) => ({
      handoff_id: String(row.handoff_id),
      seq: Number(row.seq),
      type: String(row.type) as StoredEvent["type"],
      state: String(row.state) as StoredEvent["state"],
      at: String(row.at),
      actor: String(row.actor),
      payload: JSON.parse(String(row.payload)) as Record<string, unknown>,
      prev_hash: String(row.prev_hash),
      hash: String(row.hash),
    }));
  }

  protected loadIds(): string[] {
    const rows = this.db.prepare("SELECT DISTINCT handoff_id FROM events ORDER BY handoff_id").all() as Array<{
      handoff_id: string;
    }>;
    return rows.map((row) => row.handoff_id);
  }

  protected persist(handoffId: string, events: StoredEvent[]): void {
    const insert = this.db.prepare(
      "INSERT INTO events (handoff_id, seq, type, state, at, actor, payload, prev_hash, hash) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    );
    this.db.exec("BEGIN IMMEDIATE");
    try {
      for (const event of events) {
        insert.run(
          event.handoff_id,
          event.seq,
          event.type,
          event.state,
          event.at,
          event.actor,
          JSON.stringify(event.payload),
          event.prev_hash,
          event.hash,
        );
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  close(): void {
    this.db.close();
  }
}
