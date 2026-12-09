/**
 * Passes that book sessions (A9). A pass or a pack is a ticket of an `edition` type with booking
 * rules (`TicketType.booking`): which session types it books, how many bookings it holds at once
 * (`maxUses`), whether they may overlap, and how long before a session booking closes. Each
 * booking is a ticket of its session, of the pass's order, with no line: its own signed secret,
 * `booked_with` the pass, price 0, no code, and a `sold` row at 0 in the ledger. It draws stock
 * from every pool its type draws from for the session (`poolsOf`: the session's own pool and any
 * sub-pool that lists the type), as a ticket sold for it would. A test pass books test tickets,
 * which take no stock.
 *
 * The caller has checked the token (the pass's manage token, or later a device claimed with
 * `manage`) and that the pass is of the event it came through; these functions take the pass's id
 * in a transaction of its organization.
 *
 * Locks: the pass's order, then the pass's row, then pools by id, as every write of a paid order
 * locks them (`lifecycle.ts`: the order, its tickets, pools, codes). A booking inserts a ticket of
 * the order, so it holds the order's lock as a staff cancel or refund does, and the two never wait
 * on each other in a circle. Under the pass's lock its bookings are read, so one per session, the
 * overlap rule and `maxUses` hold however many requests race; the use is counted on the pass's row
 * (`uses`) with a conditional update. Cancelling gives the use and the stock back once, after the
 * guarded change of the booking's state (`cancelTicketsOf`).
 */
