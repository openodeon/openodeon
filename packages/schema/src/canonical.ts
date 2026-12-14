/**
 * Canonical JSON (RFC 8785, JSON Canonicalization Scheme): object keys sorted by UTF-16 code
 * units, no whitespace, numbers and strings serialized as ECMAScript `JSON.stringify` does.
 * Object members whose value is `undefined` are left out. Snapshots are named by the sha256 of it.
 */
import { sha256Hex } from "./sha256.ts";

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value === "boolean" || typeof value === "string")
    return JSON.stringify(value);
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new Error("canonical JSON: non-finite number");
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => (v === undefined ? "null" : canonicalJson(v))).join(",")}]`;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalJson(v)}`).join(",")}}`;
  }
  throw new Error(`canonical JSON: unsupported value of type ${typeof value}`);
}

/**
 * Whether two values are equal as canonical JSON, an absent one counting as `null`: the test
 * for "unchanged" that the writes, the document diffs and the admin's editor share.
 */
export const canonicalEqual = (a: unknown, b: unknown) =>
  canonicalJson(a ?? null) === canonicalJson(b ?? null);

/** Lowercase hex sha256 of the canonical JSON of `value`. */
export function contentName(value: unknown): string {
  return sha256Hex(canonicalJson(value));
}
