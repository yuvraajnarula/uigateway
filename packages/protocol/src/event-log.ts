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
  // Lease management for cross-process concurrency
  tryAcquireLease(handoffId: string, lease: { lease_id: string; owner: string; acquired_at: string; expires_at: string; ttl_ms: number }): boolean;
  getLease(handoffId: string): { lease_id: string; owner: string; acquired_at: string; expires_at: string; ttl_ms: number; version: number } | null;
  releaseLease(handoffId: string, owner: string): boolean;
  extendLease(handoffId: string, owner: string, newExpiresAt: string, newTtlMs: number): boolean;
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

  // Default implementations for in-memory and testing
  tryAcquireLease(_handoffId: string, _lease: { lease_id: string; owner: string; acquired_at: string; expires_at: string; ttl_ms: number }): boolean {
    return true; // In-memory: always succeed
  }

  getLease(_handoffId: string): { lease_id: string; owner: string; acquired_at: string; expires_at: string; ttl_ms: number; version: number } | null {
    return null;
  }

  releaseLease(_handoffId: string, _owner: string): boolean {
    return true;
  }

  extendLease(_handoffId: string, _owner: string, _newExpiresAt: string, _newTtlMs: number): boolean {
    return true;
  }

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
// `import.meta` is blank inside a CommonJS bundle (Smithery's capability scan
// emits one), where the ambient `require` exists instead. Used only by
// `--sqlite`, so either anchor is fine.
const nodeRequire: NodeRequire =
  typeof require === "function" ? require : createRequire(import.meta.url);

function loadSqlite(): SqliteModule {
  // Loaded lazily: Vite's dev server cannot resolve node:sqlite statically, and
  // the default in-memory log must work on Node 20 where node:sqlite is absent.
  try {
    return nodeRequire("node:sqlite") as SqliteModule;
  } catch {
    throw new Error(
      "--sqlite requires Node 22.5+ because it uses node:sqlite. Omit --sqlite to use the in-memory event log, or upgrade Node.",
    );
  }
}

export class InMemoryEventLog extends BaseEventLog {
  private readonly events = new Map<string, StoredEvent[]>();
  private readonly leases = new Map<string, { lease_id: string; owner: string; acquired_at: string; expires_at: string; ttl_ms: number; version: number }>();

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

  override tryAcquireLease(handoffId: string, lease: { lease_id: string; owner: string; acquired_at: string; expires_at: string; ttl_ms: number }): boolean {
    const nowIso = iso(this.clock.now());
    const existing = this.leases.get(handoffId);
    if (existing && existing.expires_at > nowIso) {
      return false;
    }
    this.leases.set(handoffId, { ...lease, version: 1 });
    return true;
  }

  override getLease(handoffId: string): { lease_id: string; owner: string; acquired_at: string; expires_at: string; ttl_ms: number; version: number } | null {
    return this.leases.get(handoffId) ?? null;
  }

  override releaseLease(handoffId: string, owner: string): boolean {
    const existing = this.leases.get(handoffId);
    if (existing && existing.owner === owner) {
      this.leases.delete(handoffId);
      return true;
    }
    return false;
  }

  override extendLease(handoffId: string, owner: string, newExpiresAt: string, newTtlMs: number): boolean {
    const existing = this.leases.get(handoffId);
    if (existing && existing.owner === owner && existing.expires_at > iso(this.clock.now())) {
      this.leases.set(handoffId, { ...existing, expires_at: newExpiresAt, ttl_ms: newTtlMs, version: existing.version + 1 });
      return true;
    }
    return false;
  }

  close(): void {
    this.events.clear();
    this.leases.clear();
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
    // Enable WAL mode for better concurrency and set busy timeout
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = NORMAL;
      PRAGMA busy_timeout = 5000;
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
      CREATE TABLE IF NOT EXISTS leases (
        handoff_id TEXT PRIMARY KEY,
        lease_id TEXT NOT NULL,
        owner TEXT NOT NULL,
        acquired_at TEXT NOT NULL,
        expires_at TEXT NOT NULL,
        ttl_ms INTEGER NOT NULL,
        version INTEGER NOT NULL DEFAULT 1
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
    // Use IMMEDIATE transaction for hash-chain serialization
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

  /**
   * Atomically acquire a lease for a handoff.
   * Returns true if lease was acquired, false if another owner holds a valid lease.
   * Uses atomic conditional update to prevent race conditions.
   */
  override tryAcquireLease(handoffId: string, lease: { lease_id: string; owner: string; acquired_at: string; expires_at: string; ttl_ms: number }): boolean {
    // First check if there's an existing valid lease
    const existing = this.db
      .prepare("SELECT * FROM leases WHERE handoff_id = ?")
      .get(handoffId) as { expires_at: string; owner: string; version: number } | undefined;

    const nowIso = iso(this.clock.now());
    if (existing && existing.expires_at > nowIso) {
      // Valid lease exists for another owner
      return false;
    }

    // Atomically upsert the lease with version check
    const upsert = this.db.prepare(`
      INSERT INTO leases (handoff_id, lease_id, owner, acquired_at, expires_at, ttl_ms, version)
      VALUES (?, ?, ?, ?, ?, ?, 1)
      ON CONFLICT(handoff_id) DO UPDATE SET
        lease_id = excluded.lease_id,
        owner = excluded.owner,
        acquired_at = excluded.acquired_at,
        expires_at = excluded.expires_at,
        ttl_ms = excluded.ttl_ms,
        version = leases.version + 1
      WHERE leases.expires_at <= ? OR leases.owner = ?
    `);

    const result = upsert.run(
      handoffId,
      lease.lease_id,
      lease.owner,
      lease.acquired_at,
      lease.expires_at,
      lease.ttl_ms,
      nowIso,  // WHERE expires_at <= now (expired)
      lease.owner  // OR same owner (renewal)
    );

    return result.changes > 0;
  }

  /**
   * Get current lease for a handoff.
   */
  override getLease(handoffId: string): { lease_id: string; owner: string; acquired_at: string; expires_at: string; ttl_ms: number; version: number } | null {
    const row = this.db
      .prepare("SELECT * FROM leases WHERE handoff_id = ?")
      .get(handoffId) as { lease_id: string; owner: string; acquired_at: string; expires_at: string; ttl_ms: number; version: number } | undefined;
    return row ?? null;
  }

  /**
   * Release a lease (only if owned by the caller).
   */
  override releaseLease(handoffId: string, owner: string): boolean {
    const del = this.db.prepare("DELETE FROM leases WHERE handoff_id = ? AND owner = ?");
    const result = del.run(handoffId, owner);
    return result.changes > 0;
  }

  /**
   * Extend an existing lease (only if owned by the caller and still valid).
   */
  override extendLease(handoffId: string, owner: string, newExpiresAt: string, newTtlMs: number): boolean {
    const upd = this.db.prepare(
      "UPDATE leases SET expires_at = ?, ttl_ms = ?, version = version + 1 WHERE handoff_id = ? AND owner = ? AND expires_at > ?"
    );
    const result = upd.run(newExpiresAt, newTtlMs, handoffId, owner, iso(this.clock.now()));
    return result.changes > 0;
  }

  close(): void {
    this.db.close();
  }
}
