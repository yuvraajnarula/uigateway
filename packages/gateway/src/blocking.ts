import type { Blocking, ErrorPayload, GatewayResult } from "@uigw/protocol";

/**
 * The single-blocking stage: collapse a non-success result into one actionable
 * cause. This is the only place the "one blocking object" rule is built, so it
 * can be tested and swapped independently of the gateway pipeline.
 */
export function blockingFor(input: {
  outcome: GatewayResult["outcome"];
  errors: ErrorPayload[];
  missingInformation: string[];
  acceptance: GatewayResult["acceptance"];
  page?: GatewayResult["page"];
}): Blocking | undefined {
  if (input.outcome === "COMPLETED") return undefined;

  if (input.outcome === "NEEDS_INPUT" || input.outcome === "AMBIGUOUS") {
    const questions = input.missingInformation;
    return {
      kind: "input",
      code: input.outcome,
      message: questions[0] ?? `the gateway needs input before it can finish (${input.outcome})`,
      retryable: false,
      fix:
        questions.length > 1
          ? questions.slice(1)
          : ["Answer `missing_information`, rebuild the handoff, and resubmit."],
    };
  }

  const failedPageIssue =
    input.page?.verification && !input.page.verification.passed
      ? input.page.verification.issues[0]
      : undefined;
  if (input.outcome === "PARTIAL" && failedPageIssue) {
    return {
      kind: "page_check",
      code: failedPageIssue.code,
      message: failedPageIssue.message,
      retryable: false,
      fix: ["Fix the page plan or nav targets so the composed page passes its checks, then resubmit."],
    };
  }

  const error = input.errors[0];
  if (error) {
    return {
      kind: "error",
      code: error.code,
      message: error.message,
      retryable: error.retryable,
      fix: fixForCode(error.code),
      ...(error.intent_id ? { intent_id: error.intent_id } : {}),
    };
  }

  if (!input.acceptance.passed) {
    const failed = input.acceptance.checks.filter((check) => !check.passed).map((check) => check.criterion);
    return {
      kind: "acceptance",
      code: "ACCEPTANCE_FAILED",
      message:
        failed.length > 0
          ? `acceptance criteria failed: ${failed.join(", ")}`
          : "no acceptance criterion passed",
      retryable: false,
      fix: ["Satisfy the failed criteria, or change acceptance_criteria if the criteria are wrong."],
    };
  }

  return undefined;
}

/** Concrete next step per error code. Kept short enough to paste into a report. */
export function fixForCode(code: ErrorPayload["code"]): string[] {
  switch (code) {
    case "KB_STALE":
      return ["Call describe_kb and rebuild with the returned kb_version."];
    case "INTEGRITY_MISMATCH":
      return ["Re-detect the project and rebuild the handoff; do not reuse the stale pins."];
    case "INVALID_HANDOFF":
      return ["Fix the handoff fields named in details.issues and resubmit."];
    case "UNSATISFIABLE_CONSTRAINTS":
      return ["Resolve the contradiction in the Design MD or ask the user which constraint wins."];
    case "UNSUPPORTED":
      return ["Use a supported library, schema_version or framework."];
    case "CONFLICT":
      return ["Reuse a new handoff_id; an existing id belongs to different content."];
    case "NO_MATCH":
      return ["Add a local component, relax the constraint that excluded the library, or pre-register a verified package."];
    case "LEASE_EXPIRED":
    case "LEASE_CONFLICT":
      return ["Call get_handoff, wait for ownership, then resubmit."];
    default:
      return [];
  }
}