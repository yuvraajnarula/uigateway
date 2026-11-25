import { createHash, randomUUID } from "node:crypto";

/**
 * Canonical JSON: object keys sorted recursively, `undefined` members dropped.
 * Hashing is only ever done over this form so hashes are stable across
 * producers and platforms.
 */
export function canonicalize(value: unknown): string {
  return JSON.stringify(sortValue(value));
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue);
  if (value !== null && typeof value === "object") {
    const record = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(record).sort()) {
      const child = record[key];
      if (child === undefined) continue;
      out[key] = sortValue(child);
    }
    return out;
  }
  if (typeof value === "number" && !Number.isFinite(value)) {
    throw new Error("canonical JSON cannot encode a non-finite number");
  }
  return value;
}

export function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

export function canonicalHash(value: unknown): string {
  return sha256Hex(canonicalize(value));
}

/** Hash of an object with the given top-level keys removed. */
export function hashWithout(value: Record<string, unknown>, keys: string[]): string {
  const copy: Record<string, unknown> = { ...value };
  for (const key of keys) delete copy[key];
  return canonicalHash(copy);
}

/**
 * Design MD content hash. Deterministic normalizations only: CRLF to LF,
 * trailing whitespace removed, one trailing newline. Wording is never altered.
 */
export function hashDesignMd(markdown: string): string {
  const normalized = `${markdown.replace(/\r\n?/g, "\n").replace(/[ \t]+$/gm, "").trim()}\n`;
  return sha256Hex(normalized);
}

export function newId(prefix: string): string {
  return `${prefix}_${randomUUID()}`;
}

export const GENESIS_HASH = "0".repeat(64);
