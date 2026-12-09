/**
 * The glossary: terms an organization keeps as they are in some
 * locales, or translates a fixed way. One glossary per organization, for all its events.
 *
 * `glossary_terms` has no source-locale column, so a term matches in a text of any locale:
 * the least committal reading, since a term is mostly a name (an artist, a stage, a sponsor) that
 * reads the same everywhere. Matching is case-insensitive, on Unicode NFC text, and respects word
 * boundaries: a term matches only where it is not inside a longer word (letters, digits, marks or
 * `_` on either side). Scripts written without spaces (Han, Hiragana, Katakana, Thai, ...) have no
 * word boundary, so a term edge in one of them matches anywhere.
 */
import type { Db, Tx } from "@openodeon/db";
import { localeTag, uuid } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { pgErrorCode, ServiceError } from "../errors.ts";
import { pgArray } from "../resources/store.ts";
import { runRead, runWrite } from "../write/path.ts";
import { diffSummary } from "../write/summary.ts";

export const TERM_MAX = 200;
export const NOTE_MAX = 2000;
const GLOSSARY_LIMIT_MAX = 500;

export const glossaryTermSchema = z.object({
  id: uuid,
  term: z.string(),
  keepLocales: z.array(z.string()).describe("Locales that keep the term as it is"),
  translations: z.record(z.string(), z.string()).describe("Fixed translation per locale"),
  note: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type GlossaryTerm = z.infer<typeof glossaryTermSchema>;

const termText = z
  .string()
  .trim()
  .min(1)
  .max(TERM_MAX)
  .refine((t) => ![...t].some((c) => c.charCodeAt(0) < 0x20));

const rules = {
  keepLocales: z.array(localeTag).max(100),
  translations: z.record(localeTag, z.string().trim().min(1).max(TERM_MAX)),
  note: z.string().max(NOTE_MAX).nullable(),
};

export const glossaryCreateSchema = z
  .object({
    term: termText,
    keepLocales: rules.keepLocales.optional(),
    translations: rules.translations.optional(),
    note: rules.note.optional(),
  })
  .strict();

export const glossaryUpdateSchema = z
  .object({
    term: termText.optional(),
    keepLocales: rules.keepLocales.optional(),
    translations: rules.translations.optional(),
    note: rules.note.optional(),
  })
  .strict();

export const glossaryListSchema = z.object({
  cursor: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(GLOSSARY_LIMIT_MAX).optional(),
});

export const glossaryPageSchema = z.object({
  items: z.array(glossaryTermSchema),
  nextCursor: z.string().nullable(),
});

/** A glossary term as it applies to one target locale. */
export const glossaryHitSchema = z.object({
  id: uuid,
  term: z.string(),
  rule: z
    .enum(["keep", "translate", "none"])
    .describe("`keep`: leave the term as it is; `translate`: use `translation`; `none`: no rule"),
  translation: z.string().optional(),
  note: z.string().optional(),
});
export type GlossaryHit = z.infer<typeof glossaryHitSchema>;

export const glossaryMatchSchema = z.object({
  text: z.string().max(70_000),
  locale: localeTag.optional().describe("Target locale the rules are given for"),
});

// Matching

const NO_SPACE_SCRIPTS =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}\p{Script=Lao}\p{Script=Khmer}\p{Script=Myanmar}\p{Script=Tibetan}]/u;
const WORD = "[\\p{L}\\p{N}\\p{M}_]";

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const cache = new Map<string, RegExp>();

/** The regular expression matching `term` in a text (both NFC). */
export function termPattern(term: string): RegExp {
  const t = term.normalize("NFC");
  let re = cache.get(t);
  if (!re) {
    const chars = [...t];
    const before = NO_SPACE_SCRIPTS.test(chars[0] ?? "") ? "" : `(?<!${WORD})`;
    const after = NO_SPACE_SCRIPTS.test(chars.at(-1) ?? "") ? "" : `(?!${WORD})`;
    re = new RegExp(`${before}${escapeRe(t)}${after}`, "iu");
    if (cache.size > 5000) cache.clear();
    cache.set(t, re);
  }
  return re;
}

