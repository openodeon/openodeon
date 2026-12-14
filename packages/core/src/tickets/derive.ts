/**
 * What a session that sells natively shows, kept up to date: its price range, `onSaleAt`,
 * `saleUntil` and `availability`, derived by `sessionSales` of the schema from its sales
 * (`session_tickets`), the edition's ticket types, pools of stock and currency, and kept in the
 * `derived_*` columns of `session_tickets`.
 *
 * A session sells natively while it has live `SessionTickets`, its edition's ticket settings have
 * sales open, and its event has the `tickets` product. The sessions feed then serves the derived
 * fields in place of the stored ones (`nativeSales`, read by `resources/feeds.ts`).
 *
 * Writes to the catalog refresh the derived fields at the end of their transaction
 * (`refreshLater`). A change of the price range, of the window or of whether the session sells
 * natively touches the session, so the feed serves it again and the live channel tells clients. A
 * change of availability alone touches nothing: what is taken moves with every sale, and a
 * session selling out must not send every client of the edition back to its feed. Clients read
 * the availability of the moment from `GET /v1/events/{id}/availability` (`availability.ts`).
 *
 * A pool's live holds are part of what is taken: what held orders (not test ones) keep of it is
 * read with the pools (`editionPools`), so a full pool whose holds would free a ticket is
 * `inCheckout`, not `soldOut`.
 */
