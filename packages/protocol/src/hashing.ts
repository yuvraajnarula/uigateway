import { canonicalHash, hashWithout } from "./canonical";
import type { GatewayResult, Handoff, ProjectProfile } from "./schemas";

export function hashHandoff(handoff: Handoff): string {
  return canonicalHash(handoff);
}

export function hashProfile(profile: ProjectProfile | Omit<ProjectProfile, "hash">): string {
  return hashWithout(profile as unknown as Record<string, unknown>, ["hash"]);
}

export function hashResult(result: GatewayResult | Omit<GatewayResult, "result_hash">): string {
  return hashWithout(result as unknown as Record<string, unknown>, ["result_hash"]);
}

export function attachResultHash(result: Omit<GatewayResult, "result_hash">): GatewayResult {
  return { ...result, result_hash: hashResult(result) };
}