/** The terms that occur in `text`, in the order given. */
export function matchTerms<T extends { term: string }>(text: string, terms: readonly T[]): T[] {
  if (!text) return [];
  const t = text.normalize("NFC");
  return terms.filter((g) => termPattern(g.term).test(t));
}

/** A term as a rule for `locale`. */
export function glossaryHit(term: GlossaryTerm, locale: string | undefined): GlossaryHit {
  const hit: GlossaryHit = { id: term.id, term: term.term, rule: "none" };
  if (locale !== undefined && term.keepLocales.includes(locale)) hit.rule = "keep";
  else if (locale !== undefined && term.translations[locale] !== undefined) {
    hit.rule = "translate";
    hit.translation = term.translations[locale];
  }
  if (term.note) hit.note = term.note;
  return hit;
}

// Storage

type Row = {
  id: string;
  term: string;
  keep_locales: string[];
  translations: Record<string, string>;
  note: string | null;
  created_at: string;
  updated_at: string;
};

const COLUMNS = sql.raw(`id, term, keep_locales, translations, note,
  to_char(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at,
  to_char(updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS updated_at`);

const termOf = (r: Row): GlossaryTerm => ({
  id: r.id,
  term: r.term,
  keepLocales: r.keep_locales,
  translations: r.translations,
  note: r.note,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** Every term of the caller's organization, by term. */
export async function allTerms(tx: Tx, limit = 10_000): Promise<GlossaryTerm[]> {
  const rows = (
    await tx.execute(sql`SELECT ${COLUMNS} FROM glossary_terms ORDER BY term, id LIMIT ${limit}`)
  ).rows as Row[];
  return rows.map(termOf);
}

function checkRules(keep: string[], translations: Record<string, string>) {
  const both = keep.find((l) => Object.hasOwn(translations, l));
  if (both) throw new ServiceError("locale_in_both", 400, { field: "keepLocales" });
}

function mapTermError(err: unknown): never {
  if (pgErrorCode(err) === "23505") throw new ServiceError("term_taken", 409, { field: "term" });
  throw err;
}

const invalid = (err: z.ZodError) => {
  const path = err.issues[0]?.path ?? [];
  return new ServiceError("invalid_body", 400, path.length ? { field: path.join(".") } : {});
};

const decodeCursor = (c: string): [string, string] => {
  try {
    const v = JSON.parse(Buffer.from(c, "base64url").toString("utf8")) as unknown;
    if (Array.isArray(v) && typeof v[0] === "string" && uuid.safeParse(v[1]).success) {
      return v as [string, string];
    }
  } catch {
    // fall through
  }
  throw new ServiceError("invalid_cursor", 400);
};

export interface GlossaryService {
  list(
    ctx: CallerContext,
    q?: z.input<typeof glossaryListSchema>,
  ): Promise<z.infer<typeof glossaryPageSchema>>;
  get(ctx: CallerContext, id: string): Promise<GlossaryTerm>;
  create(ctx: CallerContext, input: unknown): Promise<GlossaryTerm>;
  update(ctx: CallerContext, id: string, patch: unknown): Promise<GlossaryTerm>;
  delete(ctx: CallerContext, id: string): Promise<void>;
  match(ctx: CallerContext, input: unknown): Promise<{ items: GlossaryHit[] }>;
}

/**
 * Glossary terms: anyone who reads content reads them, `translations:write` writes them. Writes
 * are audited (`glossary.create`, `glossary.update`, `glossary.delete`).
 */
export function createGlossaryService(db: Db): GlossaryService {
  async function load(tx: Tx, id: string, lock = false): Promise<GlossaryTerm | undefined> {
    if (!uuid.safeParse(id).success) return undefined;
    const rows = (
      await tx.execute(
        sql`SELECT ${COLUMNS} FROM glossary_terms WHERE id = ${id} ${lock ? sql`FOR UPDATE` : sql``}`,
      )
    ).rows as Row[];
    return rows[0] ? termOf(rows[0]) : undefined;
  }

  return {
    async list(ctx, q = {}) {
      const parsed = glossaryListSchema.safeParse(q);
      if (!parsed.success) throw invalid(parsed.error);
      const limit = parsed.data.limit ?? 100;
      const after = parsed.data.cursor ? decodeCursor(parsed.data.cursor) : null;
      return runRead(db, ctx, async (tx) => {
        const rows = (
          await tx.execute(sql`SELECT ${COLUMNS} FROM glossary_terms
            ${after ? sql`WHERE (term, id) > (${after[0]}, ${after[1]}::uuid)` : sql``}
            ORDER BY term, id LIMIT ${limit + 1}`)
        ).rows as Row[];
        const page = rows.slice(0, limit);
        const last = page.at(-1);
        return {
          items: page.map(termOf),
          nextCursor:
            rows.length > limit && last
              ? Buffer.from(JSON.stringify([last.term, last.id])).toString("base64url")
              : null,
        };
      });
    },

    async get(ctx, id) {
      return runRead(db, ctx, async (tx) => {
        const t = await load(tx, id);
        if (!t) throw new ServiceError("not_found", 404);
        return t;
      });
    },

    async create(ctx, input) {
      const parsed = glossaryCreateSchema.safeParse(input);
      if (!parsed.success) throw invalid(parsed.error);
      const d = parsed.data;
      const keep = [...new Set(d.keepLocales ?? [])];
      const translations = d.translations ?? {};
      checkRules(keep, translations);
      return runWrite(db, ctx, "translations:write", async (w) => {
        const rows = (
          await w.tx
            .execute(
              sql`INSERT INTO glossary_terms (org_id, term, keep_locales, translations, note)
                VALUES (${ctx.orgId}, ${d.term.normalize("NFC")}, ${pgArray(keep)}::text[],
                  ${JSON.stringify(translations)}::jsonb, ${d.note ?? null})
                RETURNING ${COLUMNS}`,
            )
            .catch(mapTermError)
        ).rows as Row[];
        const term = termOf(rows[0]!);
        w.audit({
          action: "glossary.create",
          entityType: "glossary_term",
          entityId: term.id,
          summary: { changes: diffSummary(null, term, ["createdAt", "updatedAt", "id"]) },
        });
        return term;
      });
    },

    async update(ctx, id, patch) {
      const parsed = glossaryUpdateSchema.safeParse(patch);
      if (!parsed.success) throw invalid(parsed.error);
      const d = parsed.data;
      return runWrite(db, ctx, "translations:write", async (w) => {
        const cur = await load(w.tx, id, true);
        if (!cur) throw new ServiceError("not_found", 404);
        const next = {
          term: d.term !== undefined ? d.term.normalize("NFC") : cur.term,
          keepLocales: d.keepLocales !== undefined ? [...new Set(d.keepLocales)] : cur.keepLocales,
          translations: d.translations ?? cur.translations,
          note: d.note !== undefined ? d.note : cur.note,
        };
        checkRules(next.keepLocales, next.translations);
        const rows = (
          await w.tx
            .execute(
              sql`UPDATE glossary_terms SET term = ${next.term},
                keep_locales = ${pgArray(next.keepLocales)}::text[],
                translations = ${JSON.stringify(next.translations)}::jsonb, note = ${next.note},
                updated_at = greatest(clock_timestamp(), updated_at + interval '1 microsecond')
              WHERE id = ${id} RETURNING ${COLUMNS}`,
            )
            .catch(mapTermError)
        ).rows as Row[];
        const term = termOf(rows[0]!);
        w.audit({
          action: "glossary.update",
          entityType: "glossary_term",
          entityId: id,
          summary: { changes: diffSummary(cur, term, ["createdAt", "updatedAt", "id"]) },
        });
        return term;
      });
    },

    async delete(ctx, id) {
      await runWrite(db, ctx, "translations:write", async (w) => {
        const cur = await load(w.tx, id, true);
        if (!cur) throw new ServiceError("not_found", 404);
        await w.tx.execute(sql`DELETE FROM glossary_terms WHERE id = ${id}`);
        w.audit({
          action: "glossary.delete",
          entityType: "glossary_term",
          entityId: id,
          summary: { term: cur.term },
        });
      });
    },

    async match(ctx, input) {
      const parsed = glossaryMatchSchema.safeParse(input);
      if (!parsed.success) throw invalid(parsed.error);
      const { text, locale } = parsed.data;
      return runRead(db, ctx, async (tx) => ({
        items: matchTerms(text, await allTerms(tx)).map((t) => glossaryHit(t, locale)),
      }));
    },
  };
}