import type { Tx } from "@openodeon/db";
import {
  passSaleUntil,
  sessionSales,
  type PriceListRow,
  type SaleEdition,
  type SalePool,
  type SaleType,
  type SessionAvailability,
  type SessionSaleInput,
  type SessionTicketOverride,
  type StockState,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { pgArray } from "../resources/store.ts";
import { isoSql, trimInstant } from "../time.ts";
import type { WriteScope } from "../write/path.ts";

interface Pending {
  /** Editions whose sessions are all refreshed. */
  editions: Set<string>;
  sessions: Set<string>;
  /** Sessions touched whatever changed: they start or stop selling natively. */
  touch: Set<string>;
  /** Editions whose sessions are all touched. */
  touchEditions: Set<string>;
}

const pending = new WeakMap<WriteScope, Pending>();

/**
 * Refreshes the derived fields of sessions at the end of the write `w`, once for every call of
 * the write: those of `edition`, those of `sessions`, and touches `touch` (sessions) and the
 * sessions of `touchEdition` whatever changed.
 */
export function refreshLater(
  w: WriteScope,
  what: { edition?: string; sessions?: string[]; touch?: string[]; touchEdition?: string },
): void {
  let p = pending.get(w);
  if (!p) {
    const fresh: Pending = {
      editions: new Set(),
      sessions: new Set(),
      touch: new Set(),
      touchEditions: new Set(),
    };
    p = fresh;
    pending.set(w, fresh);
    w.defer(async (tx) => {
      pending.delete(w);
      await refreshSessionSales(tx, fresh);
    });
  }
  if (what.edition) p.editions.add(what.edition);
  for (const s of what.sessions ?? []) p.sessions.add(s);
  for (const s of what.touch ?? []) {
    p.sessions.add(s);
    p.touch.add(s);
  }
  if (what.touchEdition) {
    p.editions.add(what.touchEdition);
    p.touchEditions.add(what.touchEdition);
  }
}

interface SalesRow {
  id: string;
  session_id: string;
  edition_id: string;
  price_list_id: string | null;
  overrides: SessionTicketOverride[] | null;
  derived_price_min: number | null;
  derived_price_max: number | null;
  derived_currency: string | null;
  derived_on_sale_at: string | null;
  derived_sale_until: string | null;
  derived_availability: SessionAvailability | null;
}

interface SessionRow {
  id: string;
  starts_at: string | null;
  ends_at: string | null;
  cancelled_at: string | null;
}

/** The edition's live ticket types, in their order. */
export async function editionTypes(tx: Tx, editionId: string): Promise<SaleType[]> {
  const rows = (
    await tx.execute(sql`SELECT id, scope, to_jsonb(days) AS days, price, status,
        ${isoSql("sale_from")} AS sale_from, ${isoSql("sale_until")} AS sale_until, hidden,
        requires_code
      FROM ticket_types WHERE edition_id = ${editionId} AND deleted_at IS NULL
      ORDER BY position, id`)
  ).rows as {
    id: string;
    scope: SaleType["scope"];
    days: string[];
    price: number;
    status: SaleType["status"];
    sale_from: string | null;
    sale_until: string | null;
    hidden: boolean | null;
    requires_code: boolean | null;
  }[];
  return rows.map((r) => ({
    id: r.id,
    scope: r.scope,
    ...(r.days.length ? { days: r.days } : {}),
    price: r.price,
    status: r.status,
    ...(r.sale_from ? { saleFrom: trimInstant(r.sale_from) } : {}),
    ...(r.sale_until ? { saleUntil: trimInstant(r.sale_until) } : {}),
    ...(r.hidden ? { hidden: true } : {}),
    ...(r.requires_code ? { requiresCode: true } : {}),
  }));
}

/**
 * What the end of a pass's or day ticket's sale reads of edition `editionId` (`passSaleUntil`);
 * null for an edition that is not live.
 */
export async function saleEdition(tx: Tx, editionId: string): Promise<SaleEdition | null> {
  const [r] = (
    await tx.execute(sql`SELECT ends_on::text AS ends_on, time_zone, day_starts_at
      FROM editions WHERE id = ${editionId} AND deleted_at IS NULL`)
  ).rows as { ends_on: string | null; time_zone: string; day_starts_at: string | null }[];
  if (!r) return null;
  return {
    ...(r.ends_on ? { endsOn: r.ends_on } : {}),
    timeZone: r.time_zone,
    ...(r.day_starts_at ? { dayStartsAt: r.day_starts_at } : {}),
  };
}

/** Sets a feed item's `saleUntil` to the end of its sale (`passSaleUntil`) in `edition`. */
export function withSaleEnd(item: Record<string, unknown>, edition: SaleEdition): void {
  if (item.scope === "session") return;
  const until = passSaleUntil(item as Pick<SaleType, "scope" | "days" | "saleUntil">, edition);
  if (until) item.saleUntil = until;
}

/** What the held orders of an edition keep of each of its pools, by pool. */
export async function heldByPool(tx: Tx, editionId: string): Promise<Map<string, number>> {
  const rows = (
    await tx.execute(sql`SELECT p.id, sum(l.quantity)::int AS held
      FROM orders o JOIN order_lines l ON l.order_id = o.id
      CROSS JOIN LATERAL unnest(l.allocation_ids) AS p(id)
      WHERE o.edition_id = ${editionId} AND o.state = 'held' AND NOT o.test
      GROUP BY p.id`)
  ).rows as { id: string; held: number }[];
  return new Map(rows.map((r) => [r.id, r.held]));
}

/** The edition's live pools of stock, with what is taken and what held orders keep. */
export async function editionPools(tx: Tx, editionId: string): Promise<SalePool[]> {
  const held = await heldByPool(tx, editionId);
  const rows = (
    await tx.execute(sql`SELECT id, session_id, size, taken, all_types,
        to_jsonb(ticket_type_ids) AS ticket_type_ids
      FROM allocations WHERE edition_id = ${editionId} AND deleted_at IS NULL`)
  ).rows as {
    id: string;
    session_id: string | null;
    size: number | null;
    taken: number;
    all_types: boolean | null;
    ticket_type_ids: string[];
  }[];
  return rows.map((r) => ({
    id: r.id,
    ...(r.session_id ? { sessionId: r.session_id } : {}),
    size: r.size,
    taken: r.taken,
    held: held.get(r.id) ?? 0,
    ...(r.all_types ? { allTypes: true } : {}),
    ...(r.ticket_type_ids.length ? { ticketTypeIds: r.ticket_type_ids } : {}),
  }));
}

/**
 * The edition's live pools of its own and of `sessionIds`, with what is taken, without what held
 * orders keep: what an order or a booking prices and draws stock against.
 */
export async function salePools(
  tx: Tx,
  editionId: string,
  sessionIds: readonly string[],
): Promise<SalePool[]> {
  return (
    (
      await tx.execute(sql`SELECT id, session_id, size, taken, all_types,
          to_jsonb(ticket_type_ids) AS ticket_type_ids
        FROM allocations WHERE edition_id = ${editionId} AND deleted_at IS NULL
          AND (session_id IS NULL OR session_id = ANY(${`{${sessionIds.join(",")}}`}::uuid[]))`)
    ).rows as {
      id: string;
      session_id: string | null;
      size: number | null;
      taken: number;
      all_types: boolean | null;
      ticket_type_ids: string[];
    }[]
  ).map((r): SalePool => ({
    id: r.id,
    ...(r.session_id ? { sessionId: r.session_id } : {}),
    size: r.size,
    taken: r.taken,
    ...(r.all_types ? { allTypes: true } : {}),
    ...(r.ticket_type_ids.length ? { ticketTypeIds: r.ticket_type_ids } : {}),
  }));
}

/** The prices of the live price lists `ids`, by list. */
export async function priceListRows(
  tx: Tx,
  ids: readonly string[],
): Promise<Map<string, PriceListRow[]>> {
  if (!ids.length) return new Map();
  const rows = (
    await tx.execute(sql`SELECT id, prices FROM price_lists
      WHERE id = ANY(${pgArray(ids)}::uuid[]) AND deleted_at IS NULL`)
  ).rows as { id: string; prices: PriceListRow[] }[];
  return new Map(rows.map((r) => [r.id, r.prices]));
}

/** The currency of the edition's live ticket settings. */
export async function editionCurrency(tx: Tx, editionId: string): Promise<string | null> {
  const [r] = (
    await tx.execute(sql`SELECT currency FROM ticket_settings
      WHERE edition_id = ${editionId} AND deleted_at IS NULL`)
  ).rows as { currency: string }[];
  return r?.currency ?? null;
}

/** The sessions `ids` as the derivation reads them. */
export async function sessionTimes(
  tx: Tx,
  ids: readonly string[],
): Promise<Map<string, { id: string; startsAt?: string; endsAt?: string; cancelledAt?: string }>> {
  if (!ids.length) return new Map();
  const rows = (
    await tx.execute(sql`SELECT id, ${isoSql("starts_at")} AS starts_at,
        ${isoSql("ends_at")} AS ends_at, ${isoSql("cancelled_at")} AS cancelled_at
      FROM sessions WHERE id = ANY(${pgArray(ids)}::uuid[])`)
  ).rows as unknown as SessionRow[];
  return new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        ...(r.starts_at ? { startsAt: trimInstant(r.starts_at) } : {}),
        ...(r.ends_at ? { endsAt: trimInstant(r.ends_at) } : {}),
        ...(r.cancelled_at ? { cancelledAt: trimInstant(r.cancelled_at) } : {}),
      },
    ]),
  );
}

