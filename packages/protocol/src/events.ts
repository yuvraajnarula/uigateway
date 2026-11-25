import { z } from "zod";
import { canonicalHash } from "./canonical";
import { parseIso } from "./clock";
import { ProtocolError } from "./errors";
import {
  GatewayResultSchema,
  IsoTimestampSchema,
  OutcomeSchema,
  type GatewayResult,
  type Outcome,
} from "./schemas";
import { assertTransition, StateSchema, type State } from "./state-machine";

export const EventTypeSchema = z.enum(["RECEIVED", "VALIDATED", "ACCEPTED", "STARTED", "RESULT", "REJECTED", "RETURNED"]);
export type EventType = z.infer<typeof EventTypeSchema>;

export const LeaseSchema = z.object({
  lease_id: z.string().min(1),
  owner: z.string().min(1),
  acquired_at: IsoTimestampSchema,
  expires_at: IsoTimestampSchema,
  ttl_ms: z.number().int().positive(),
});
export type Lease = z.infer<typeof LeaseSchema>;

export const EventSchema = z.object({
  handoff_id: z.string().min(1),
  seq: z.number().int().nonnegative(),
  type: EventTypeSchema,
  state: StateSchema,
  at: IsoTimestampSchema,
  actor: z.string().min(1),
  payload: z.record(z.string(), z.unknown()),
  prev_hash: z.string(),
  hash: z.string(),
});
export type StoredEvent = z.infer<typeof EventSchema>;

export interface EventDraft {
  type: EventType;
  actor: string;
  payload?: Record<string, unknown>;
  at?: string;
}

export interface Projection {
  handoff_id: string;
  state: State;
  last_seq: number;
  last_hash: string;
  content_hash: string;
  created_at: string;
  design_md_hash?: string;
  owner?: string;
  lease?: Lease;
  result?: GatewayResult;
}

export function stateForDraft(type: EventType, payload: Record<string, unknown>): State {
  switch (type) {
    case "RECEIVED":
      return "CREATED";
    case "VALIDATED":
      return "VALIDATED";
    case "ACCEPTED":
      return "ACCEPTED";
    case "STARTED":
      return "IN_PROGRESS";
    case "REJECTED":
      return "REJECTED";
    case "RETURNED":
      return "RETURNED";
    case "RESULT": {
      const parsed = OutcomeSchema.safeParse(payload.outcome);
      if (!parsed.success) throw new ProtocolError("RESULT event requires a valid outcome");
      return outcomeState(parsed.data);
    }
  }
}

function outcomeState(outcome: Outcome): State {
  switch (outcome) {
    case "COMPLETED":
      return "COMPLETED";
    case "PARTIAL":
      return "PARTIAL";
    case "NEEDS_INPUT":
      return "NEEDS_INPUT";
    case "AMBIGUOUS":
      return "AMBIGUOUS";
    case "FAILED":
      return "FAILED";
    case "EXPIRED":
      return "EXPIRED";
  }
}

/** Hash of an event over its canonical form, excluding the hash itself. */
export function hashEvent(event: Omit<StoredEvent, "hash">): string {
  return canonicalHash(event);
}

function leaseActiveAt(lease: Lease, atIso: string): boolean {
  return parseIso(lease.expires_at) > parseIso(atIso);
}

/**
 * Apply one event to a projection, enforcing every protocol invariant:
 * contiguous sequence numbers, a valid hash chain, legal transitions,
 * one owner at a time, and immutable terminals.
 */
export function applyEvent(projection: Projection | null, event: StoredEvent): Projection {
  const { hash: _eventHash, ...eventBody } = event;
  if (hashEvent(eventBody) !== event.hash) {
    throw new ProtocolError(`hash broken at seq ${event.seq}`);
  }

  if (!projection) {
    if (event.type !== "RECEIVED") {
      throw new ProtocolError(`first event must be RECEIVED, got ${event.type}`);
    }
    if (event.state !== "CREATED") throw new ProtocolError("RECEIVED must produce CREATED");
    const contentHash = event.payload.content_hash;
    if (typeof contentHash !== "string" || !contentHash) {
      throw new ProtocolError("RECEIVED event is missing content_hash");
    }
    return {
      handoff_id: event.handoff_id,
      state: "CREATED",
      last_seq: event.seq,
      last_hash: event.hash,
      content_hash: contentHash,
      created_at: event.at,
    };
  }

  if (projection.handoff_id !== event.handoff_id) {
    throw new ProtocolError("event belongs to a different handoff");
  }
  if (event.seq !== projection.last_seq + 1) {
    throw new ProtocolError(`expected seq ${projection.last_seq + 1}, got ${event.seq}`);
  }
  if (event.prev_hash !== projection.last_hash) {
    throw new ProtocolError(`prev_hash mismatch at seq ${event.seq}`);
  }
  if (event.type === "RECEIVED") {
    throw new ProtocolError(`duplicate RECEIVED for ${event.handoff_id}`);
  }

  const expectedState = stateForDraft(event.type, event.payload);
  if (event.state !== expectedState) {
    throw new ProtocolError(`event ${event.type} must produce ${expectedState}, got ${event.state}`);
  }
  assertTransition(projection.state, event.state);

  const next: Projection = {
    ...projection,
    state: event.state,
    last_seq: event.seq,
    last_hash: event.hash,
  };

  if (event.type === "STARTED") {
    const parsed = LeaseSchema.safeParse(event.payload.lease);
    if (!parsed.success) throw new ProtocolError("STARTED event requires a valid lease");
    const lease = parsed.data;
    if (projection.lease && leaseActiveAt(projection.lease, event.at)) {
      throw new ProtocolError(
        `one owner at a time: ${projection.lease.owner} still holds a lease on ${event.handoff_id}`,
      );
    }
    next.lease = lease;
    next.owner = lease.owner;
  }

  if (event.type === "RESULT") {
    const parsed = GatewayResultSchema.safeParse(event.payload.result);
    if (!parsed.success) throw new ProtocolError(`RESULT event has an invalid result: ${parsed.error.message}`);
    const result = parsed.data;
    if (result.handoff_id !== event.handoff_id) {
      throw new ProtocolError("result handoff_id does not match the event");
    }
    if (result.outcome !== event.payload.outcome) {
      throw new ProtocolError("result outcome does not match the event outcome");
    }
    if (event.payload.result_hash !== result.result_hash) {
      throw new ProtocolError("result_hash does not match the embedded result");
    }
    if (!projection.lease) {
      if (result.outcome !== "EXPIRED") {
        throw new ProtocolError("RESULT requires an active lease");
      }
    } else if (result.outcome === "EXPIRED") {
      if (leaseActiveAt(projection.lease, event.at)) {
        throw new ProtocolError("EXPIRED cannot be recorded while the lease is still active");
      }
    } else if (!leaseActiveAt(projection.lease, event.at)) {
      throw new ProtocolError(
        `lease for ${projection.lease.owner} expired at ${projection.lease.expires_at}; result cannot be recorded`,
      );
    }
    next.result = result;
  }

  if (event.type === "RETURNED") {
    if (projection.result) {
      if (event.payload.result_hash !== projection.result.result_hash) {
        throw new ProtocolError("RETURNED must reference the recorded result");
      }
    } else if (projection.state !== "REJECTED") {
      throw new ProtocolError("RETURNED requires a recorded result unless the handoff was rejected");
    }
  }

  return next;
}

export function replayEvents(events: StoredEvent[]): Projection | null {
  let projection: Projection | null = null;
  for (const event of events) {
    projection = applyEvent(projection, event);
  }
  return projection;
}