import { randomUUID } from "node:crypto";
import { schema, type Tx } from "@openodeon/db";
import {
  bookingInterval,
  poolsOf,
  sessionSales,
  sessionsOverlap,
  type BookingConflict,
  type BookingRules,
  type BookingSpan,
  type PassSession,
  type PassSessions,
  type PassUses,
  type PriceListRow,
  type SalePool,
  type SaleType,
  type SessionTicketOverride,
  type StockState,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import { isoSql, trimInstant } from "../time.ts";
import { ticketCheckedIn } from "./checkin.ts";
import { cancelTicketsOf, lockOrder } from "./lifecycle.ts";
import { sessionViews } from "./orders.ts";
import { activeSigningKey, secretScope, signTicket, type TicketSigner } from "./signing.ts";
import { addNeeds, knownSoldOut, takeStock } from "./stock.ts";
import { newAccessSecret, newSeed } from "./tokens.ts";

const ids = (xs: readonly string[]) => `{${xs.join(",")}}`;

/** A pass's ticket with its type's booking rules. */
export interface PassRow {
  id: string;
  org_id: string;
  event_id: string;
  edition_id: string;
  order_id: string;
  ticket_type_id: string;
  state: "valid" | "cancelled" | "blocked";
  test: boolean;
  holder_name: string | null;
  uses: number;
  booking: BookingRules | null;
}

async function passRow(tx: Tx, id: string, lock: boolean): Promise<PassRow | null> {
  const [r] = (
    await tx.execute(sql`SELECT t.id, t.org_id, t.event_id, t.edition_id, t.order_id,
        t.ticket_type_id, t.state, t.test, t.holder_name, t.uses, tt.booking
      FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id
      WHERE t.id = ${id} AND t.booked_with IS NULL
      ${lock ? sql`FOR UPDATE OF t` : sql``}`)
  ).rows as unknown as PassRow[];
  return r ?? null;
}

/** A pass's uses as its pages show them. */
export function passUses(uses: number, rules: BookingRules): PassUses {
  return {
    uses,
    ...(rules.maxUses !== undefined
      ? { maxUses: rules.maxUses, usesLeft: Math.max(0, rules.maxUses - uses) }
      : {}),
  };
}

/**
 * Whether a booking was admitted at a door (a scan that stands), which keeps it from being
 * cancelled. The caller holds the booking's row `FOR UPDATE`, so a scan deciding at once waits
 * for this cancellation (`checkin.ts`).
 */
export async function bookingCheckedIn(tx: Tx, ticketId: string): Promise<boolean> {
  return ticketCheckedIn(tx, ticketId);
}

/** A session as a pass books it: its times and the types of the rules it sells. */
interface BookingSession extends BookingSpan {
  id: string;
  shortId: number;
  cancelled: boolean;
  /** The rules' types it sells, in the rules' order. */
  types: {
    ticketTypeId: string;
    shortId: number;
    taxRate: number;
    pools: string[];
    saleFrom?: string;
    saleUntil?: string;
    stock: StockState;
  }[];
}

/**
 * The published sessions of the edition (or the one of `sessionId`) that sell one of the types
 * `rules` book, with what a booking would take there.
 */
async function bookingSessions(
  tx: Tx,
  editionId: string,
  rules: BookingRules,
  sessionId?: string,
): Promise<BookingSession[]> {
  const types = (
    await tx.execute(sql`SELECT id, short_id, scope, price, tax_rate,
        CASE WHEN status = 'published' AND (published_at IS NULL OR published_at <= now())
          THEN 'published' ELSE 'draft' END AS status,
        ${isoSql("sale_from")} AS sale_from, ${isoSql("sale_until")} AS sale_until
      FROM ticket_types WHERE id = ANY(${ids(rules.ticketTypeIds)}::uuid[])
        AND edition_id = ${editionId} AND scope = 'session' AND deleted_at IS NULL`)
  ).rows as {
    id: string;
    short_id: number;
    scope: "session";
    price: number;
    tax_rate: number | null;
    status: "draft" | "published";
    sale_from: string | null;
    sale_until: string | null;
  }[];
  if (!types.length) return [];
  const sessions = (
    await tx.execute(sql`SELECT s.id, s.short_id::bigint AS short_id,
        ${isoSql("s.starts_at")} AS starts_at, ${isoSql("s.ends_at")} AS ends_at,
        ${isoSql("s.cancelled_at")} AS cancelled_at, st.overrides, pl.prices,
        (SELECT coalesce(sum(a.duration_minutes), 0)::int FROM session_activities sa
          JOIN activities a ON a.id = sa.activity_id AND a.deleted_at IS NULL
          WHERE sa.session_id = s.id) AS duration
      FROM sessions s
      JOIN session_tickets st ON st.session_id = s.id AND st.deleted_at IS NULL
      LEFT JOIN price_lists pl ON pl.id = st.price_list_id AND pl.deleted_at IS NULL
      WHERE s.edition_id = ${editionId} AND s.deleted_at IS NULL AND s.status = 'published'
        AND (s.published_at IS NULL OR s.published_at <= now())
        ${sessionId ? sql`AND s.id = ${sessionId}` : sql``}
      ORDER BY s.starts_at NULLS LAST, s.id`)
  ).rows as {
    id: string;
    short_id: string;
    starts_at: string | null;
    ends_at: string | null;
    cancelled_at: string | null;
    overrides: SessionTicketOverride[] | null;
    prices: PriceListRow[] | null;
    duration: number;
  }[];
  if (!sessions.length) return [];
  const pools = (
    (
      await tx.execute(sql`SELECT id, session_id, size, taken, all_types,
          to_jsonb(ticket_type_ids) AS ticket_type_ids
        FROM allocations WHERE edition_id = ${editionId} AND deleted_at IS NULL
          AND (session_id IS NULL OR session_id = ANY(${ids(sessions.map((s) => s.id))}::uuid[]))`)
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
  const saleTypes: SaleType[] = types.map((t) => ({
    id: t.id,
    scope: t.scope,
    price: t.price,
    status: t.status,
    ...(t.sale_from ? { saleFrom: trimInstant(t.sale_from) } : {}),
    ...(t.sale_until ? { saleUntil: trimInstant(t.sale_until) } : {}),
  }));
  const byId = new Map(types.map((t) => [t.id, t]));
  const out: BookingSession[] = [];
  for (const s of sessions) {
    const session = {
      id: s.id,
      ...(s.starts_at ? { startsAt: trimInstant(s.starts_at) } : {}),
      ...(s.ends_at ? { endsAt: trimInstant(s.ends_at) } : {}),
      ...(s.cancelled_at ? { cancelledAt: trimInstant(s.cancelled_at) } : {}),
    };
    // The currency only formats the session's prices, which a booking does not read.
    const sold = sessionSales({
      session,
      currency: "EUR",
      prices: s.prices ?? [],
      overrides: s.overrides ?? [],
      types: saleTypes,
      pools,
    }).types;
    const kept = rules.ticketTypeIds.flatMap((id) => {
      const x = sold.find((t) => t.ticketTypeId === id);
      if (!x) return [];
      const t = byId.get(id)!;
      return [
        {
          ticketTypeId: id,
          shortId: t.short_id,
          taxRate: t.tax_rate ?? 0,
          pools: poolsOf(pools, id, s.id).map((p) => p.id),
          ...(x.saleFrom ? { saleFrom: x.saleFrom } : {}),
          ...(x.saleUntil ? { saleUntil: x.saleUntil } : {}),
          stock: x.stock,
        },
      ];
    });
    if (!kept.length) continue;
    out.push({
      id: s.id,
      shortId: Number(s.short_id),
      startsAt: session.startsAt ?? null,
      endsAt: session.endsAt ?? null,
      durationMinutes: s.duration,
      cancelled: s.cancelled_at !== null,
      types: kept,
    });
  }
  return out;
}

/** When booking a session closes: `closesBefore` minutes before it starts, else its sale's end. */
function closesAt(s: BookingSession, rules: BookingRules): number | undefined {
  if (s.startsAt) return Date.parse(s.startsAt) - (rules.closesBefore ?? 0) * 60_000;
  const ends = s.types.flatMap((t) => (t.saleUntil ? [Date.parse(t.saleUntil)] : []));
  return ends.length === s.types.length && ends.length ? Math.max(...ends) : undefined;
}

/** The booking's types whose sale has started. */
const openTypes = (s: BookingSession, now: number) =>
  s.types.filter((t) => t.saleFrom === undefined || Date.parse(t.saleFrom) <= now);

const hasRoom = (stock: StockState) => stock === "onSale" || stock === "fewLeft";

/** Whether a session has ended: its end (else its start and length) is past. */
function ended(s: BookingSpan, now: number): boolean {
  const i = bookingInterval(s);
  return i !== null && i.end <= now;
}

interface HeldBooking extends BookingSpan {
  id: string;
  sessionId: string;
}

/** A pass's bookings that are not cancelled, with their sessions' times. */
async function heldBookings(tx: Tx, passId: string): Promise<HeldBooking[]> {
  return (
    (
      await tx.execute(sql`SELECT b.id, b.session_id, ${isoSql("s.starts_at")} AS starts_at,
          ${isoSql("s.ends_at")} AS ends_at,
          (SELECT coalesce(sum(a.duration_minutes), 0)::int FROM session_activities sa
            JOIN activities a ON a.id = sa.activity_id AND a.deleted_at IS NULL
            WHERE sa.session_id = s.id) AS duration
        FROM tickets b JOIN sessions s ON s.id = b.session_id
        WHERE b.booked_with = ${passId} AND b.state <> 'cancelled'`)
    ).rows as {
      id: string;
      session_id: string;
      starts_at: string | null;
      ends_at: string | null;
      duration: number;
    }[]
  ).map((r) => ({
    id: r.id,
    sessionId: r.session_id,
    startsAt: r.starts_at ? trimInstant(r.starts_at) : null,
    endsAt: r.ends_at ? trimInstant(r.ends_at) : null,
    durationMinutes: r.duration,
  }));
}

async function conflictOf(
  tx: Tx,
  b: HeldBooking,
  locale: string,
  fallback: string,
): Promise<BookingConflict> {
  const v = (await sessionViews(tx, [b.sessionId], locale, fallback)).get(b.sessionId);
  return {
    bookingId: b.id,
    sessionId: b.sessionId,
    ...(v?.title ? { title: v.title } : {}),
    ...(v?.startsAt ? { startsAt: v.startsAt } : {}),
    ...(v?.endsAt ? { endsAt: v.endsAt } : {}),
  };
}

/** The pass `passId`, refused unless it books sessions and is valid. */
function usablePass(pass: PassRow | null): PassRow & { booking: BookingRules } {
  if (!pass) throw new ServiceError("order_not_found", 404);
  if (!pass.booking) throw new ServiceError("not_a_pass", 409);
  if (pass.state === "cancelled") throw new ServiceError("ticket_cancelled", 409);
  if (pass.state === "blocked") throw new ServiceError("ticket_blocked", 409);
  return pass as PassRow & { booking: BookingRules };
}

/**
 * Books `sessionId` with the pass `passId`, answering the booking's id. Refusals: 404
 * `order_not_found` (no such pass); 409 `not_a_pass`, `ticket_cancelled`, `ticket_blocked`,
 * `order_not_paid`; 403 `product_disabled`; 422 `session_not_bookable` (the session sells none of
 * the types the pass books, or is not published); 409 `session_cancelled`, `already_booked`
 * (`bookingId`), `booking_not_open` (`opensAt`), `booking_closed` (`closesAt`), `no_uses_left`,
 * `booking_overlap` (`conflict`: the booking in the way, its session's title and times),
 * `sold_out`.
 */
export async function bookSession(
  tx: Tx,
  signer: TicketSigner,
  input: { passId: string; sessionId: string; locale: string; fallback: string; now: number },
): Promise<string> {
  const { now } = input;
  const first = usablePass(await passRow(tx, input.passId, false));
  const [product] = (
    await tx.execute(
      sql`SELECT (odeon_event_products(${first.event_id}) ->> 'tickets')::boolean AS on`,
    )
  ).rows as { on: boolean | null }[];
  if (!product?.on) throw new ServiceError("product_disabled", 403, { product: "tickets" });

  // The order, then the pass: what a booking checks is read under the pass's lock.
  const order = await lockOrder(tx, first.order_id);
  const pass = usablePass(await passRow(tx, input.passId, true));
  if (order?.state !== "paid") throw new ServiceError("order_not_paid", 409);
  const rules = pass.booking;
  const [session] = await bookingSessions(tx, pass.edition_id, rules, input.sessionId);
  if (!session) throw new ServiceError("session_not_bookable", 422);
  if (session.cancelled) throw new ServiceError("session_cancelled", 409);
  const held = await heldBookings(tx, pass.id);
  const same = held.find((b) => b.sessionId === session.id);
  if (same) throw new ServiceError("already_booked", 409, { bookingId: same.id });
  const closes = closesAt(session, rules);
  if (closes !== undefined && closes <= now) {
    throw new ServiceError("booking_closed", 409, { closesAt: new Date(closes).toISOString() });
  }
  const open = openTypes(session, now);
  if (!open.length) {
    const opens = Math.min(...session.types.map((t) => Date.parse(t.saleFrom!)));
    throw new ServiceError("booking_not_open", 409, { opensAt: new Date(opens).toISOString() });
  }
  if (rules.maxUses !== undefined && pass.uses >= rules.maxUses) {
    throw new ServiceError("no_uses_left", 409);
  }
  if (!rules.allowOverlap) {
    const clash = held.find((b) => sessionsOverlap(b, session));
    if (clash) {
      throw new ServiceError("booking_overlap", 409, {
        conflict: await conflictOf(tx, clash, input.locale, input.fallback),
      });
    }
  }

  // Stock: the first type the session sells with room, its pools taken in lock order.
  let chosen: (typeof open)[number] | undefined;
  for (const t of open) {
    const pools = pass.test ? [] : t.pools;
    if (pools.some((p) => knownSoldOut(p, now))) continue;
    const needs = new Map<string, number>();
    addNeeds(needs, pools, 1);
    await tx.execute(sql`SAVEPOINT book`);
    const taken = await takeStock(tx, needs);
    if (taken.ok) {
      await tx.execute(sql`RELEASE SAVEPOINT book`);
      chosen = t;
      break;
    }
    await tx.execute(sql`ROLLBACK TO SAVEPOINT book`);
  }
  if (!chosen) throw new ServiceError("sold_out", 409);
  const counted = await tx.execute(sql`UPDATE tickets SET uses = uses + 1, updated_at = now()
    WHERE id = ${pass.id} AND state = 'valid'
      AND (${rules.maxUses ?? null}::int IS NULL OR uses < ${rules.maxUses ?? null}::int)`);
  if (!counted.rowCount) throw new ServiceError("no_uses_left", 409);

  const [edition] = (
    await tx.execute(sql`SELECT id, event_id, starts_on::text AS starts_on,
        ends_on::text AS ends_on, time_zone, day_starts_at
      FROM editions WHERE id = ${pass.edition_id}`)
  ).rows as {
    id: string;
    event_id: string;
    starts_on: string | null;
    ends_on: string | null;
    time_zone: string;
    day_starts_at: string | null;
  }[];
  const key = await activeSigningKey(tx, signer.box, pass.org_id, {
    id: edition!.id,
    eventId: edition!.event_id,
  });
  const [pos] = (
    await tx.execute(sql`SELECT coalesce(max(position), -1) + 1 AS n FROM tickets
      WHERE order_id = ${pass.order_id}`)
  ).rows as { n: number }[];
  const id = randomUUID();
  const seed = newSeed();
  const scope = secretScope(
    { scope: "session", days: [] },
    session.shortId,
    {
      id: edition!.id,
      startsOn: edition!.starts_on,
      endsOn: edition!.ends_on,
      timeZone: edition!.time_zone,
      dayStartsAt: edition!.day_starts_at,
    },
    now,
  );
  const pools = pass.test ? [] : chosen.pools;
  await tx.insert(schema.tickets).values({
    id,
    orgId: pass.org_id,
    eventId: pass.event_id,
    editionId: pass.edition_id,
    orderId: pass.order_id,
    lineId: null,
    position: pos!.n,
    ticketTypeId: chosen.ticketTypeId,
    sessionId: session.id,
    listPrice: 0,
    discount: 0,
    price: 0,
    tax: 0,
    taxRate: chosen.taxRate,
    bookedWith: pass.id,
    holderName: pass.holder_name,
    state: "valid",
    allocationIds: pools,
    test: pass.test,
    kid: key.kid,
    seed,
    secret: signTicket(signer, key, pass.edition_id, {
      seed,
      typeShortId: chosen.shortId,
      test: pass.test,
      scope,
    }),
    accessSecret: newAccessSecret(),
  });
  await tx.insert(schema.ticketLedger).values({
    orgId: pass.org_id,
    eventId: pass.event_id,
    editionId: pass.edition_id,
    orderId: pass.order_id,
    ticketId: id,
    kind: "sold",
    ticketTypeId: chosen.ticketTypeId,
    sessionId: session.id,
    amount: 0,
    tax: 0,
    taxRate: chosen.taxRate,
    discount: 0,
    currency: order.currency,
    test: pass.test,
  });
  return id;
}

/**
 * Cancels the booking `bookingId` of the pass `passId`: its secret revoked, a `cancelled` row at
 * 0, its stock and its pass's use given back, once. Works while the event lacks `tickets`. 404
 * `booking_not_found` for no booking of this pass; 409 `ticket_cancelled`, `ticket_blocked`,
 * `booking_checked_in`, `booking_closed` (`closesAt`).
 */
export async function cancelBooking(
  tx: Tx,
  input: { passId: string; bookingId: string; now: number },
): Promise<void> {
  const first = await passRow(tx, input.passId, false);
  if (!first) throw new ServiceError("order_not_found", 404);
  const order = (await lockOrder(tx, first.order_id))!;
  const pass = (await passRow(tx, input.passId, true))!;
  const [b] = (
    await tx.execute(sql`SELECT t.id, t.state, ${isoSql("s.starts_at")} AS starts_at
      FROM tickets t JOIN sessions s ON s.id = t.session_id
      WHERE t.id = ${input.bookingId} AND t.booked_with = ${pass.id} FOR UPDATE OF t`)
  ).rows as { id: string; state: string; starts_at: string | null }[];
  if (!b) throw new ServiceError("booking_not_found", 404);
  if (b.state === "cancelled") throw new ServiceError("ticket_cancelled", 409);
  if (b.state === "blocked") throw new ServiceError("ticket_blocked", 409);
  if (await bookingCheckedIn(tx, b.id)) throw new ServiceError("booking_checked_in", 409);
  if (b.starts_at) {
    const closes = Date.parse(b.starts_at) - (pass.booking?.closesBefore ?? 0) * 60_000;
    if (closes <= input.now) {
      throw new ServiceError("booking_closed", 409, { closesAt: new Date(closes).toISOString() });
    }
  }
  await cancelTicketsOf(tx, order, [b.id], { releaseStock: true });
}

/**
 * What the pass `passId` books, for its page and the apps: each published session of its edition
 * that sells one of the types it books and has not ended, by start, with whether it books it now
 * (`PassSession`). 404 `order_not_found`; 409 `not_a_pass`, `ticket_cancelled`, `ticket_blocked`.
 */
export async function passSessions(
  tx: Tx,
  input: { passId: string; locale: string; fallback: string; now: number },
): Promise<PassSessions> {
  const { now } = input;
  const pass = usablePass(await passRow(tx, input.passId, false));
  const rules = pass.booking;
  const sessions = (await bookingSessions(tx, pass.edition_id, rules)).filter(
    (s) => !ended(s, now),
  );
  const held = await heldBookings(tx, pass.id);
  const booked = new Map(held.map((b) => [b.sessionId, b]));
  const views = await sessionViews(
    tx,
    [...new Set([...sessions.map((s) => s.id), ...held.map((b) => b.sessionId)])],
    input.locale,
    input.fallback,
  );
  const full = rules.maxUses !== undefined && pass.uses >= rules.maxUses;
  const out: PassSession[] = [];
  for (const s of sessions) {
    const view = views.get(s.id);
    if (!view) continue;
    const closes = closesAt(s, rules);
    const open = openTypes(s, now);
    const room = open.find((t) => pass.test || hasRoom(t.stock));
    const times = closes !== undefined ? { closesAt: new Date(closes).toISOString() } : {};
    const mine = booked.get(s.id);
    let state: PassSession;
    if (mine) state = { session: view, state: "booked", bookingId: mine.id, ...times };
    else if (s.cancelled) state = { session: view, state: "cancelled", ...times };
    else if (closes !== undefined && closes <= now) {
      state = { session: view, state: "closed", ...times };
    } else if (!open.length) {
      const opens = Math.min(...s.types.map((t) => Date.parse(t.saleFrom!)));
      state = {
        session: view,
        state: "notOpen",
        opensAt: new Date(opens).toISOString(),
        ...times,
      };
    } else if (full) state = { session: view, state: "noUsesLeft", ...times };
    else {
      const clash = rules.allowOverlap ? undefined : held.find((b) => sessionsOverlap(b, s));
      if (clash) {
        const v = views.get(clash.sessionId);
        state = {
          session: view,
          state: "overlaps",
          conflict: {
            bookingId: clash.id,
            sessionId: clash.sessionId,
            ...(v?.title ? { title: v.title } : {}),
            ...(v?.startsAt ? { startsAt: v.startsAt } : {}),
            ...(v?.endsAt ? { endsAt: v.endsAt } : {}),
          },
          ...times,
        };
      } else if (!room) state = { session: view, state: "soldOut", ...times };
      else state = { session: view, state: "bookable", ticketTypeId: room.ticketTypeId, ...times };
    }
    out.push(state);
  }
  return { ticketId: pass.id, uses: passUses(pass.uses, rules), sessions: out };
}
