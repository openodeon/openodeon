/**
 * Interface string overrides: an organizer's
 * own text for a `site` or `app` message, per event and locale. They travel in the layout snapshot;
 * `stringOverridesFor` is what the snapshot (a later change) reads.
 *
 * An override is checked against the catalogs of `@openodeon/i18n`: the message id must exist in the
 * catalog (`unknown_message`), the text must be a valid ICU message (`invalid_message`), and it must
 * use exactly the placeholders of the English message (`placeholder_mismatch`), so a template never
 * loses a value or asks for one the code does not pass.
 *
 * Writing needs `translations:write`, and the locale must be one of the event's locales. Overriding
 * the event's default locale also needs `content:write`, by the same rule as content: a translator
 * writes every locale but the source. The catalog's product (`site` or `app`) must be on for the
 * event.
 */
import type { Db, Tx } from "@openodeon/db";
import { localeTag, uuid } from "@openodeon/schema";
import { compiledMessages, localeChain } from "@openodeon/i18n";
import { parse, type Token } from "@messageformat/parser";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { ServiceError } from "../errors.ts";
import { isoSql } from "../time.ts";
import { requirePermission } from "../access/permissions.ts";
import { assertProduct } from "../products/index.ts";
import { pgArray } from "../resources/store.ts";
import { runRead, runWrite } from "../write/path.ts";
import { loadEvent } from "./view.ts";

export const OVERRIDE_CATALOGS = ["site", "app"] as const;
export type OverrideCatalog = (typeof OVERRIDE_CATALOGS)[number];
export const OVERRIDE_MAX = 4000;

export const overrideSchema = z
  .object({
    eventId: uuid,
    catalog: z.enum(OVERRIDE_CATALOGS),
    locale: z.string(),
    messageId: z.string(),
    value: z.string().describe("ICU message"),
    updatedAt: z.string(),
  })
  .meta({ id: "StringOverride" });
export type StringOverride = z.infer<typeof overrideSchema>;

export const overrideKeySchema = z.object({
  event: uuid,
  catalog: z.enum(OVERRIDE_CATALOGS),
  locale: localeTag,
  messageId: z.string().max(200),
});

export const overrideListSchema = z.object({
  event: uuid,
  catalog: z.enum(OVERRIDE_CATALOGS).optional(),
  locale: localeTag.optional(),
});

export const overrideValueSchema = z.object({
  value: z.string().min(1).max(OVERRIDE_MAX),
});

export const messagesQuerySchema = z.object({
  catalog: z.enum(OVERRIDE_CATALOGS),
  locale: localeTag.optional().describe("Also give the catalog's text in this locale"),
  event: uuid.optional().describe("Also give this event's override in `locale`"),
});

export const catalogMessageSchema = z.object({
  id: z.string(),
  source: z.string().describe("The English message (ICU)"),
  placeholders: z.array(z.string()),
  translation: z.string().nullable().describe("The catalog's message in `locale`, if any"),
  override: z.string().nullable().describe("The event's override in `locale`, if any"),
});

// Messages and placeholders

type Compiled = unknown;

/** Placeholder names of a compiled (Lingui) message. */
function compiledArgs(m: Compiled, out = new Set<string>()): Set<string> {
  if (!Array.isArray(m)) return out;
  for (const token of m) {
    if (!Array.isArray(token) || typeof token[0] !== "string") continue;
    out.add(token[0]);
    const opts = token[2];
    if (opts && typeof opts === "object") {
      for (const v of Object.values(opts as Record<string, Compiled>)) compiledArgs(v, out);
    }
  }
  return out;
}

function tokenArgs(tokens: Token[], out = new Set<string>()): Set<string> {
  for (const t of tokens) {
    if (t.type === "argument" || t.type === "function") out.add(t.arg);
    if (t.type === "plural" || t.type === "select" || t.type === "selectordinal") {
      out.add(t.arg);
      for (const c of t.cases) tokenArgs(c.tokens, out);
    }
  }
  return out;
}

