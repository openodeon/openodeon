import { canonicalJson } from "@openodeon/schema";

const same = (a: unknown, b: unknown) => canonicalJson(a ?? null) === canonicalJson(b ?? null);

const blank = (v: unknown) => typeof v === "string" && v.trim() === "";

/**
 * Whether a value counts as absent: undefined, a string of nothing but spaces, an empty list, or a
 * map that is empty or holds only such strings (a translatable text with no language filled in).
 */
export function isEmpty(v: unknown): boolean {
  if (v === undefined || v === null || blank(v)) return true;
  if (Array.isArray(v)) return v.length === 0;
  if (typeof v === "object") return Object.values(v as object).every(blank);
  return false;
}

/**
 * Drops empty values: what the form shows as blank is not sent. A translatable text loses the
 * languages that hold only spaces.
 */
export function clean(values: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(values)) {
    if (isEmpty(v)) continue;
    out[k] =
      typeof v === "object" && !Array.isArray(v) && Object.values(v as object).some(blank)
        ? Object.fromEntries(Object.entries(v as object).filter(([, x]) => !blank(x)))
        : v;
  }
  return out;
}

/**
 * The JSON merge patch from `before` to `after` over `fields`: changed fields with their new value,
 * cleared ones as null (a field set to null is removed). Translatable maps are sent whole.
 */
export function mergePatch(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  fields: readonly string[],
): Record<string, unknown> {
  const patch: Record<string, unknown> = {};
  for (const f of fields) {
    const a = isEmpty(before[f]) ? undefined : before[f];
    const b = isEmpty(after[f]) ? undefined : after[f];
    if (same(a, b)) continue;
    patch[f] = b === undefined ? null : b;
  }
  return patch;
}

/** A URL slug of a text: lowercase letters and digits of its words, accents dropped, dashes between. */
export function slugify(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/, "");
}