/**
 * What `sessionSales` reads of each session of the edition (or only `sessionId`) that sells
 * natively and has not ended at `now` (its end, else its start, is to come, or it has neither):
 * the session's times, its price list's rows and its overrides. Published sessions only, in the
 * order they start.
 */
export async function sessionSaleInputs(
  tx: Tx,
  editionId: string,
  now: number,
  sessionId?: string,
): Promise<Pick<SessionSaleInput, "session" | "prices" | "overrides">[]> {
  const sales = (
    await tx.execute(sql`SELECT st.session_id, st.price_list_id, st.overrides
      FROM session_tickets st JOIN sessions s ON s.id = st.session_id
      WHERE st.edition_id = ${editionId} AND st.deleted_at IS NULL AND s.deleted_at IS NULL
        AND s.status = 'published' AND (s.published_at IS NULL OR s.published_at <= now())
        AND (coalesce(s.ends_at, s.starts_at) IS NULL
          OR coalesce(s.ends_at, s.starts_at) > ${new Date(now).toISOString()}::timestamptz)
        ${sessionId !== undefined ? sql`AND st.session_id = ${sessionId}` : sql``}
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
  return sales.map((r) => ({
    session: times.get(r.session_id)!,
    ...(r.price_list_id && lists.has(r.price_list_id)
      ? { prices: lists.get(r.price_list_id)! }
      : {}),
    ...(r.overrides ? { overrides: r.overrides } : {}),
  }));
}

const instant = (v: string | null) => (v ? trimInstant(v) : null);

/**
 * Derives and stores what the sessions of `p` show, and touches those whose price range, window
 * or native sale changed, and those `p` names to touch.
 */
async function refreshSessionSales(tx: Tx, p: Pending): Promise<void> {
  const rows = (
    await tx.execute(sql`SELECT st.id, st.session_id, st.edition_id, st.price_list_id, st.overrides,
        st.derived_price_min, st.derived_price_max, st.derived_currency,
        ${isoSql("st.derived_on_sale_at")} AS derived_on_sale_at,
        ${isoSql("st.derived_sale_until")} AS derived_sale_until, st.derived_availability
      FROM session_tickets st
      WHERE st.deleted_at IS NULL
        AND (st.edition_id = ANY(${pgArray([...p.editions])}::uuid[])
          OR st.session_id = ANY(${pgArray([...p.sessions])}::uuid[]))
      ORDER BY st.id`)
  ).rows as unknown as SalesRow[];
  const touch = new Set(p.touch);
  const byEdition = new Map<string, SalesRow[]>();
  for (const r of rows) byEdition.set(r.edition_id, [...(byEdition.get(r.edition_id) ?? []), r]);
  for (const [editionId, list] of byEdition) {
    const currency = await editionCurrency(tx, editionId);
    const types = await editionTypes(tx, editionId);
    const pools = await editionPools(tx, editionId);
    const lists = await priceListRows(tx, [
      ...new Set(list.flatMap((r) => (r.price_list_id ? [r.price_list_id] : []))),
    ]);
    const sessions = await sessionTimes(
      tx,
      list.map((r) => r.session_id),
    );
    for (const r of list) {
      const session = sessions.get(r.session_id);
      const sale =
        currency && session
          ? sessionSales({
              session,
              currency,
              ...(r.price_list_id && lists.has(r.price_list_id)
                ? { prices: lists.get(r.price_list_id)! }
                : {}),
              ...(r.overrides ? { overrides: r.overrides } : {}),
              types,
              pools,
              ...(r.derived_availability ? { previous: r.derived_availability } : {}),
            })
          : { types: [] };
      const next = {
        priceMin: sale.priceMin ?? null,
        priceMax: sale.priceMax ?? null,
        currency: sale.currency ?? null,
        onSaleAt: sale.onSaleAt ?? null,
        saleUntil: sale.saleUntil ?? null,
        availability: (sale.availability ?? null) as StockState | "ended" | null,
      };
      const shown =
        next.priceMin !== r.derived_price_min ||
        next.priceMax !== r.derived_price_max ||
        next.currency !== r.derived_currency ||
        next.onSaleAt !== instant(r.derived_on_sale_at) ||
        next.saleUntil !== instant(r.derived_sale_until);
      if (!shown && next.availability === r.derived_availability) continue;
      await tx.execute(sql`UPDATE session_tickets SET derived_price_min = ${next.priceMin},
          derived_price_max = ${next.priceMax}, derived_currency = ${next.currency},
          derived_on_sale_at = ${next.onSaleAt}::timestamptz,
          derived_sale_until = ${next.saleUntil}::timestamptz,
          derived_availability = ${next.availability}
        WHERE id = ${r.id}`);
      if (shown) touch.add(r.session_id);
    }
  }
  if (touch.size) {
    await tx.execute(sql`UPDATE sessions SET seq = seq
      WHERE id = ANY(${pgArray([...touch])}::uuid[]) AND deleted_at IS NULL`);
  }
  if (p.touchEditions.size) {
    await tx.execute(sql`UPDATE sessions s SET seq = s.seq FROM session_tickets st
      WHERE st.session_id = s.id AND st.deleted_at IS NULL AND s.deleted_at IS NULL
        AND st.edition_id = ANY(${pgArray([...p.touchEditions])}::uuid[])
        AND NOT (s.id = ANY(${pgArray([...touch])}::uuid[]))`);
  }
}

/**
 * Derives and stores again what the sessions of `editionIds` show, after sales moved their stock:
 * a change of availability alone touches no session (`refreshSessionSales`).
 */
export async function refreshEditionSales(tx: Tx, editionIds: readonly string[]): Promise<void> {
  if (!editionIds.length) return;
  await refreshSessionSales(tx, {
    editions: new Set(editionIds),
    sessions: new Set(),
    touch: new Set(),
    touchEditions: new Set(),
  });
}

/** What a session that sells natively shows in place of its stored fields. */
export interface NativeSale {
  priceMin?: number;
  priceMax?: number;
  currency?: string;
  onSaleAt?: string;
  saleUntil?: string;
  availability?: SessionAvailability;
}

/**
 * The derived fields of those of `sessionIds` that sell natively, by session. A session that sells
 * natively but has no public type is in the map with none.
 */
export async function nativeSales(
  tx: Tx,
  sessionIds: readonly string[],
): Promise<Map<string, NativeSale>> {
  if (!sessionIds.length) return new Map();
  const rows = (
    await tx.execute(sql`SELECT st.session_id, st.derived_price_min, st.derived_price_max,
        st.derived_currency, ${isoSql("st.derived_on_sale_at")} AS derived_on_sale_at,
        ${isoSql("st.derived_sale_until")} AS derived_sale_until, st.derived_availability
      FROM session_tickets st
      JOIN ticket_settings ts ON ts.edition_id = st.edition_id AND ts.deleted_at IS NULL
        AND ts.sales_open
      WHERE st.session_id = ANY(${pgArray([...sessionIds])}::uuid[]) AND st.deleted_at IS NULL
        AND (odeon_event_products(st.event_id) ->> 'tickets')::boolean`)
  ).rows as (Omit<SalesRow, "id" | "edition_id" | "price_list_id" | "overrides"> & {
    session_id: string;
  })[];
  return new Map(
    rows.map((r) => [
      r.session_id,
      {
        ...(r.derived_price_min !== null ? { priceMin: r.derived_price_min } : {}),
        ...(r.derived_price_max !== null ? { priceMax: r.derived_price_max } : {}),
        ...(r.derived_currency ? { currency: r.derived_currency } : {}),
        ...(r.derived_on_sale_at ? { onSaleAt: trimInstant(r.derived_on_sale_at) } : {}),
        ...(r.derived_sale_until ? { saleUntil: trimInstant(r.derived_sale_until) } : {}),
        ...(r.derived_availability ? { availability: r.derived_availability } : {}),
      },
    ]),
  );
}

/** The fields of a session item a native sale replaces. */
export const NATIVE_SALE_FIELDS = [
  "priceMin",
  "priceMax",
  "currency",
  "onSaleAt",
  "saleUntil",
  "availability",
] as const;
