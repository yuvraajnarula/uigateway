import { randomUUID } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { createRequire } from "node:module";
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  FixedClock,
  GatewayResultSchema,
  HandoffSchema,
  InMemoryEventLog,
  ProtocolError,
  SCHEMA_VERSION,
  SqliteEventLog,
  attachResultHash,
  canonicalHash,
  canTransition,
  canonicalize,
  createLease,
  hashDesignMd,
  hashResult,
  iso,
  leaseIsExpired,
  replayEvents,
  validateSemantics,
  type GatewayResult,
} from "@uigw/protocol";
import { sampleHandoff } from "../../../test/helpers";

function minimalResult(handoffId: string): GatewayResult {
  return attachResultHash({
    schema_version: SCHEMA_VERSION,
    handoff_id: handoffId,
    correlation_id: "corr",
    outcome: "COMPLETED",
    started_at: iso(0),
    completed_at: iso(1),
    design_md_hash: "b".repeat(64),
    kb_version: "kb-test",
    owner: "tester",
    intents: [],
    dependency_changes: [],
    profile_conflicts: [],
    acceptance: { checks: [], passed: true },
    errors: [],
    missing_information: [],
    summary: { mapped: 0, unmapped: 0, errored: 0, high_confidence: 0, low_confidence: 0 },
  });
}

describe("result hash determinism", () => {
  it("ignores timestamps and the per-run owner", () => {
    const base = minimalResult("handoff-hash");
    const later = attachResultHash({
      ...base,
      started_at: iso(999),
      completed_at: iso(1_000_000),
      owner: "another-gateway-process",
    });

    expect(later.result_hash).toBe(base.result_hash);
    expect(hashResult(later)).toBe(hashResult(base));
  });

  it("still changes when a decision changes", () => {
    const base = minimalResult("handoff-hash");
    const failed = attachResultHash({ ...base, outcome: "FAILED" });
    expect(failed.result_hash).not.toBe(base.result_hash);
  });
});

describe("canonical hashing", () => {
  it("sorts keys and is stable across shapes", () => {
    expect(canonicalize({ b: 1, a: { d: 2, c: 3 } })).toBe('{"a":{"c":3,"d":2},"b":1}');
    expect(canonicalHash({ a: 1, b: 2 })).toBe(canonicalHash({ b: 2, a: 1 }));
  });

  it("normalizes the Design MD without changing wording", () => {
    const a = hashDesignMd("# Design  \r\n\r\nbody");
    const b = hashDesignMd("# Design\n\nbody\n");
    expect(a).toBe(b);
  });
});

describe("schemas", () => {
  it("accepts a built handoff and rejects a malformed one", () => {
    const handoff = sampleHandoff();
    expect(handoff.intents).toHaveLength(3);
    expect(HandoffSchema.safeParse(handoff).success).toBe(true);
    expect(GatewayResultSchema.safeParse(minimalResult(handoff.handoff_id)).success).toBe(true);
    expect(HandoffSchema.safeParse({ ...handoff, intents: "all" }).success).toBe(false);
    expect(HandoffSchema.safeParse({ ...handoff, design_md_hash: "nope" }).success).toBe(false);
  });

  it("flags semantic impossibilities that the schema cannot see", () => {
    const handoff = sampleHandoff();
    const duplicated = {
      ...handoff,
      intents: [handoff.intents[0]!, { ...handoff.intents[1]!, id: handoff.intents[0]!.id }],
    };
    const issues = validateSemantics(duplicated as typeof handoff);
    expect(issues.some((issue) => issue.code === "DUPLICATE_INTENT_ID")).toBe(true);

    const badNode = validateSemantics({
      ...handoff,
      intents: [{ ...handoff.intents[0]!, wireframe_node_id: "missing" }],
    } as typeof handoff);
    expect(badNode.some((issue) => issue.code === "UNKNOWN_NODE")).toBe(true);
  });
});

