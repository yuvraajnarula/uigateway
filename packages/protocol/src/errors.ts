import type { ErrorCode, ErrorPayload } from "./schemas";

export class GatewayError extends Error {
  readonly code: ErrorCode;
  readonly retryable: boolean;
  readonly intentId?: string;
  readonly details?: Record<string, unknown>;

  constructor(
    code: ErrorCode,
    message: string,
    options: { retryable?: boolean; intentId?: string; details?: Record<string, unknown> } = {},
  ) {
    super(message);
    this.name = "GatewayError";
    this.code = code;
    this.retryable = options.retryable ?? RETRYABLE[code];
    this.intentId = options.intentId;
    this.details = options.details;
  }

  toPayload(): ErrorPayload {
    return {
      code: this.code,
      message: this.message,
      retryable: this.retryable,
      ...(this.intentId ? { intent_id: this.intentId } : {}),
      ...(this.details ? { details: this.details } : {}),
    };
  }
}

/**
 * Violation of a protocol invariant (illegal state transition, broken hash
 * chain, two owners). Raised by protocol code itself, never by a verifier
 * check.
 */
export class ProtocolError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ProtocolError";
  }
}

export const RETRYABLE: Record<ErrorCode, boolean> = {
  INVALID_HANDOFF: false,
  INTEGRITY_MISMATCH: false,
  CONFLICT: false,
  UNSATISFIABLE_CONSTRAINTS: false,
  NO_MATCH: false,
  KB_STALE: true,
  LEASE_EXPIRED: true,
  LEASE_CONFLICT: true,
  UNSUPPORTED: false,
  INTERNAL: false,
  RESULT_REJECTED: false,
};

export function toErrorPayload(error: unknown, intentId?: string): ErrorPayload {
  if (error instanceof GatewayError) {
    const payload = error.toPayload();
    return intentId ? { ...payload, intent_id: intentId } : payload;
  }
  return {
    code: "INTERNAL",
    message: error instanceof Error ? error.message : String(error),
    retryable: false,
    ...(intentId ? { intent_id: intentId } : {}),
  };
}
