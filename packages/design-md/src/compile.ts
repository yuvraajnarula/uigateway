import { PolicySchema, hashDesignMd, type Policy } from "@uigw/protocol";
import { parseDesignMd, type RawEntry } from "./parse";
import {
  KNOWN_PATTERNS,
  type CompiledDesign,
  type Constraint,
  type ConstraintEntry,
  type DesignMdError,
  type KnownPattern,
  type Token,
} from "./types";

const HARD_KEYS = new Set([
  "forbid_pattern",
  "forbid_library",
  "preferred_library",
  "prefer_library",
  "max_new_dependencies",
  "require_token",
]);

const PREFERENCE_KEYS = new Set([
  "preferred_libraries",
  "reuse_order",
  "new_dependencies",
  "on_conflict",
]);

export interface CompileOptions {
  /** Default for `new_dependencies` when the Design MD is silent. */
  defaultNewDependencies?: "forbid" | "ask" | "allow";
}

/**
 * Compile a Design MD. Unknown sections, keys and values are errors rather
 * than silently ignored: the gateway cannot enforce what it did not understand.
 */
export function compileDesignMd(markdown: string, options: CompileOptions = {}): CompiledDesign {
  const parsed = parseDesignMd(markdown);
  const errors: DesignMdError[] = [...parsed.errors];
  const warnings: string[] = [...parsed.warnings];
  const normalizations: string[] = [...parsed.normalizations];

  const tokens: Record<string, Token> = {};
  for (const token of parsed.tokens) {
    if (!tokens[token.name]) tokens[token.name] = token;
  }

  const preferences: Record<string, string> = {};
  for (const entry of parsed.preferences) {
    if (!PREFERENCE_KEYS.has(entry.key)) {
      errors.push({
        code: "UNKNOWN_KEY",
        message: `unknown preference "${entry.key}"; supported preferences are ${[...PREFERENCE_KEYS].join(", ")}`,
        line: entry.line,
        section: "preferences",
      });
      continue;
    }
    if (preferences[entry.key] !== undefined) {
      errors.push({
        code: "INVALID_VALUE",
        message: `preference "${entry.key}" is defined more than once`,
        line: entry.line,
        section: "preferences",
      });
      continue;
    }
    preferences[entry.key] = entry.value;
  }

  const policy = compilePolicy(preferences, options, normalizations, errors);
  const preferred: string[] = [];
  if (preferences.preferred_libraries) {
    for (const library of splitList(preferences.preferred_libraries)) {
      preferred.push(library);
    }
    normalizations.push(`parsed preferred_libraries as [${preferred.join(", ")}]`);
  }

  const hard: ConstraintEntry[] = [];
  const soft: ConstraintEntry[] = [];
  for (const [entries, target] of [
    [parsed.hard, hard],
    [parsed.soft, soft],
  ] as const) {
    for (const entry of entries) {
      const constraint = compileConstraint(entry, errors);
      if (constraint) target.push({ constraint, line: entry.line, raw: entry.raw });
    }
  }

  for (const entry of hard) {
    if (entry.constraint.kind === "preferred_library" && !preferred.includes(entry.constraint.library)) {
      preferred.push(entry.constraint.library);
    }
  }

  return {
    ...(parsed.title ? { title: parsed.title } : {}),
    tokens,
    token_definitions: parsed.tokens,
    policy,
    policy_sources: {
      reuse_order: preferences.reuse_order ? "design" : "default",
      new_dependencies: preferences.new_dependencies ? "design" : "default",
      on_conflict: preferences.on_conflict ? "design" : "default",
    },
    hard,
    soft,
    preferred_libraries: preferred,
    normalizations,
    warnings,
    errors,
  };
}

function compilePolicy(
  preferences: Record<string, string>,
  options: CompileOptions,
  normalizations: string[],
  errors: DesignMdError[],
): Policy {
  const input: Record<string, unknown> = {};

  if (preferences.reuse_order) {
    input.reuse_order = splitList(preferences.reuse_order);
  } else {
    normalizations.push("policy.reuse_order defaulted to [local, installed, new]");
  }

  const defaultNewDeps = options.defaultNewDependencies ?? "ask";
  if (preferences.new_dependencies) {
    input.new_dependencies = preferences.new_dependencies;
  } else {
    input.new_dependencies = defaultNewDeps;
    normalizations.push(`policy.new_dependencies defaulted to "${defaultNewDeps}"`);
  }

  if (preferences.on_conflict) {
    input.on_conflict = preferences.on_conflict;
  } else {
    normalizations.push('policy.on_conflict defaulted to "ask"');
  }

  const parsed = PolicySchema.safeParse(input);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      errors.push({
        code: "INVALID_VALUE",
        message: `policy value is invalid: ${issue.path.join(".")} ${issue.message}`,
        line: 0,
        section: "preferences",
      });
    }
    return PolicySchema.parse({});
  }
  return parsed.data;
}

function compileConstraint(entry: RawEntry, errors: DesignMdError[]): Constraint | undefined {
  if (!HARD_KEYS.has(entry.key)) {
    errors.push({
      code: "UNKNOWN_KEY",
      message: `unknown constraint "${entry.key}"; supported constraints are ${[...HARD_KEYS].join(", ")}`,
      line: entry.line,
      section: entry.section,
    });
    return undefined;
  }

  switch (entry.key) {
    case "forbid_pattern": {
      const pattern = entry.value.toLowerCase().replace(/\s+/g, "-");
      if (!KNOWN_PATTERNS.includes(pattern as KnownPattern)) {
        errors.push({
          code: "INVALID_VALUE",
          message: `forbid_pattern "${entry.value}" is not enforceable; known patterns are ${KNOWN_PATTERNS.join(", ")}`,
          line: entry.line,
          section: entry.section,
        });
        return undefined;
      }
      return { kind: "forbid_pattern", pattern: pattern as KnownPattern };
    }
    case "forbid_library":
    case "preferred_library":
    case "prefer_library": {
      const library = entry.value.trim().toLowerCase();
      if (!/^[a-z0-9][a-z0-9._/-]*$/.test(library)) {
        errors.push({
          code: "INVALID_VALUE",
          message: `library "${entry.value}" is not a valid library id`,
          line: entry.line,
          section: entry.section,
        });
        return undefined;
      }
      return entry.key === "forbid_library"
        ? { kind: "forbid_library", library }
        : { kind: "preferred_library", library };
    }
    case "max_new_dependencies": {
      const value = Number(entry.value);
      if (!Number.isInteger(value) || value < 0) {
        errors.push({
          code: "INVALID_VALUE",
          message: `max_new_dependencies must be a non-negative integer, got "${entry.value}"`,
          line: entry.line,
          section: entry.section,
        });
        return undefined;
      }
      return { kind: "max_new_dependencies", value };
    }
    case "require_token": {
      const token = entry.value.trim();
      if (!token) {
        errors.push({
          code: "INVALID_VALUE",
          message: "require_token needs a token name",
          line: entry.line,
          section: entry.section,
        });
        return undefined;
      }
      return { kind: "require_token", token };
    }
    default:
      return undefined;
  }
}

function splitList(value: string): string[] {
  return value
    .split(/[,;]/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
}

export function designSourceHash(markdown: string): string {
  return hashDesignMd(markdown);
}
