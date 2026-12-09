/**
 * What the audit log keeps of a write: the fields that changed, with short values. Long strings
 * (a 64 KB biography) are replaced by their length and hash, long lists by their length, so an
 * entry stays small and never copies a whole body. The hash is the same one translation tracking
 * uses, so an entry can be matched to a value without storing it.
 */
import { canonicalJson } from "@openodeon/schema";
import { valueHash } from "./hash.ts";

const STRING_MAX = 200;
const LIST_MAX = 20;
const DEPTH_MAX = 4;

const utf8 = new TextEncoder();

/** A JSON value cut down for the audit log. */
export function summarizeValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") {
    return value.length <= STRING_MAX
      ? value
      : { bytes: utf8.encode(value).length, sha256: valueHash(value) };
  }
  if (Array.isArray(value)) {
    if (value.length > LIST_MAX || depth >= DEPTH_MAX) {
      return { items: value.length, sha256: valueHash(value) };
    }
    return value.map((v) => summarizeValue(v, depth + 1));
  }
  if (value && typeof value === "object") {
    if (depth >= DEPTH_MAX) return { sha256: valueHash(value) };
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, summarizeValue(v, depth + 1)]),
    );
  }
  return value;
}

/**
 * The fields of `after` that differ from `before` (canonical JSON), each `{ from, to }` cut down
 * with `summarizeValue`. A field missing on one side has no `from` or `to`.
 */
export function diffSummary(
  before: Record<string, unknown> | null,
  after: Record<string, unknown> | null,
  ignore: readonly string[] = ["schemaVersion", "updatedAt", "createdAt"],
): Record<string, { from?: unknown; to?: unknown }> {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  const out: Record<string, { from?: unknown; to?: unknown }> = {};
  for (const k of [...keys].sort()) {
    if (ignore.includes(k)) continue;
    const a = before?.[k];
    const b = after?.[k];
    if (a === undefined && b === undefined) continue;
    if (a !== undefined && b !== undefined && canonicalJson(a) === canonicalJson(b)) continue;
    out[k] = {
      ...(a !== undefined ? { from: summarizeValue(a) } : {}),
      ...(b !== undefined ? { to: summarizeValue(b) } : {}),
    };
  }
  return out;
}
