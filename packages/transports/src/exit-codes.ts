/**
 * One exit code per outcome. Success is 0, REJECTED is 1 and 2 is reserved for
 * an internal error, so a script can tell a bad input from a partial run, a
 * request for information and a failure without parsing stdout.
 */
export const OUTCOME_EXIT_CODES: Record<string, number> = {
  COMPLETED: 0,
  REJECTED: 1,
  INTERNAL: 2,
  NEEDS_INPUT: 3,
  PARTIAL: 4,
  FAILED: 5,
  AMBIGUOUS: 6,
  EXPIRED: 7,
};

export function outcomeExitCode(outcome: string): number {
  return OUTCOME_EXIT_CODES[outcome] ?? 2;
}
