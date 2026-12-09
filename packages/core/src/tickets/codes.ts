/**
 * Codes (F1 to F3): an edition's discount and unlock codes. The resource `codes` is private
 * (`codes:write` reads and writes it, which no token holds), in no feed and no MCP tool; which
 * tickets of an order take a code is `applyCode` of `@openodeon/schema`.
 *
 * Uses. A code's `used` counts the tickets that hold it now: those of held and pending orders and
 * the sold tickets whose stock was not given back, test orders aside. It moves with stock, in the
 * same transactions and the same lock order (B2: pools by id, then codes by id, then pass
 * tickets): a hold takes its uses with one conditional update after its stock
 * (`takeCodeUses`), and every guarded transition that gives stock back gives the uses back
 * (`releaseCodeUses`): an order leaving `held` or `pending`, a ticket's `stock_released` turning
 * true. A hold that replaces another locks the old order's codes with the new one's, gives the
 * old uses back, then takes the new ones, so a single-use code carries over.
 *
 * For staff, besides the resource: generating many codes alike (`generate`), the codes as CSV
 * (`exportCsv`) and the usage by tag (`report`). For buyers: what a code does now (`checkCode`).
 */
import { randomInt } from "node:crypto";
import type { Db, Tx } from "@openodeon/db";
import {
  applyDiscount,
  codeCovers,
  codeDiscount,
  codesGenerateSchema,
  editionTypeAvailability,
  GENERATED_CODE_ALPHABET,
  GENERATED_CODE_LENGTH,
  normalizeCode,
  poolsOf,
  sessionAvailabilityAt,
  sessionSales,
  uuid,
  type CodeCheck,
  type CodeReport,
  type CodeTerms,
  type SessionTicketOverride,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import { ServiceError } from "../errors.ts";
import type { ListFilterSpec, ResourceHooks } from "../resources/define.ts";
import type { Services } from "../resources/index.ts";
import { pgArray } from "../resources/store.ts";
import { isoSql, trimInstant } from "../time.ts";
import { writeCsv } from "../translation/csv.ts";
import { auditIn, runRead, runWrite } from "../write/path.ts";
import {
  editionPools,
  editionTypes,
  priceListRows,
  saleEdition,
  sessionTimes,
  withSaleEnd,
} from "./derive.ts";

// ---------------------------------------------------------------------------------------------
// Rows and uses

/** A code as orders read it. */
export interface CodeRow {
  id: string;
  code: string;
  effect: CodeTerms["effect"];
  value: number | null;
  applies_to: CodeTerms["appliesTo"];
  ticket_type_ids: string[];
  allocation_id: string | null;
  session_id: string | null;
  max_uses: number | null;
  max_per_order: number | null;
  valid_from: string | null;
  valid_until: string | null;
  used: number;
}

const CODE_COLUMNS = sql`id, code, effect, value, applies_to,
  to_jsonb(ticket_type_ids) AS ticket_type_ids, allocation_id, session_id, max_uses,
  max_per_order, ${isoSql("valid_from")} AS valid_from, ${isoSql("valid_until")} AS valid_until,
  used`;

/** What `applyCode` reads of a code row. */
export function codeTerms(r: CodeRow): CodeTerms {
  return {
    effect: r.effect,
    ...(r.value !== null ? { value: r.value } : {}),
    appliesTo: r.applies_to,
    ...(r.ticket_type_ids.length ? { ticketTypeIds: r.ticket_type_ids } : {}),
    ...(r.allocation_id ? { allocationId: r.allocation_id } : {}),
    ...(r.session_id ? { sessionId: r.session_id } : {}),
    ...(r.max_per_order !== null ? { maxPerOrder: r.max_per_order } : {}),
  };
}

/** How many uses `r` has left; null for no limit. */
export const usesLeft = (r: Pick<CodeRow, "max_uses" | "used">): number | null =>
  r.max_uses === null ? null : Math.max(0, r.max_uses - r.used);

/**
 * The live code `text` of the edition within its window at `now`; null for anything else. Read
 * without a lock: whether a use is left is read again under the code's lock, after a replaced
 * hold gave its own back.
 */
export async function usableCode(
  tx: Tx,
  editionId: string,
  text: string,
  now: number,
): Promise<CodeRow | null> {
  const code = normalizeCode(text);
  if (!code || code.length > 40) return null;
  const [r] = (
    await tx.execute(sql`SELECT ${CODE_COLUMNS} FROM codes
      WHERE edition_id = ${editionId} AND code = ${code} AND deleted_at IS NULL`)
  ).rows as unknown as CodeRow[];
  if (!r) return null;
  if (r.valid_from && Date.parse(r.valid_from) > now) return null;
  if (r.valid_until && Date.parse(r.valid_until) <= now) return null;
  return { ...r, value: r.value === null ? null : Number(r.value) };
}

/** Locks codes `ids` in the global lock order (after pools, B2) and answers their counters. */
export async function lockCodes(
  tx: Tx,
  ids: Iterable<string>,
): Promise<Map<string, { used: number; max_uses: number | null }>> {
  const list = [...new Set(ids)].sort();
  if (!list.length) return new Map();
  const rows = (
    await tx.execute(sql`SELECT id, used, max_uses FROM codes
      WHERE id = ANY(${pgArray(list)}::uuid[]) ORDER BY id FOR UPDATE`)
  ).rows as { id: string; used: number; max_uses: number | null }[];
  return new Map(rows.map((r) => [r.id, { used: r.used, max_uses: r.max_uses }]));
}

/**
 * Takes `n` uses of code `id`, within its `max_uses` unless `force` (money already taken for a
 * lapsed order, B5). Answers whether it did.
 */
export async function takeCodeUses(tx: Tx, id: string, n: number, force = false): Promise<boolean> {
  if (n <= 0) return true;
  const r = await tx.execute(sql`UPDATE codes SET used = used + ${n}
    WHERE id = ${id} AND (${force} OR max_uses IS NULL OR used + ${n} <= max_uses)`);
  return (r.rowCount ?? 0) > 0;
}

/**
 * Gives uses back, by code, in lock order. Only after a guarded transition in the same
 * transaction: never twice for the same tickets.
 */
export async function releaseCodeUses(tx: Tx, uses: ReadonlyMap<string, number>): Promise<void> {
  for (const id of [...uses.keys()].sort()) {
    const n = uses.get(id)!;
    if (n > 0) await tx.execute(sql`UPDATE codes SET used = used - ${n} WHERE id = ${id}`);
  }
}

/** The uses lines hold, by code. */
export function linesCodeUses(
  lines: readonly { code_id: string | null; quantity: number }[],
): Map<string, number> {
  const uses = new Map<string, number>();
  for (const l of lines) {
    if (l.code_id) uses.set(l.code_id, (uses.get(l.code_id) ?? 0) + l.quantity);
  }
  return uses;
}

// ---------------------------------------------------------------------------------------------
// The resource

/** The text of a code as it is stored: trimmed and upper case. */
export const codeNormalize: Readonly<Record<string, (value: unknown) => unknown>> = {
  code: (v) => (typeof v === "string" ? normalizeCode(v) : v),
};

export const codeFilters: Record<string, ListFilterSpec> = {
  tag: {
    type: "text",
    description: "Only the codes with this tag, exactly.",
    where: (v) => sql`t.tag = ${v}`,
  },
  code: {
    type: "text",
    description: "The code with this text, whatever its case: one item at most.",
    where: (v) => sql`t.code = ${normalizeCode(v)}`,
  },
  q: {
    type: "text",
    description: "The codes whose text holds this, whatever its case (at most 40 characters).",
    where: (v) => {
      const text = normalizeCode(v);
      if (text.length > 40) throw new ServiceError("invalid_query", 400, { field: "q" });
      return text ? sql`strpos(t.code, ${text}) > 0` : sql`true`;
    },
  },
};

async function refuseInUse(tx: Tx, query: ReturnType<typeof sql>): Promise<void> {
  if ((await tx.execute(query)).rows.length) throw new ServiceError("in_use", 409);
}

/**
 * `used` is the server's. A code's text is unique among the edition's live codes (409
 * `code_exists` on `code`). A code orders name is never removed for good.
 */
export const codeHooks: ResourceHooks = {
  select: sql`t.used AS _used`,
  read(row, doc) {
    doc.used = Number(row._used ?? 0);
  },
  async check({ w, op, owner, doc, prev }) {
    if (op === "delete") return;
    if (op === "update" && prev?.code === doc.code) return;
    const [taken] = (
      await w.tx.execute(sql`SELECT 1 FROM codes WHERE edition_id = ${owner.editionId}
        AND code = ${doc.code as string} AND deleted_at IS NULL AND id <> ${doc.id as string}`)
    ).rows;
    if (taken) throw new ServiceError("code_exists", 409, { field: "code" });
  },
  async purge({ w, doc }) {
    await refuseInUse(
      w.tx,
      sql`SELECT 1 FROM order_lines WHERE code_id = ${doc.id as string} LIMIT 1`,
    );
  },
};

// ---------------------------------------------------------------------------------------------
// Staff: generating, exporting, the usage report

/** A random code text: `{PREFIX}-{random}`, or the random part alone. */
export function generatedCode(prefix?: string): string {
  let out = "";
  for (let i = 0; i < GENERATED_CODE_LENGTH; i++) {
    out += GENERATED_CODE_ALPHABET[randomInt(GENERATED_CODE_ALPHABET.length)];
  }
  return prefix ? `${prefix.toUpperCase()}-${out}` : out;
}

export interface CodeService {
  /** Makes `count` codes alike but for their random text. Needs `codes:write`. */
  generate(ctx: CallerContext, input: unknown): Promise<{ created: number; codes: string[] }>;
  /** The edition's live codes as CSV, those of one tag when given. Needs `codes:write`. */
  exportCsv(ctx: CallerContext, editionId: unknown, tag?: string): Promise<string>;
  /** The edition's codes' usage by tag. Needs `codes:write`. */
  report(ctx: CallerContext, editionId: unknown): Promise<CodeReport>;
}

function parseGenerate(input: unknown): z.output<typeof codesGenerateSchema> {
  const r = codesGenerateSchema.safeParse(input ?? {});
  if (!r.success) {
    const field = r.error.issues[0]?.path.map(String).join(".");
    throw new ServiceError("invalid_body", 400, field ? { field } : {});
  }
  return r.data;
}

/** The live edition `id`, or 404 `edition_not_found`. */
async function edition(tx: Tx, id: unknown): Promise<string> {
  if (typeof id !== "string" || !uuid.safeParse(id).success) {
    throw new ServiceError("edition_not_found", 404);
  }
  const [r] = (
    await tx.execute(sql`SELECT id FROM editions WHERE id = ${id} AND deleted_at IS NULL`)
  ).rows as { id: string }[];
  if (!r) throw new ServiceError("edition_not_found", 404);
  return r.id;
}

/** A cell a spreadsheet would run as a formula gets a leading apostrophe, as forms' exports do. */
const csvCell = (v: string) => (/^[=+\-@\t\r]/.test(v) ? `'${v}` : v);

const CSV_HEADER = [
  "code",
  "effect",
  "value",
  "appliesTo",
  "maxUses",
  "maxPerOrder",
  "used",
  "validFrom",
  "validUntil",
  "tag",
];

export function createCodeService(deps: { db: Db; services: Services }): CodeService {
  const { db, services } = deps;
  return {
    async generate(ctx, input) {
      const a = parseGenerate(input);
      const { count, prefix, editionId, ...template } = a;
      return runWrite(db, ctx, "codes:write", async (w) => {
        // The first code goes through the resource, with its checks and its audit entry; the
        // others copy it.
        const first = await services.resource("codes").createWith(w, {
          ...template,
          maxUses: template.maxUses ?? 1,
          editionId,
          code: generatedCode(prefix),
        });
        const made = [first.code as string];
        for (let round = 0; made.length < count && round < 5; round++) {
          const texts = Array.from({ length: count - made.length }, () => generatedCode(prefix));
          const rows = (
            await w.tx.execute(sql`INSERT INTO codes (org_id, event_id, edition_id, code, effect,
                value, applies_to, ticket_type_ids, allocation_id, session_id, max_uses,
                max_per_order, valid_from, valid_until, tag, schema_version)
              SELECT f.org_id, f.event_id, f.edition_id, c.code, f.effect, f.value, f.applies_to,
                f.ticket_type_ids, f.allocation_id, f.session_id, f.max_uses, f.max_per_order,
                f.valid_from, f.valid_until, f.tag, f.schema_version
              FROM codes f, unnest(${pgArray(texts)}::text[]) AS c(code)
              WHERE f.id = ${first.id as string}
              ON CONFLICT (edition_id, code) WHERE deleted_at IS NULL DO NOTHING
              RETURNING code`)
          ).rows as { code: string }[];
          made.push(...rows.map((r) => r.code));
        }
        if (made.length < count) throw new ServiceError("code_space_exhausted", 409);
        w.audit({
          action: "code.generate",
          entityType: "edition",
          entityId: editionId,
          summary: {
            count,
            ...(prefix ? { prefix: prefix.toUpperCase() } : {}),
            ...(template.tag ? { tag: template.tag } : {}),
          },
        });
        return { created: made.length, codes: made };
      });
    },

    exportCsv(ctx, editionId, tag) {
      return runRead(
        db,
        ctx,
        async (tx) => {
          const id = await edition(tx, editionId);
          const rows = (
            await tx.execute(sql`SELECT code, effect, value, applies_to, max_uses, max_per_order,
                used, ${isoSql("valid_from")} AS valid_from,
                ${isoSql("valid_until")} AS valid_until, tag
              FROM codes WHERE edition_id = ${id} AND deleted_at IS NULL
                ${tag !== undefined ? sql`AND tag = ${tag}` : sql``}
              ORDER BY tag NULLS FIRST, code`)
          ).rows as Record<string, string | number | null>[];
          await auditIn(tx, ctx, {
            action: "code.export",
            entityType: "edition",
            entityId: id,
            summary: { count: rows.length, ...(tag !== undefined ? { tag } : {}) },
          });
          const cell = (v: string | number | null) =>
            v === null ? "" : typeof v === "number" ? String(v) : csvCell(v);
          return writeCsv(
            [
              CSV_HEADER,
              ...rows.map((r) => [
                cell(r.code!),
                cell(r.effect!),
                cell(r.value === null ? null : Number(r.value)),
                cell(r.applies_to!),
                cell(r.max_uses ?? null),
                cell(r.max_per_order ?? null),
                cell(Number(r.used)),
                cell(r.valid_from ? trimInstant(r.valid_from as string) : null),
                cell(r.valid_until ? trimInstant(r.valid_until as string) : null),
                cell(r.tag ?? null),
              ]),
            ],
            { bom: true },
          );
        },
        "codes:write",
      );
    },

    report(ctx, editionId) {
      return runRead(
        db,
        ctx,
        async (tx) => {
          const id = await edition(tx, editionId);
          const [settings] = (
            await tx.execute(sql`SELECT currency FROM ticket_settings
              WHERE edition_id = ${id} AND deleted_at IS NULL`)
          ).rows as { currency: string }[];
          const rows = (
            await tx.execute(sql`SELECT c.tag, count(*)::int AS codes,
                coalesce(sum(c.used), 0)::int AS used,
                coalesce(sum(h.n), 0)::int AS held,
                coalesce(sum(l.sold), 0)::int AS sold,
                coalesce(sum(l.discount), 0)::int AS discount
              FROM codes c
              LEFT JOIN (SELECT ol.code_id, sum(ol.quantity) AS n
                FROM order_lines ol JOIN orders o ON o.id = ol.order_id
                WHERE o.edition_id = ${id} AND o.state IN ('held', 'pending') AND NOT o.test
                  AND ol.code_id IS NOT NULL
                GROUP BY ol.code_id) h ON h.code_id = c.id
              LEFT JOIN (SELECT code_id,
                  sum(CASE kind WHEN 'sold' THEN 1 ELSE -1 END) AS sold, sum(discount) AS discount
                FROM ticket_ledger
                WHERE edition_id = ${id} AND NOT test AND code_id IS NOT NULL
                GROUP BY code_id) l ON l.code_id = c.id
              WHERE c.edition_id = ${id} AND c.deleted_at IS NULL
              GROUP BY c.tag ORDER BY c.tag NULLS FIRST`)
          ).rows as {
            tag: string | null;
            codes: number;
            used: number;
            held: number;
            sold: number;
            discount: number;
          }[];
          return { editionId: id, currency: settings?.currency ?? null, items: rows };
        },
        "codes:write",
      );
    },
  };
}

// ---------------------------------------------------------------------------------------------
// The buyer's check

interface TypeRow {
  id: string;
  name: Record<string, string>;
  description: Record<string, string>;
  kind: string;
  scope: string;
  days: string[];
  price: number;
  tax_rate: number | null;
  sale_from: string | null;
  sale_until: string | null;
  min_per_order: number | null;
  max_per_order: number | null;
  personalized: boolean | null;
  requires_code: boolean | null;
  hidden: boolean | null;
  position: number;
  status: string;
  published_at: string | null;
  schema_version: number;
  updated_at: string;
}

const pick = (map: Record<string, string>, locale: string, fallback: string): string => {
  const lang = locale.split("-")[0]!;
  return map[locale] || map[lang] || map[fallback] || Object.values(map).find(Boolean) || "";
};

/** A hidden type as the `ticket-types` feed would serve it, in `locale`. */
function typeItem(t: TypeRow, locale: string, fallback: string): Record<string, unknown> {
  const description = pick(t.description, locale, fallback);
  return {
    id: t.id,
    name: pick(t.name, locale, fallback),
    ...(description ? { description } : {}),
    kind: t.kind,
    scope: t.scope,
    ...(t.days.length ? { days: t.days } : {}),
    price: t.price,
    ...(t.tax_rate !== null ? { taxRate: t.tax_rate } : {}),
    ...(t.sale_from ? { saleFrom: trimInstant(t.sale_from) } : {}),
    ...(t.sale_until ? { saleUntil: trimInstant(t.sale_until) } : {}),
    ...(t.min_per_order !== null ? { minPerOrder: t.min_per_order } : {}),
    ...(t.max_per_order !== null ? { maxPerOrder: t.max_per_order } : {}),
    ...(t.personalized !== null ? { personalized: t.personalized } : {}),
    ...(t.requires_code !== null ? { requiresCode: t.requires_code } : {}),
    position: t.position,
    status: t.status,
    ...(t.published_at ? { publishedAt: trimInstant(t.published_at) } : {}),
    schemaVersion: t.schema_version,
    updatedAt: trimInstant(t.updated_at),
  };
}

/**
 * What `code` does now in the edition: each public type on sale it unlocks (hidden, or needing a
 * code) or makes cheaper, with its price with the code and its state, and the types it unlocks
 * (hidden, or needing a code) as items, which the cached checkout page does not hold. `{ valid: false }` for a code that does not take effect now, whatever the
 * reason. Runs in the edition's organization.
 */
export async function checkCode(
  tx: Tx,
  o: { editionId: string; text: string; locale: string; fallback: string; now: number },
): Promise<CodeCheck> {
  const invalid: CodeCheck = { valid: false, prices: [], unlocked: [] };
  const code = await usableCode(tx, o.editionId, o.text, o.now);
  if (!code || usesLeft(code) === 0) return invalid;
  const terms = codeTerms(code);
  const discount = codeDiscount(terms);
  const [settings] = (
    await tx.execute(sql`SELECT currency FROM ticket_settings
      WHERE edition_id = ${o.editionId} AND deleted_at IS NULL`)
  ).rows as { currency: string }[];
  if (!settings) return invalid;
  const live = new Set(
    (
      (
        await tx.execute(sql`SELECT id FROM ticket_types WHERE edition_id = ${o.editionId}
          AND deleted_at IS NULL AND status = 'published'
          AND (published_at IS NULL OR published_at <= now())`)
      ).rows as { id: string }[]
    ).map((r) => r.id),
  );
  const types = (await editionTypes(tx, o.editionId)).filter((t) => live.has(t.id));
  const pools = await editionPools(tx, o.editionId);
  const edition = (await saleEdition(tx, o.editionId))!;
  const prices: CodeCheck["prices"] = [];
  const unlocked = new Set<string>();
  const consider = (
    t: { id: string; hidden?: boolean; requiresCode?: boolean },
    listPrice: number,
    state: string,
    sessionId?: string,
  ) => {
    const locked = t.hidden === true || t.requiresCode === true;
    const line = {
      ticketTypeId: t.id,
      ...(sessionId ? { sessionId } : {}),
      pools: poolsOf(pools, t.id, sessionId).map((p) => p.id),
      locked,
    };
    if (!codeCovers(terms, line)) return;
    const price = applyDiscount(listPrice, discount);
    if (!locked && price === listPrice) return;
    // Neither a hidden type nor one that needs a code is on the cached checkout page.
    if (locked) unlocked.add(t.id);
    prices.push({
      ticketTypeId: t.id,
      ...(sessionId ? { sessionId } : {}),
      listPrice,
      price,
      discount: listPrice - price,
      state,
    });
  };
  for (const t of types) {
    if (t.scope !== "session") {
      consider(t, t.price, editionTypeAvailability(t, edition, pools, o.now));
    }
  }
  if (types.some((t) => t.scope === "session")) {
    const sales = (
      await tx.execute(sql`SELECT st.session_id, st.price_list_id, st.overrides
        FROM session_tickets st JOIN sessions s ON s.id = st.session_id
        WHERE st.edition_id = ${o.editionId} AND st.deleted_at IS NULL AND s.deleted_at IS NULL
          AND s.status = 'published' AND (s.published_at IS NULL OR s.published_at <= now())
          AND (coalesce(s.ends_at, s.starts_at) IS NULL
            OR coalesce(s.ends_at, s.starts_at) > ${new Date(o.now).toISOString()}::timestamptz)
          ${terms.appliesTo === "session" ? sql`AND st.session_id = ${terms.sessionId!}` : sql``}
        ORDER BY s.starts_at NULLS LAST, s.id`)
    ).rows as {
      session_id: string;
      price_list_id: string | null;
      overrides: SessionTicketOverride[] | null;
    }[];
    const lists = await priceListRows(tx, [
      ...new Set(sales.flatMap((r) => (r.price_list_id ? [r.price_list_id] : []))),
    ]);
    const times = await sessionTimes(
      tx,
      sales.map((r) => r.session_id),
    );
    const byId = new Map(types.map((t) => [t.id, t]));
    for (const r of sales) {
      const session = times.get(r.session_id)!;
      const sale = sessionSales({
        session,
        currency: settings.currency,
        ...(r.price_list_id && lists.has(r.price_list_id)
          ? { prices: lists.get(r.price_list_id)! }
          : {}),
        ...(r.overrides ? { overrides: r.overrides } : {}),
        types,
        pools,
      });
      const states = sessionAvailabilityAt(sale, session.cancelledAt !== undefined, o.now).types;
      for (const st of sale.types) {
        consider(byId.get(st.ticketTypeId)!, st.price, states[st.ticketTypeId]!, r.session_id);
      }
    }
  }
  const items = unlocked.size
    ? (
        (
          await tx.execute(sql`SELECT id, name, description, kind, scope, days, price, tax_rate,
              ${isoSql("sale_from")} AS sale_from, ${isoSql("sale_until")} AS sale_until,
              min_per_order, max_per_order, personalized, requires_code, hidden, position, status,
              ${isoSql("published_at")} AS published_at, schema_version,
              ${isoSql("updated_at")} AS updated_at
            FROM ticket_types WHERE id = ANY(${pgArray([...unlocked])}::uuid[])
            ORDER BY position, id`)
        ).rows as unknown as TypeRow[]
      ).map((t) => {
        const item = typeItem(t, o.locale, o.fallback);
        withSaleEnd(item, edition);
        return item;
      })
    : [];
  return {
    valid: true,
    code: code.code,
    effect: code.effect,
    ...(code.value !== null ? { value: code.value } : {}),
    ...(code.max_per_order !== null ? { maxPerOrder: code.max_per_order } : {}),
    ...(code.valid_until ? { validUntil: trimInstant(code.valid_until) } : {}),
    prices,
    unlocked: items as CodeCheck["unlocked"],
  };
}

// ---------------------------------------------------------------------------------------------
// Reconciliation

export interface CodeMismatch {
  codeId: string;
  used: number;
  expected: number;
}

/**
 * The codes of the transaction's organization whose `used` differs from what its orders hold: the
 * lines of held and pending orders, and the tickets whose stock was not given back (test orders
 * take no use).
 */
export async function reconcileCodes(tx: Tx): Promise<CodeMismatch[]> {
  const rows = (
    await tx.execute(sql`SELECT c.id, c.used,
        (coalesce(h.n, 0) + coalesce(t.n, 0))::int AS expected
      FROM codes c
      LEFT JOIN (SELECT l.code_id, sum(l.quantity) AS n
        FROM orders o JOIN order_lines l ON l.order_id = o.id
        WHERE o.state IN ('held', 'pending') AND NOT o.test AND l.code_id IS NOT NULL
        GROUP BY l.code_id) h ON h.code_id = c.id
      LEFT JOIN (SELECT code_id, count(*) AS n FROM tickets
        WHERE code_id IS NOT NULL AND NOT stock_released AND NOT test
        GROUP BY code_id) t ON t.code_id = c.id
      WHERE c.used <> coalesce(h.n, 0) + coalesce(t.n, 0)
      ORDER BY c.id`)
  ).rows as { id: string; used: number; expected: number }[];
  return rows.map((r) => ({ codeId: r.id, used: r.used, expected: r.expected }));
}
