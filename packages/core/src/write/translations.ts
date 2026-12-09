/**
 * Translation tracking. Every write of a translatable field
 * records, per locale, the hash of the value it holds (`value_hash`), never the value. The event's
 * default locale is the source. A value written in another locale while the source locale holds a
 * value is a translation of it: it records the source locale and the source value's hash at that
 * moment (`source_locale`, `source_hash`). A translation is outdated when the source locale's
 * current `value_hash` differs from the `source_hash` it recorded.
 *
 * Only locales whose value changed are written, so rewriting a document without touching its
 * French text does not mark the French text as translated from the new English one. A locale
 * removed from a value loses its row. Media belongs to the organization and has no source locale:
 * its values are all recorded as originals.
 */
import type { Tx } from "@openodeon/db";
import { canonicalJson } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { translationOrigin, type CallerContext } from "../access/context.ts";
import { valueHash } from "./hash.ts";

/** Translatable values by field: `{ field: { locale: value } }`. A missing field holds nothing. */
export type TranslatableValues = Record<string, Record<string, unknown> | undefined>;

export interface TranslationWrite {
  /** Snake case entity name, as in translation_state and the audit log (`session`). */
  entityType: string;
  entityId: string;
  /** The owning event, null for media. */
  eventId: string | null;
  /** The event's default locale, null where there is none (media). */
  sourceLocale: string | null;
  /** Values of the fields this write covers, before it (null for a new entity). */
  before: TranslatableValues | null;
  /** Values of the same fields after it. */
  after: TranslatableValues;
}

interface StateRow {
  field: string;
  locale: string;
  value_hash: string;
  source_locale: string | null;
  source_hash: string | null;
}

/** The state rows a write produces, and the (field, locale) pairs it clears. Pure. */
export function translationChanges(w: Omit<TranslationWrite, "entityId" | "entityType">): {
  upserts: StateRow[];
  removed: { field: string; locale: string }[];
} {
  const upserts: StateRow[] = [];
  const removed: { field: string; locale: string }[] = [];
  const fields = new Set([...Object.keys(w.after), ...Object.keys(w.before ?? {})]);
  for (const field of [...fields].sort()) {
    const next = w.after[field] ?? {};
    const prev = w.before?.[field] ?? {};
    for (const locale of Object.keys(prev)) {
      if (next[locale] === undefined) removed.push({ field, locale });
    }
    const source =
      w.sourceLocale !== null && next[w.sourceLocale] !== undefined
        ? { locale: w.sourceLocale, hash: valueHash(next[w.sourceLocale]) }
        : null;
    for (const [locale, value] of Object.entries(next).sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (value === undefined) continue;
      const old = prev[locale];
      if (old !== undefined && canonicalJson(old) === canonicalJson(value)) continue;
      const isTranslation = source !== null && source.locale !== locale;
      upserts.push({
        field,
        locale,
        value_hash: valueHash(value),
        source_locale: isTranslation ? source.locale : null,
        source_hash: isTranslation ? source.hash : null,
      });
    }
  }
  return { upserts, removed };
}

/** Writes the state rows of one write, in the caller's transaction (withOrg). */
export async function trackTranslations(
  tx: Tx,
  ctx: CallerContext,
  w: TranslationWrite,
): Promise<void> {
  const { upserts, removed } = translationChanges(w);
  if (removed.length) {
    await tx.execute(sql`
      DELETE FROM translation_state ts
      USING jsonb_to_recordset(${JSON.stringify(removed)}::jsonb) AS r(field text, locale text)
      WHERE ts.org_id = ${ctx.orgId} AND ts.entity_type = ${w.entityType}
        AND ts.entity_id = ${w.entityId} AND ts.field = r.field AND ts.locale = r.locale`);
  }
  if (upserts.length) {
    await tx.execute(sql`
      INSERT INTO translation_state (org_id, event_id, entity_type, entity_id, field, locale,
        value_hash, source_locale, source_hash, origin, updated_by, updated_at)
      SELECT ${ctx.orgId}, ${w.eventId}::uuid, ${w.entityType}, ${w.entityId}::uuid, r.field,
        r.locale, r.value_hash, r.source_locale, r.source_hash, ${translationOrigin(ctx)},
        ${ctx.userId}, now()
      FROM jsonb_to_recordset(${JSON.stringify(upserts)}::jsonb)
        AS r(field text, locale text, value_hash text, source_locale text, source_hash text)
      ON CONFLICT (org_id, entity_type, entity_id, field, locale) DO UPDATE SET
        event_id = EXCLUDED.event_id, value_hash = EXCLUDED.value_hash,
        source_locale = EXCLUDED.source_locale, source_hash = EXCLUDED.source_hash,
        origin = EXCLUDED.origin, updated_by = EXCLUDED.updated_by, updated_at = now()`);
  }
}

/**
 * Whether going from `before` to `after` changes only translatable values in locales other than
 * the source: what a translator may write. With no source locale (media), every locale counts.
 */
export function onlyTranslations(
  before: Record<string, unknown>,
  after: Record<string, unknown>,
  translatable: readonly string[],
  sourceLocale: string | null,
): boolean {
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const k of keys) {
    const a = before[k];
    const b = after[k];
    if (canonicalJson(a ?? null) === canonicalJson(b ?? null)) continue;
    if (!translatable.includes(k)) return false;
    if (sourceLocale === null) continue;
    const src = (m: unknown) => (m as Record<string, unknown> | undefined)?.[sourceLocale] ?? null;
    if (canonicalJson(src(a)) !== canonicalJson(src(b))) return false;
  }
  return true;
}