/** A compiled message written back as ICU text (a literal apostrophe is written `''`). */
function printCompiled(m: Compiled): string {
  if (typeof m === "string") return m;
  if (!Array.isArray(m)) return "";
  return m
    .map((token) => {
      if (typeof token === "string") {
        return token.replace(/'/g, "''").replace(/[{}#|]/g, (c) => `'${c}'`);
      }
      if (!Array.isArray(token)) return "";
      const [name, type, opts] = token as [string, string?, unknown?];
      if (type === undefined) return `{${name}}`;
      if (typeof opts === "string" || opts === undefined) {
        return `{${name}, ${type}${opts ? `, ${opts}` : ""}}`;
      }
      const cases = Object.entries(opts as Record<string, Compiled>)
        .map(([k, v]) => `${k} {${printCompiled(v)}}`)
        .join(" ");
      return `{${name}, ${type}, ${cases}}`;
    })
    .join("");
}

/**
 * Messages no organizer overrides: the "Built with openodeon" attribution, which only the
 * operator's white-label switch takes off. They read as unknown here.
 */
export const FIXED_MESSAGES: ReadonlySet<string> = new Set(["site.attribution"]);

/** Why `value` cannot override `messageId` in `catalog`, or null when it can. */
export function overrideProblem(
  catalog: OverrideCatalog,
  messageId: string,
  value: string,
): "unknown_message" | "invalid_message" | "placeholder_mismatch" | null {
  const source = compiledMessages(catalog, "en")?.[messageId];
  if (FIXED_MESSAGES.has(messageId)) return "unknown_message";
  if (source === undefined || !Object.hasOwn(compiledMessages(catalog, "en")!, messageId)) {
    return "unknown_message";
  }
  let tokens: Token[];
  try {
    tokens = parse(value);
  } catch {
    return "invalid_message";
  }
  const want = compiledArgs(source);
  const got = tokenArgs(tokens);
  if (want.size !== got.size || [...want].some((a) => !got.has(a))) return "placeholder_mismatch";
  return null;
}

// Storage

type Row = {
  event_id: string;
  catalog: OverrideCatalog;
  locale: string;
  message_id: string;
  value: string;
  updated_at: string;
};

const COLUMNS = sql`event_id, catalog, locale, message_id, value,
  ${isoSql("updated_at")} AS updated_at`;

const overrideOf = (r: Row): StringOverride => ({
  eventId: r.event_id,
  catalog: r.catalog,
  locale: r.locale,
  messageId: r.message_id,
  value: r.value,
  updatedAt: r.updated_at,
});

/**
 * The overrides of an event for one catalog and locale, as `createI18n` takes them: the locale's
 * own overrides win over those of its less specific tags (`fr-CA` over `fr`). The default locale's
 * overrides do not apply to other locales. Call it in a transaction scoped to the event's
 * organization.
 */
export async function stringOverridesFor(
  tx: Tx,
  q: { eventId: string; catalog: OverrideCatalog; locale: string },
): Promise<Record<string, string>> {
  const chain = localeChain(q.locale).filter((l) => q.locale === l || q.locale.startsWith(`${l}-`));
  const rows = (
    await tx.execute(sql`SELECT locale, message_id, value FROM string_overrides
      WHERE event_id = ${q.eventId} AND catalog = ${q.catalog}
        AND locale = ANY(${pgArray(chain)}::text[])`)
  ).rows as { locale: string; message_id: string; value: string }[];
  const out: Record<string, string> = {};
  for (const locale of chain.toReversed()) {
    for (const r of rows) {
      if (r.locale === locale && !FIXED_MESSAGES.has(r.message_id)) out[r.message_id] = r.value;
    }
  }
  return out;
}

const invalid = (err: z.ZodError) => {
  const path = err.issues[0]?.path ?? [];
  return new ServiceError("invalid_body", 400, path.length ? { field: path.join(".") } : {});
};

export interface StringOverrideService {
  list(ctx: CallerContext, q: unknown): Promise<{ items: StringOverride[]; nextCursor: null }>;
  get(ctx: CallerContext, key: unknown): Promise<StringOverride>;
  set(ctx: CallerContext, key: unknown, body: unknown): Promise<StringOverride>;
  delete(ctx: CallerContext, key: unknown): Promise<void>;
  messages(
    ctx: CallerContext,
    q: unknown,
  ): Promise<{ items: z.infer<typeof catalogMessageSchema>[]; nextCursor: null }>;
}

export function createStringOverrideService(db: Db): StringOverrideService {
  function keyOf(raw: unknown) {
    const k = overrideKeySchema.safeParse(raw);
    if (!k.success) throw invalid(k.error);
    return k.data;
  }

  async function writable(
    w: { tx: Tx; require(p: "content:write"): void },
    key: z.infer<typeof overrideKeySchema>,
  ) {
    const event = await loadEvent(w.tx, key.event);
    if (!event.enabledLocales.includes(key.locale)) {
      throw new ServiceError("locale_not_enabled", 400, { field: "locale" });
    }
    if (key.locale === event.defaultLocale) w.require("content:write");
    await assertProduct(w.tx, key.event, key.catalog);
  }

  return {
    async list(ctx, q) {
      const p = overrideListSchema.safeParse(q);
      if (!p.success) throw invalid(p.error);
      return runRead(db, ctx, async (tx) => {
        await loadEvent(tx, p.data.event);
        const rows = (
          await tx.execute(sql`SELECT ${COLUMNS} FROM string_overrides
            WHERE event_id = ${p.data.event}
              ${p.data.catalog ? sql`AND catalog = ${p.data.catalog}` : sql``}
              ${p.data.locale ? sql`AND locale = ${p.data.locale}` : sql``}
            ORDER BY catalog, locale, message_id`)
        ).rows as Row[];
        return { items: rows.map(overrideOf), nextCursor: null };
      });
    },

    async get(ctx, raw) {
      const key = keyOf(raw);
      return runRead(db, ctx, async (tx) => {
        await loadEvent(tx, key.event);
        const [row] = (
          await tx.execute(sql`SELECT ${COLUMNS} FROM string_overrides
            WHERE event_id = ${key.event} AND catalog = ${key.catalog}
              AND locale = ${key.locale} AND message_id = ${key.messageId}`)
        ).rows as Row[];
        if (!row) throw new ServiceError("not_found", 404);
        return overrideOf(row);
      });
    },

    async set(ctx, raw, body) {
      const key = keyOf(raw);
      const b = overrideValueSchema.safeParse(body);
      if (!b.success) throw invalid(b.error);
      const problem = overrideProblem(key.catalog, key.messageId, b.data.value);
      if (problem) {
        throw new ServiceError(problem, problem === "unknown_message" ? 404 : 400, {
          field: problem === "unknown_message" ? "messageId" : "value",
        });
      }
      return runWrite(db, ctx, "translations:write", async (w) => {
        await writable(w, key);
        const [before] = (
          await w.tx.execute(sql`SELECT value FROM string_overrides
            WHERE event_id = ${key.event} AND catalog = ${key.catalog}
              AND locale = ${key.locale} AND message_id = ${key.messageId} FOR UPDATE`)
        ).rows as { value: string }[];
        const [row] = (
          await w.tx.execute(sql`
            INSERT INTO string_overrides (org_id, event_id, catalog, locale, message_id, value,
              updated_by)
            VALUES (${ctx.orgId}, ${key.event}, ${key.catalog}, ${key.locale}, ${key.messageId},
              ${b.data.value}, ${ctx.userId})
            ON CONFLICT (org_id, event_id, catalog, locale, message_id) DO UPDATE SET
              value = EXCLUDED.value, updated_by = EXCLUDED.updated_by,
              updated_at = greatest(clock_timestamp(),
                string_overrides.updated_at + interval '1 microsecond')
            RETURNING ${COLUMNS}`)
        ).rows as Row[];
        if (before?.value !== b.data.value) {
          w.audit({
            action: "string_override.set",
            entityType: "event",
            entityId: key.event,
            summary: {
              catalog: key.catalog,
              locale: key.locale,
              messageId: key.messageId,
              changes: { value: { ...(before ? { from: before.value } : {}), to: b.data.value } },
            },
          });
        }
        return overrideOf(row!);
      });
    },

    async delete(ctx, raw) {
      const key = keyOf(raw);
      await runWrite(db, ctx, "translations:write", async (w) => {
        await writable(w, key);
        const r = await w.tx.execute(sql`DELETE FROM string_overrides
          WHERE event_id = ${key.event} AND catalog = ${key.catalog}
            AND locale = ${key.locale} AND message_id = ${key.messageId} RETURNING value`);
        if (!r.rows.length) throw new ServiceError("not_found", 404);
        w.audit({
          action: "string_override.delete",
          entityType: "event",
          entityId: key.event,
          summary: { catalog: key.catalog, locale: key.locale, messageId: key.messageId },
        });
      });
    },

    async messages(ctx, q) {
      const p = messagesQuerySchema.safeParse(q);
      if (!p.success) throw invalid(p.error);
      const { catalog, locale, event } = p.data;
      const overrides =
        event && locale
          ? await runRead(db, ctx, async (tx) => {
              await loadEvent(tx, event);
              const rows = (
                await tx.execute(sql`SELECT message_id, value FROM string_overrides
                  WHERE event_id = ${event} AND catalog = ${catalog} AND locale = ${locale}`)
              ).rows as { message_id: string; value: string }[];
              return new Map(rows.map((r) => [r.message_id, r.value]));
            })
          : (requirePermission(ctx, "content:read"), new Map<string, string>());
      const en = compiledMessages(catalog, "en") ?? {};
      const local = locale ? compiledMessages(catalog, locale) : undefined;
      return {
        items: Object.keys(en)
          .filter((id) => !FIXED_MESSAGES.has(id))
          .sort()
          .map((id) => ({
            id,
            source: printCompiled(en[id]),
            placeholders: [...compiledArgs(en[id])].sort(),
            translation: local && local[id] !== undefined ? printCompiled(local[id]) : null,
            override: overrides.get(id) ?? null,
          })),
        nextCursor: null,
      };
    },
  };
}
