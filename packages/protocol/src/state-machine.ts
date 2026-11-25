import { z } from "zod";
import { ProtocolError } from "./errors";
import type { Outcome } from "./schemas";

export const STATES = [
  "CREATED",
  "VALIDATED",
  "ACCEPTED",
  "IN_PROGRESS",
  "COMPLETED",
  "PARTIAL",
  "NEEDS_INPUT",
  "AMBIGUOUS",
  "FAILED",
  "EXPIRED",
  "REJECTED",
  "CANCELLED",
  "RETURNED",
] as const;
export type State = (typeof STATES)[number];
export const StateSchema = z.enum(STATES);

export const TERMINAL_STATES: readonly State[] = [
  "COMPLETED",
  "PARTIAL",
  "NEEDS_INPUT",
  "AMBIGUOUS",
  "FAILED",
  "EXPIRED",
  "REJECTED",
  "CANCELLED",
];

export const OUTCOME_TO_STATE: Record<Outcome, State> = {
  COMPLETED: "COMPLETED",
  PARTIAL: "PARTIAL",
  NEEDS_INPUT: "NEEDS_INPUT",
  AMBIGUOUS: "AMBIGUOUS",
  FAILED: "FAILED",
  EXPIRED: "EXPIRED",
};

const TRANSITIONS: Record<State, readonly State[]> = {
  CREATED: ["VALIDATED", "REJECTED", "CANCELLED"],
  VALIDATED: ["ACCEPTED", "REJECTED", "CANCELLED"],
  ACCEPTED: ["IN_PROGRESS", "EXPIRED", "CANCELLED"],
  IN_PROGRESS: ["COMPLETED", "PARTIAL", "NEEDS_INPUT", "AMBIGUOUS", "FAILED", "EXPIRED", "CANCELLED"],
  COMPLETED: ["RETURNED"],
  PARTIAL: ["RETURNED"],
  NEEDS_INPUT: ["RETURNED"],
  AMBIGUOUS: ["RETURNED"],
  FAILED: ["RETURNED"],
  EXPIRED: ["RETURNED"],
  REJECTED: ["RETURNED"],
  CANCELLED: ["RETURNED"],
  RETURNED: [],
};

export function isTerminal(state: State): boolean {
  return TERMINAL_STATES.includes(state);
}

export function canTransition(from: State, to: State): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: State, to: State): void {
  if (!canTransition(from, to)) {
    throw new ProtocolError(`illegal transition ${from} -> ${to}`);
  }
}

export function stateToOutcome(state: State): Outcome | null {
  const entry = Object.entries(OUTCOME_TO_STATE).find(([, s]) => s === state);
  return entry ? (entry[0] as Outcome) : null;
}