describe("state machine and event log", () => {
  it("rejects illegal transitions and allows terminals only to RETURNED", () => {
    expect(canTransition("CREATED", "COMPLETED")).toBe(false);
    expect(canTransition("IN_PROGRESS", "COMPLETED")).toBe(true);
    expect(canTransition("COMPLETED", "IN_PROGRESS")).toBe(false);
    expect(canTransition("COMPLETED", "RETURNED")).toBe(true);
    expect(canTransition("RETURNED", "RETURNED")).toBe(false);
  });

  it("enforces one owner, immutable terminals and hash-chain integrity", () => {
    const clock = new FixedClock(1_000);
    const log = new InMemoryEventLog(clock);
    const id = "handoff-a";
    log.append(id, [{ type: "RECEIVED", actor: "g", payload: { content_hash: "a".repeat(64) } }]);
    log.append(id, [{ type: "VALIDATED", actor: "g" }, { type: "ACCEPTED", actor: "g" }]);
    const lease = createLease("owner-1", 5_000, clock);
    log.append(id, [{ type: "STARTED", actor: "owner-1", payload: { lease } }]);

    // Starting again while the lease is active breaks one-owner.
    expect(() =>
      log.append(id, [{ type: "STARTED", actor: "owner-2", payload: { lease: createLease("owner-2", 5_000, clock) } }]),
    ).toThrow(ProtocolError);

    // A result after the lease expired is refused.
    clock.advance(10_000);
    const result = minimalResult(id);
    expect(() =>
      log.append(id, [
        { type: "RESULT", actor: "owner-1", payload: { outcome: "COMPLETED", result, result_hash: result.result_hash } },
      ]),
    ).toThrow(/expired/);

    const expired = attachResultHash({ ...result, outcome: "EXPIRED" });
    log.append(id, [
      { type: "RESULT", actor: "owner-1", payload: { outcome: "EXPIRED", result: expired, result_hash: expired.result_hash } },
      { type: "RETURNED", actor: "owner-1", payload: { result_hash: expired.result_hash } },
    ]);

    expect(log.project(id)?.state).toBe("RETURNED");
    expect(() => log.append(id, [{ type: "VALIDATED", actor: "g" }])).toThrow();
    expect(log.verify(id).ok).toBe(true);
    expect(replayEvents(log.read(id))?.result?.outcome).toBe("EXPIRED");
  });

  it("is deterministic: appending a second result is impossible", () => {
    const clock = new FixedClock(0);
    const log = new InMemoryEventLog(clock);
    const id = "handoff-b";
    log.append(id, [{ type: "RECEIVED", actor: "g", payload: { content_hash: "b".repeat(64) } }]);
    log.append(id, [
      { type: "VALIDATED", actor: "g" },
      { type: "ACCEPTED", actor: "g" },
      { type: "STARTED", actor: "g", payload: { lease: createLease("g", 60_000, clock) } },
    ]);
    const result = minimalResult(id);
    log.append(id, [
      { type: "RESULT", actor: "g", payload: { outcome: "COMPLETED", result, result_hash: result.result_hash } },
      { type: "RETURNED", actor: "g", payload: { result_hash: result.result_hash } },
    ]);
    const second = attachResultHash({ ...result, outcome: "FAILED" });
    expect(() =>
      log.append(id, [
        { type: "RESULT", actor: "g", payload: { outcome: "FAILED", result: second, result_hash: second.result_hash } },
      ]),
    ).toThrow();
  });

  it("survives random event sequences without violating invariants", () => {
    fc.assert(
      fc.property(
        fc.array(fc.constantFrom("VALIDATED", "ACCEPTED", "STARTED", "RESULT", "RETURNED", "REJECTED"), {
          maxLength: 8,
        }),
        (sequence) => {
          const clock = new FixedClock(0);
          const log = new InMemoryEventLog(clock);
          const id = "random";
          log.append(id, [{ type: "RECEIVED", actor: "g", payload: { content_hash: "c".repeat(64) } }]);

          let returned = false;
          for (const type of sequence) {
            try {
              if (type === "STARTED") {
                log.append(id, [
                  { type, actor: "g", payload: { lease: createLease("g", 60_000, clock) } },
                ]);
              } else if (type === "RESULT") {
                const result = minimalResult(id);
                log.append(id, [
                  { type, actor: "g", payload: { outcome: "COMPLETED", result, result_hash: result.result_hash } },
                ]);
              } else if (type === "RETURNED") {
                const projection = log.project(id);
                log.append(id, [
                  {
                    type: "RETURNED" as const,
                    actor: "g",
                    payload: projection?.result ? { result_hash: projection.result.result_hash } : {},
                  },
                ]);
              } else {
                log.append(id, [{ type: type as "VALIDATED" | "ACCEPTED" | "REJECTED", actor: "g" }]);
              }
            } catch (error) {
              expect(error).toBeInstanceOf(ProtocolError);
            }

            const projection = log.project(id);
            if (projection?.state === "RETURNED") returned = true;
            if (returned) {
              expect(() => log.append(id, [{ type: "VALIDATED", actor: "g" }])).toThrow(ProtocolError);
            }
            expect(log.verify(id).ok).toBe(true);
          }
        },
      ),
      { numRuns: 25 },
    );
  });

  it("detects a tampered SQLite event log", () => {
    mkdirSync(".tmp", { recursive: true });
    const path = join(".tmp", `events-${randomUUID()}.sqlite`);
    const clock = new FixedClock(0);
    const log = new SqliteEventLog(path, clock);
    const id = "handoff-sqlite";
    log.append(id, [{ type: "RECEIVED", actor: "g", payload: { content_hash: "d".repeat(64) } }]);
    log.append(id, [{ type: "VALIDATED", actor: "g" }]);
    expect(log.verify(id).ok).toBe(true);

    const { DatabaseSync } = createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
    const db = new DatabaseSync(path);
    db.prepare("UPDATE events SET actor = ? WHERE handoff_id = ? AND seq = ?").run("intruder", id, 1);
    db.close();

    const report = log.verify(id);
    expect(report.ok).toBe(false);
    log.close();
  });

  it("computes lease expiry from the injected clock", () => {
    const clock = new FixedClock(1_000);
    const lease = createLease("owner", 500, clock);
    expect(leaseIsExpired(lease, 1_499)).toBe(false);
    expect(leaseIsExpired(lease, 1_500)).toBe(true);
  });

  it("stress test: 10 parallel processes competing for lease", async () => {
    mkdirSync(".tmp", { recursive: true });
    const path = join(".tmp", `lease-stress-${randomUUID()}.sqlite`);
    const clock = new FixedClock(0);
    const log = new SqliteEventLog(path, clock);

    const handoffId = "handoff-stress";
    // Initialize the handoff with RECEIVED event
    log.append(handoffId, [{ type: "RECEIVED", actor: "g", payload: { content_hash: "d".repeat(64) } }]);

    const numProcesses = 10;
    const results: { processId: number; acquired: boolean }[] = [];

    // Simulate 10 parallel processes trying to acquire the lease
    const promises = Array.from({ length: numProcesses }, (_, i) =>
      (async () => {
        // Each process gets a unique clock tick to avoid exact same timestamps
        const processClock = new FixedClock(i * 10);
        const lease = createLease(`process-${i}`, 5000, processClock);
        // Small random delay to increase chance of race conditions
        await new Promise((r) => setTimeout(r, Math.random() * 5));
        const acquired = log.tryAcquireLease(handoffId, lease);
        results.push({ processId: i, acquired });
      })()
    );

    await Promise.all(promises);

    // Exactly one process should have acquired the lease
    const acquiredCount = results.filter((r) => r.acquired).length;
    expect(acquiredCount).toBe(1);

    // Verify the lease owner is one of the processes
    const lease = log.getLease(handoffId);
    expect(lease).not.toBeNull();
    expect(lease?.owner).toMatch(/^process-\d+$/);

    // Other processes should see the lease as held
    const existingLease = log.getLease(handoffId);
    expect(existingLease).not.toBeNull();

    log.close();
  });
});
