import { newId } from "./canonical";
import { iso, parseIso, systemClock, type Clock } from "./clock";
import type { Lease } from "./events";

export function createLease(owner: string, ttlMs: number, clock: Clock = systemClock): Lease {
  if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error("lease TTL must be positive");
  const now = clock.now();
  return {
    lease_id: newId("lease"),
    owner,
    acquired_at: iso(now),
    expires_at: iso(now + ttlMs),
    ttl_ms: ttlMs,
  };
}

export function leaseIsActive(lease: Lease, nowMs: number): boolean {
  return parseIso(lease.expires_at) > nowMs;
}

export function leaseIsExpired(lease: Lease, nowMs: number): boolean {
  return !leaseIsActive(lease, nowMs);
}
