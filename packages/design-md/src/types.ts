import type { Policy } from "@uigw/protocol";

export type TokenKind = "color" | "font" | "radius" | "space" | "mode" | "other";

export interface Token {
  name: string;
  value: string;
  kind: TokenKind;
  line: number;
}

export interface DesignMdError {
  code: "MALFORMED_LINE" | "UNKNOWN_KEY" | "UNKNOWN_SECTION" | "INVALID_VALUE" | "EMPTY_SECTION";
  message: string;
  line: number;
  section: string;
}

export type Constraint =
  | { kind: "forbid_pattern"; pattern: KnownPattern }
  | { kind: "forbid_library"; library: string }
  | { kind: "preferred_library"; library: string }
  | { kind: "max_new_dependencies"; value: number }
  | { kind: "require_token"; token: string };

export const KNOWN_PATTERNS = [
  "gradient",
  "inline-style",
  "arbitrary-tailwind",
  "important",
  "animation",
  "shadow",
] as const;
export type KnownPattern = (typeof KNOWN_PATTERNS)[number];

export interface ConstraintEntry {
  constraint: Constraint;
  line: number;
  raw: string;
}

export interface CompiledDesign {
  title?: string;
  tokens: Record<string, Token>;
  token_definitions: Token[];
  policy: Policy;
  /** Which policy fields the Design MD set explicitly rather than defaulted. */
  policy_sources: {
    reuse_order: "design" | "default";
    new_dependencies: "design" | "default";
    on_conflict: "design" | "default";
  };
  hard: ConstraintEntry[];
  soft: ConstraintEntry[];
  preferred_libraries: string[];
  normalizations: string[];
  warnings: string[];
  errors: DesignMdError[];
}

export interface Contradiction {
  code:
    | "FORBIDDEN_PREFERRED_LIBRARY"
    | "MISSING_REQUIRED_TOKEN"
    | "CONFLICTING_TOKEN"
    | "NO_INSTALLED_PROVIDER"
    | "UNSUPPORTED_LIBRARY"
    | "FORBIDDEN_AND_REQUIRED_PATTERN";
  detail: string;
  a: string;
  b: string;
}

export interface SatisfiabilityResult {
  satisfiable: boolean;
  contradictions: Contradiction[];
  unsupported: Array<{ detail: string; library?: string }>;
  checks: Array<{ name: string; passed: boolean; detail: string }>;
}
