import { evaluateAcceptance } from "@uigw/gateway";
import type { Gateway } from "@uigw/gateway";
import {
  GatewayError,
  hashDesignMd,
  hashProfile,
  hashResult,
  newId,
  toErrorPayload,
  type ErrorPayload,
  type GatewayResult,
  type Handoff,
} from "@uigw/protocol";

export interface OrchestratorOptions {
  gateway: Gateway;
  /** Re-check acceptance criteria on receipt. Default true. */
  recheckAcceptance?: boolean;
  maxResubmissions?: number;
}

export interface OrchestrationOutcome {
  handoff: Handoff;
  result?: GatewayResult;
  status: "COMPLETED" | "PARTIAL" | "NEEDS_INPUT" | "AMBIGUOUS" | "FAILED" | "EXPIRED" | "RESULT_REJECTED";
  rejected?: ErrorPayload;
  ownership_returned: boolean;
  resubmissions: number;
}

/**
 * The caller half of the protocol: it owns the handoff, re-verifies the result
 * on receipt, and rejects anything that does not hold up. Rejections are
 * resubmitted as a child handoff, never silently accepted.
 */
export class Orchestrator {
  private readonly gateway: Gateway;
  private readonly recheckAcceptance: boolean;
  private readonly maxResubmissions: number;

  constructor(options: OrchestratorOptions) {
    this.gateway = options.gateway;
    this.recheckAcceptance = options.recheckAcceptance ?? true;
    this.maxResubmissions = Math.min(1, Math.max(0, options.maxResubmissions ?? 1));
  }

  async run(handoff: Handoff): Promise<OrchestrationOutcome> {
    let resubmissions = 0;
    let current = handoff;

    while (true) {
      const response = await this.gateway.submit(current);
      const ownershipReturned = this.gateway.log.project(current.handoff_id)?.state === "RETURNED";

      if (!response.result) {
        return {
          handoff: current,
          status: response.outcome === "EXPIRED" ? "EXPIRED" : "FAILED",
          ...(response.error ? { rejected: response.error } : {}),
          ownership_returned: ownershipReturned,
          resubmissions,
        };
      }

      const result = response.result;
      if (result.outcome === "NEEDS_INPUT" || result.outcome === "AMBIGUOUS") {
        // The caller owes us an answer, not a corrected handoff: resubmitting
        // unchanged would produce the same request for information.
        return {
          handoff: current,
          result,
          status: result.outcome,
          ownership_returned: ownershipReturned,
          resubmissions,
        };
      }

      const problems = this.reverify(current, result);
      if (problems.length === 0) {
        return {
          handoff: current,
          result,
          status: result.outcome,
          ownership_returned: ownershipReturned,
          resubmissions,
        };
      }

      if (resubmissions >= this.maxResubmissions) {
        return {
          handoff: current,
          result,
          status: "RESULT_REJECTED",
          rejected: new GatewayError("RESULT_REJECTED", problems.join("; "), {
            details: { problems },
          }).toPayload(),
          ownership_returned: ownershipReturned,
          resubmissions,
        };
      }

      resubmissions += 1;
      if (!ownershipReturned) {
        // The gateway still owns the handoff; a resubmission would be refused.
        return {
          handoff: current,
          result,
          status: "RESULT_REJECTED",
          rejected: new GatewayError("RESULT_REJECTED", `ownership was not returned: ${problems.join("; ")}`, {
            details: { problems },
          }).toPayload(),
          ownership_returned: false,
          resubmissions,
        };
      }

      current = {
        ...current,
        handoff_id: newId("handoff"),
        parent_handoff_id: current.handoff_id,
      };
    }
  }

  /** Re-verify on receipt; the caller does not trust the gateway's own report. */
  reverify(handoff: Handoff, result: GatewayResult): string[] {
    const problems: string[] = [];

    if (result.handoff_id !== handoff.handoff_id) problems.push("result handoff_id does not match the handoff");
    if (result.correlation_id !== handoff.correlation_id) problems.push("result correlation_id does not match");
    if (result.design_md_hash !== hashDesignMd(handoff.design_md)) problems.push("result design_md_hash is stale");
    if (result.result_hash !== hashResult(result)) problems.push("result_hash does not match the result body");
    if (handoff.project_context && result.profile_hash && result.profile_hash !== hashProfile(handoff.project_context.profile)) {
      problems.push("result profile_hash does not match the pinned profile");
    }
    if (result.kb_version !== handoff.kb_version) problems.push("result used a different kb_version than pinned");

    const projection = this.gateway.log.project(handoff.handoff_id);
    if (!projection || projection.state !== "RETURNED") problems.push("ownership was not returned");
    if (projection?.result && projection.result.result_hash !== result.result_hash) {
      problems.push("returned result does not match the recorded result");
    }

    if (this.recheckAcceptance) {
      const recheck = evaluateAcceptance(result, handoff.acceptance_criteria);
      if (recheck.passed !== result.acceptance.passed) {
        problems.push("acceptance re-check disagrees with the gateway report");
      }
      if (!recheck.passed) {
        problems.push(
          `acceptance criteria are not met: ${recheck.checks.filter((check) => !check.passed).map((check) => check.criterion).join(", ")}`,
        );
      }
    }

    return problems;
  }

  async runSafely(handoff: Handoff): Promise<OrchestrationOutcome> {
    try {
      return await this.run(handoff);
    } catch (error) {
      return {
        handoff,
        status: "FAILED",
        rejected: toErrorPayload(error),
        ownership_returned: this.gateway.log.project(handoff.handoff_id)?.state === "RETURNED",
        resubmissions: 0,
      };
    }
  }
}
