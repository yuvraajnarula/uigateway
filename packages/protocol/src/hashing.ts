import { canonicalHash, hashWithout } from "./canonical";
import type { GatewayResult, Handoff, ProjectProfile } from "./schemas";

export function hashHandoff(handoff: Handoff): string {
  return canonicalHash(handoff);
}

export function hashProfile(profile: ProjectProfile | Omit<ProjectProfile, "hash">): string {
  return hashWithout(profile as unknown as Record<string, unknown>, ["hash"]);
}

/**
 * Fields kept out of the result hash. The hash covers what the gateway decided,
 * not when it ran or which process ran it: the same handoff must hash the same
 * across retries, clocks and gateway instances.
 */
export const RESULT_HASH_EXCLUDED_FIELDS = ["result_hash", "started_at", "completed_at", "owner"];

export function hashResult(result: GatewayResult | Omit<GatewayResult, "result_hash">): string {
  return hashWithout(
    result as unknown as Record<string, unknown>,
    RESULT_HASH_EXCLUDED_FIELDS,
  );
}

export function attachResultHash(result: Omit<GatewayResult, "result_hash">): GatewayResult {
  return { ...result, result_hash: hashResult(result) };
}
