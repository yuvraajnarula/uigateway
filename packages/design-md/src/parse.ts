import type { DesignMdError, Token, TokenKind } from "./types";

type Section = "tokens" | "preferences" | "hard" | "soft" | null;

export interface RawEntry {
  key: string;
  value: string;
  line: number;
  section: Exclude<Section, null>;
  raw: string;
}

export interface ParsedDesignMd {
  title?: string;
  tokens: Token[];
  preferences: RawEntry[];
  hard: RawEntry[];
  soft: RawEntry[];
  errors: DesignMdError[];
  normalizations: string[];
  warnings: string[];
}

const SECTION_HEADINGS: Record<string, Exclude<Section, null>> = {
  tokens: "tokens",
  "design tokens": "tokens",
  preferences: "preferences",
  preferences_policy: "preferences",
  "preferences and policy": "preferences",
  policy: "preferences",
  "hard constraints": "hard",
  "hard-constraints": "hard",
  hard: "hard",
  "soft constraints": "soft",
  "soft-constraints": "soft",
  soft: "soft",
};

const TOKEN_KIND_BY_PREFIX: Record<string, TokenKind> = {
  color: "color",
  font: "font",
  radius: "radius",
  space: "space",
  spacing: "space",
  mode: "mode",
};

export function parseDesignMd(markdown: string): ParsedDesignMd {
  const result: ParsedDesignMd = {
    tokens: [],
    preferences: [],
    hard: [],
    soft: [],
    errors: [],
    normalizations: [],
    warnings: [],
  };

  const normalized = markdown.replace(/\r\n?/g, "\n");
  if (normalized !== markdown) result.normalizations.push("normalized line endings to LF");

  const lines = normalized.split("\n");
  let section: Section = null;
  let sawSection = false;

  for (let index = 0; index < lines.length; index += 1) {
    const lineNumber = index + 1;
    const original = lines[index]!;
    const line = original.trim();

    if (line.length === 0) continue;
    if (line.startsWith("<!--") && line.endsWith("-->")) continue;

    const titleMatch = /^#\s+(.*)$/.exec(line);
    if (titleMatch) {
      result.title = titleMatch[1]!.trim();
      continue;
    }

    const headingMatch = /^(#{2,6})\s+(.*)$/.exec(line);
    if (headingMatch) {
      const depth = headingMatch[1]!.length;
      if (depth > 2) {
        result.normalizations.push(`ignored sub-heading "${headingMatch[2]!.trim()}" at line ${lineNumber}`);
        continue;
      }
      const heading = headingMatch[2]!.trim().toLowerCase().replace(/[：:]/g, "").replace(/\s+/g, " ");
      const mapped = SECTION_HEADINGS[heading];
      if (!mapped) {
        result.errors.push({
          code: "UNKNOWN_SECTION",
          message: `unknown section "${headingMatch[2]!.trim()}"; supported sections are Tokens, Preferences, Hard constraints, Soft constraints`,
          line: lineNumber,
          section: heading,
        });
        section = null;
      } else {
        section = mapped;
        sawSection = true;
      }
      continue;
    }

    const bulletMatch = /^[-*]\s+(.*)$/.exec(line);
    if (!bulletMatch) {
      if (section === null) {
        result.normalizations.push(`ignored prose before/outside a section at line ${lineNumber}`);
        continue;
      }
      result.errors.push({
        code: "MALFORMED_LINE",
        message: `expected a "- key: value" bullet in section "${section}"`,
        line: lineNumber,
        section,
      });
      continue;
    }

    if (section === null) {
      result.errors.push({
        code: "MALFORMED_LINE",
        message: "bullet appears before any section heading",
        line: lineNumber,
        section: "none",
      });
      continue;
    }

    const body = bulletMatch[1]!.trim();
    const separator = body.indexOf(":");
    if (separator <= 0) {
      result.errors.push({
        code: "MALFORMED_LINE",
        message: `expected "key: value" but found "${body}"`,
        line: lineNumber,
        section,
      });
      continue;
    }

    const rawKey = body.slice(0, separator).trim();
    const rawValue = body.slice(separator + 1).trim();
    const key = rawKey.toLowerCase().replace(/\s+/g, "_");
    if (key !== rawKey) result.normalizations.push(`normalized key "${rawKey}" to "${key}" at line ${lineNumber}`);

    if (!rawValue) {
      result.errors.push({
        code: "MALFORMED_LINE",
        message: `"${rawKey}" has no value`,
        line: lineNumber,
        section,
      });
      continue;
    }

    if (section === "tokens") {
      const token = parseToken(key, rawValue, lineNumber, result);
      if (token) result.tokens.push(token);
      continue;
    }

    (section === "preferences" ? result.preferences : section === "hard" ? result.hard : result.soft).push({
      key,
      value: rawValue,
      line: lineNumber,
      section,
      raw: body,
    });
  }

  if (!sawSection) {
    result.errors.push({
      code: "EMPTY_SECTION",
      message: "design MD has no recognisable section headings",
      line: 1,
      section: "none",
    });
  }

  return result;
}

function parseToken(
  key: string,
  rawValue: string,
  line: number,
  result: ParsedDesignMd,
): Token | undefined {
  const prefix = key.includes(".") ? key.slice(0, key.indexOf(".")) : key;
  const kind = TOKEN_KIND_BY_PREFIX[prefix] ?? "other";
  let value = rawValue.replace(/\s+/g, " ").trim();
  if (value !== rawValue) result.normalizations.push(`collapsed whitespace in token "${key}" at line ${line}`);

  if (kind === "color") {
    const original = value;
    value = value.toLowerCase();
    if (value !== original) {
      result.normalizations.push(`lowercased color token "${key}" to "${value}" at line ${line}`);
    }
    const compact = /^#([0-9a-fA-F]{3})$/.exec(value);
    if (compact) {
      const expanded = `#${compact[1]!
        .split("")
        .map((c) => c + c)
        .join("")}`.toLowerCase();
      result.normalizations.push(`expanded shorthand color "${value}" to "${expanded}" at line ${line}`);
      value = expanded;
    }
    if (!/^#([0-9a-f]{6}|[0-9a-f]{8})$/.test(value)) {
      result.errors.push({
        code: "INVALID_VALUE",
        message: `color token "${key}" must be a 3, 6 or 8 digit hex color, got "${rawValue}"`,
        line,
        section: "tokens",
      });
      return undefined;
    }
    return { name: key, value, kind, line };
  }

  if (kind === "radius" || kind === "space") {
    if (!/^\d+(\.\d+)?(px|rem)$/.test(value)) {
      result.errors.push({
        code: "INVALID_VALUE",
        message: `token "${key}" must be a px or rem length, got "${rawValue}"`,
        line,
        section: "tokens",
      });
      return undefined;
    }
    return { name: key, value, kind, line };
  }

  if (kind === "mode") {
    if (value !== "light" && value !== "dark") {
      result.errors.push({
        code: "INVALID_VALUE",
        message: `mode token must be "light" or "dark", got "${rawValue}"`,
        line,
        section: "tokens",
      });
      return undefined;
    }
    return { name: key, value, kind, line };
  }

  return { name: key, value, kind, line };
}
