import type { Token, TokenKind } from "./types";

const DTCG_TOKEN_KIND_BY_TYPE: Record<string, TokenKind> = {
  color: "color",
  dimension: "space",
  length: "space",
  spacing: "space",
  radius: "radius",
  font: "font",
  string: "other",
  number: "other",
};

interface DTCGToken {
  $value: string | number;
  $type?: string;
  $description?: string;
}

interface DTCGTokenCategory {
  [tokenName: string]: DTCGToken;
}

interface DTCGTokens {
  [category: string]: DTCGTokenCategory;
}

interface DTCGDesign {
  tokens: DTCGTokens;
}

interface DTCGFile {
  $design: DTCGDesign;
}

export interface ImportedDesignToken {
  name: string;
  value: string;
  kind: TokenKind;
  source: string;
}

export interface ImportDesignTokensResult {
  ok: boolean;
  design_md: string;
  tokens: ImportedDesignToken[];
  errors: Array<{ line: number; message: string }>;
  warnings: string[];
}

/**
 * Parse a DTCG (Design Tokens Community Group) JSON file and convert its
 * tokens into Design MD token entries under a `## Tokens` section.
 */
export function importDesignTokens(dtcm: string): ImportDesignTokensResult {
  const errors: Array<{ line: number; message: string }> = [];
  const warnings: string[] = [];
  const tokens: ImportedDesignToken[] = [];
  const tokenLines: string[] = [];

  let parsed: DTCGFile;
  try {
    parsed = JSON.parse(dtcm);
  } catch (error) {
    return {
      ok: false,
      design_md: "",
      tokens: [],
      errors: [{ line: 1, message: `invalid JSON: ${(error as Error).message}` }],
      warnings: [],
    };
  }

  const designTokens = parsed?.$design?.tokens;
  if (!designTokens || typeof designTokens !== "object") {
    return {
      ok: true,
      design_md: "## Tokens\n",
      tokens: [],
      errors: [],
      warnings: [],
    };
  }

  let line = 1;
  for (const [category, categoryTokens] of Object.entries(designTokens)) {
    if (!categoryTokens || typeof categoryTokens !== "object") continue;

    for (const [tokenName, token] of Object.entries(categoryTokens)) {
      const dtcgToken = token as DTCGToken;
      const value = dtcgToken?.$value;
      if (value === undefined || value === null) {
        errors.push({
          line,
          message: `token "${category}.${tokenName}" has no $value`,
        });
        line += 1;
        continue;
      }

      const kind = dtcgToken?.$type
        ? DTCG_TOKEN_KIND_BY_TYPE[dtcgToken.$type] ?? "other"
        : "other";

      const name = `${category}.${tokenName}`;
      const valueStr = String(value);

      tokens.push({ name, value: valueStr, kind, source: "dtcg" });
      tokenLines.push(`- ${name}: ${valueStr}`);
      line += 1;
    }
  }

  const design_md = tokenLines.length > 0 ? `## Tokens\n${tokenLines.join("\n")}\n` : "## Tokens\n";

  return {
    ok: errors.length === 0,
    design_md,
    tokens,
    errors,
    warnings,
  };
}
