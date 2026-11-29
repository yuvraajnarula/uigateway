import {
  GatewayError,
  PolicySchema,
  hashProfile,
  type Clock,
  type Handoff,
  type Policy,
  type ProjectProfile,
} from "@uigw/protocol";

export interface ResolveProfileDeps {
  projectDir?: string;
  detector: (dir: string, options?: { clock?: Clock }) => ProjectProfile;
  clock: Clock;
}

export type ResolvedProfile =
  | { ok: true; profile?: ProjectProfile; policy: Policy; mode: "greenfield" | "existing" }
  | { ok: false; error: GatewayError };

/**
 * The profile stage: resolve the project profile from the handoff's pinned
 * context (verifying its hash) or by detecting it from disk. Pure with respect
 * to the gateway; all external inputs are passed in.
 */
export function resolveProfile(handoff: Handoff, deps: ResolveProfileDeps): ResolvedProfile {
  const context = handoff.project_context;
  if (context) {
    const actual = hashProfile(context.profile);
    if (actual !== context.profile.hash) {
      return {
        ok: false,
        error: new GatewayError("INTEGRITY_MISMATCH", "project profile does not match profile_hash", {
          details: { expected: context.profile.hash, actual },
        }),
      };
    }
    return {
      ok: true,
      profile: context.profile,
      policy: PolicySchema.parse(context.policy ?? {}),
      mode: context.mode ?? context.profile.mode,
    };
  }

  if (deps.projectDir) {
    try {
      const profile = deps.detector(deps.projectDir, { clock: deps.clock });
      return { ok: true, profile, policy: PolicySchema.parse({}), mode: profile.mode };
    } catch (error) {
      return {
        ok: false,
        error: new GatewayError(
          "INVALID_HANDOFF",
          `could not detect project profile: ${(error as Error).message}`,
        ),
      };
    }
  }

  return { ok: true, policy: PolicySchema.parse({}), mode: "greenfield" };
}