/** An order, its lines, tickets and sessions as the buyer's pages and the mails show them. */
import type { Tx } from "@openodeon/db";
import {
  orderPaymentStatus,
  type BookingRules,
  type HeldOrder,
  type OrderLine,
  type OrderSession,
  type OrderView,
  type TicketView,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { sessionTitles } from "../../resources/session-title.ts";
import { isoSql, trimInstant } from "../../time.ts";
import { orderLines, type OrderRow } from "../lifecycle.ts";
import { passUses } from "../passes.ts";
import { accessToken } from "../tokens.ts";
import { PAYMENT_STARTS_MAX } from "./limits.ts";
import type { TypeRow } from "./price.ts";
import { receiptOf, refundReceiptsOf } from "./receipts.ts";

/** The text of a translatable map in `locale`, its language, `fallback`, else any. */
export function pickText(
  map: Record<string, string> | null | undefined,
  locale: string | null | undefined,
  fallback: string,
): string {
  if (!map) return "";
  const lang = locale?.split("-")[0];
  return (
    (locale ? map[locale] : undefined) ||
    (lang ? map[lang] : undefined) ||
    map[fallback] ||
    Object.values(map).find(Boolean) ||
    ""
  );
}

/** Sessions' labels and times, by id, for an order's views. */
export async function sessionsOf(
  tx: Tx,
  ids: readonly string[],
): Promise<
  Map<
    string,
    {
      id: string;
      label: Record<string, string>;
      starts_at: string | null;
      ends_at: string | null;
      place_id: string | null;
      cancelled: boolean;
    }
  >
> {
  if (!ids.length) return new Map();
  const rows = (
    await tx.execute(sql`SELECT id, label, ${isoSql("starts_at")} AS starts_at,
        ${isoSql("ends_at")} AS ends_at, place_id, cancelled_at IS NOT NULL AS cancelled
      FROM sessions WHERE id = ANY(${`{${ids.join(",")}}`}::uuid[])`)
  ).rows as {
    id: string;
    label: Record<string, string>;
    starts_at: string | null;
    ends_at: string | null;
    place_id: string | null;
    cancelled: boolean;
  }[];
  return new Map(rows.map((r) => [r.id, r]));
}

export async function typesOf(
  tx: Tx,
  ids: readonly string[],
): Promise<
  Map<
    string,
    {
      id: string;
      name: Record<string, string>;
      scope: TypeRow["scope"];
      personalized: boolean;
      booking: BookingRules | null;
    }
  >
> {
  if (!ids.length) return new Map();
  const rows = (
    await tx.execute(sql`SELECT id, name, scope, coalesce(personalized, false) AS personalized,
        booking
      FROM ticket_types WHERE id = ANY(${`{${ids.join(",")}}`}::uuid[])`)
  ).rows as {
    id: string;
    name: Record<string, string>;
    scope: TypeRow["scope"];
    personalized: boolean;
    booking: BookingRules | null;
  }[];
  return new Map(rows.map((r) => [r.id, r]));
}

/**
 * The sessions of `ids` as an order's pages show them, in `locale`: the label, the title every
 * client derives (`sessionTitles`), the times, the place and its name, and whether it is
 * cancelled. A page for a session long past still says what its ticket is for.
 */
export async function sessionViews(
  tx: Tx,
  ids: readonly string[],
  locale: string,
  fallback: string,
): Promise<Map<string, OrderSession>> {
  const rows = await sessionsOf(tx, ids);
  if (!rows.size) return new Map();
  const titles = await sessionTitles(tx, [...rows.keys()], locale);
  const placeIds = [
    ...new Set([...rows.values()].flatMap((r) => (r.place_id ? [r.place_id] : []))),
  ];
  const places = new Map(
    placeIds.length
      ? (
          (
            await tx.execute(sql`SELECT id, name FROM places
              WHERE id = ANY(${`{${placeIds.join(",")}}`}::uuid[])`)
          ).rows as { id: string; name: Record<string, string> }[]
        ).map((p) => [p.id, pickText(p.name, locale, fallback)])
      : [],
  );
  const out = new Map<string, OrderSession>();
  for (const [id, r] of rows) {
    const label = pickText(r.label, locale, fallback);
    const title = titles.get(id) || label;
    const placeName = r.place_id ? places.get(r.place_id) : undefined;
    out.set(id, {
      id,
      ...(label ? { label } : {}),
      ...(title ? { title } : {}),
      ...(r.starts_at ? { startsAt: trimInstant(r.starts_at) } : {}),
      ...(r.ends_at ? { endsAt: trimInstant(r.ends_at) } : {}),
      ...(r.place_id ? { placeId: r.place_id } : {}),
      ...(placeName ? { placeName } : {}),
      cancelled: r.cancelled,
    });
  }
  return out;
}

export async function defaultLocale(tx: Tx, eventId: string): Promise<string> {
  const [e] = (await tx.execute(sql`SELECT default_locale FROM events WHERE id = ${eventId}`))
    .rows as { default_locale: string }[];
  return e?.default_locale ?? "en";
}

/** The text of the codes `lines` took, by id. */
async function codeTexts(
  tx: Tx,
  lines: readonly { code_id: string | null }[],
): Promise<Map<string, string>> {
  const ids = [...new Set(lines.flatMap((l) => (l.code_id ? [l.code_id] : [])))];
  if (!ids.length) return new Map();
  const rows = (
    await tx.execute(
      sql`SELECT id, code FROM codes WHERE id = ANY(${`{${ids.join(",")}}`}::uuid[])`,
    )
  ).rows as { id: string; code: string }[];
  return new Map(rows.map((r) => [r.id, r.code]));
}

/** The code some of `lines` took. */
const discountCodeOf = (lines: readonly OrderLine[]) => {
  const code = lines.find((l) => l.discountCode)?.discountCode;
  return code ? { discountCode: code } : {};
};

/** An order's lines as its pages show them. */
export async function lineViews(
  tx: Tx,
  order: OrderRow,
  locale: string,
  fallback: string,
): Promise<OrderLine[]> {
  const lines = await orderLines(tx, order.id);
  const types = await typesOf(tx, [...new Set(lines.map((l) => l.ticket_type_id))]);
  const codes = await codeTexts(tx, lines);
  return lines.map((l) => {
    const t = types.get(l.ticket_type_id);
    const code = l.code_id ? codes.get(l.code_id) : undefined;
    return {
      id: l.id,
      ticketTypeId: l.ticket_type_id,
      ...(l.session_id ? { sessionId: l.session_id } : {}),
      name: pickText(t?.name, locale, fallback),
      scope: t?.scope ?? "edition",
      quantity: l.quantity,
      listPrice: l.list_price,
      discount: l.discount,
      ...(code ? { discountCode: code } : {}),
      price: l.price,
      tax: l.tax,
      taxRate: l.tax_rate,
      total: l.price * l.quantity,
      personalized: t?.personalized ?? false,
      holders: Array.from({ length: l.quantity }, (_, i) => l.holders[i] ?? null),
    };
  });
}

export function heldView(
  order: OrderRow,
  lines: OrderLine[],
  missing: HeldOrder["missing"],
): HeldOrder {
  return {
    id: order.id,
    token: accessToken("order", {
      id: order.id,
      accessSecret: order.access_secret,
      tokenVersion: order.token_version,
    }),
    code: order.code,
    state: order.state,
    test: order.test,
    currency: order.currency,
    total: order.total,
    ...discountCodeOf(lines),
    ...(order.held_until ? { heldUntil: order.held_until } : {}),
    lines,
    missing,
  };
}

export interface TicketRow {
  id: string;
  line_id: string | null;
  booked_with: string | null;
  uses: number;
  ticket_type_id: string;
  session_id: string | null;
  holder_name: string | null;
  state: "valid" | "cancelled" | "blocked";
  test: boolean;
  price: number;
  tax: number;
  tax_rate: number;
  secret: string;
  access_secret: string;
  token_version: number;
}

export const TICKET_COLUMNS = sql`id, line_id, booked_with, uses, ticket_type_id, session_id,
  holder_name, state, test, price, tax, tax_rate, secret, access_secret, token_version`;

export function ticketView(
  t: TicketRow,
  orderPaid: boolean,
  names: Map<
    string,
    { name: Record<string, string>; personalized: boolean; booking: BookingRules | null }
  >,
  locale: string,
  fallback: string,
  capability: "order" | "view" | "manage",
): TicketView {
  const type = names.get(t.ticket_type_id);
  const row = { id: t.id, accessSecret: t.access_secret, tokenVersion: t.token_version };
  // A pass is managed: its holder books sessions with it.
  const rules = !t.booked_with ? (type?.booking ?? null) : null;
  const manageable = (type?.personalized ?? false) || rules !== null;
  const viewToken = capability === "order" ? accessToken("view", row) : undefined;
  const manageToken =
    manageable && (capability === "order" || capability === "manage")
      ? accessToken("manage", row)
      : undefined;
  const shareToken = capability === "view" ? accessToken("view", row) : (manageToken ?? viewToken);
  return {
    id: t.id,
    ...(t.line_id ? { lineId: t.line_id } : {}),
    ticketTypeId: t.ticket_type_id,
    ...(t.session_id ? { sessionId: t.session_id } : {}),
    name: pickText(type?.name, locale, fallback),
    ...(t.booked_with ? { bookedWith: t.booked_with } : {}),
    ...(rules ? { pass: passUses(t.uses, rules) } : {}),
    ...(t.holder_name ? { holderName: t.holder_name } : {}),
    state: t.state,
    test: t.test,
    price: t.price,
    ...(orderPaid && t.state === "valid" ? { secret: t.secret } : {}),
    ...(viewToken ? { viewToken } : {}),
    ...(manageToken ? { manageToken } : {}),
    ...(shareToken ? { shareToken } : {}),
  };
}

/** The order page's payload. */
export async function orderView(tx: Tx, order: OrderRow, locale?: string): Promise<OrderView> {
  const fallback = await defaultLocale(tx, order.event_id);
  const loc = locale ?? order.locale ?? fallback;
  const lines = await lineViews(tx, order, loc, fallback);
  const paid = order.state === "paid";
  const tickets = (
    await tx.execute(sql`SELECT ${TICKET_COLUMNS} FROM tickets WHERE order_id = ${order.id}
      ORDER BY position`)
  ).rows as unknown as TicketRow[];
  const names = await typesOf(tx, [
    ...new Set([...lines.map((l) => l.ticketTypeId), ...tickets.map((t) => t.ticket_type_id)]),
  ]);
  // The sessions of its lines, then those its passes booked.
  const sessionIds = [
    ...new Set([
      ...lines.flatMap((l) => (l.sessionId ? [l.sessionId] : [])),
      ...tickets.flatMap((t) => (t.session_id ? [t.session_id] : [])),
    ]),
  ];
  const sessions = await sessionViews(tx, sessionIds, loc, fallback);
  const [money] = (
    await tx.execute(sql`SELECT
        (SELECT coalesce(sum(amount), 0)::int FROM order_payments
          WHERE order_id = ${order.id} AND state = 'confirmed') AS confirmed,
        (SELECT coalesce(sum(amount), 0)::int FROM order_refunds
          WHERE order_id = ${order.id} AND state = 'succeeded') AS refunded,
        EXISTS (SELECT 1 FROM payment_attempts
          WHERE order_id = ${order.id} AND state IN ('creating', 'open')) AS open`)
  ).rows as { confirmed: number; refunded: number; open: boolean }[];
  const now = Date.now();
  // A cancelled order that was paid keeps its receipt, and its refunds name it.
  const receipt =
    paid || order.state === "cancelled"
      ? await receiptOf(tx, order, tickets, names, sessions, loc, fallback)
      : undefined;
  const refunds = receipt ? await refundReceiptsOf(tx, order, names, sessions, loc, fallback) : [];
  return {
    id: order.id,
    eventId: order.event_id,
    code: order.code,
    state: order.state,
    paymentStatus: orderPaymentStatus(order.total, money!.confirmed, money!.refunded),
    test: order.test,
    ...(order.email ? { email: order.email } : {}),
    ...(order.name ? { name: order.name } : {}),
    ...(order.locale ? { locale: order.locale } : {}),
    answers: order.answers,
    currency: order.currency,
    total: order.total,
    ...discountCodeOf(lines),
    ...(order.held_until ? { heldUntil: order.held_until } : {}),
    createdAt: order.created_at,
    ...(order.paid_at ? { paidAt: order.paid_at } : {}),
    canPay:
      order.state === "held" &&
      order.held_until !== null &&
      Date.parse(order.held_until) > now &&
      order.payment_starts < PAYMENT_STARTS_MAX,
    settling: order.state === "pending" || (order.state === "held" && money!.open),
    lines,
    tickets: tickets.map((t) => ticketView(t, paid, names, loc, fallback, "order")),
    sessions: sessionIds.flatMap((id) => {
      const s = sessions.get(id);
      return s ? [s] : [];
    }),
    ...(receipt ? { receipt } : {}),
    ...(refunds.length ? { refunds } : {}),
  };
}
