/**
 * The ticket page, opened with a ticket's view or manage token: its payload (`readTicket`) and
 * the holder's name (`updateTicket`). Each is one transaction; `updateTicket` writes the
 * ticket's row without its order's lock.
 */
import { withOrg, type Tx } from "@openodeon/db";
import {
  ticketUpdateSchema,
  type BookingRules,
  type PassBookings,
  type TicketPage,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../../errors.ts";
import { findOrder } from "../lifecycle.ts";
import { passUses } from "../passes.ts";
import { accessToken, tokenMatches } from "../tokens.ts";
import { notFound, parse, tokenOwner } from "./access.ts";
import { orderPages, saveToApp } from "./links.ts";
import type { OrderPageDeps } from "./order-page.ts";
import {
  defaultLocale,
  sessionViews,
  TICKET_COLUMNS,
  ticketView,
  typesOf,
  type TicketRow,
} from "./views.ts";

/** A pass's bookings for its page: each a ticket of its session, by start, with the sessions. */
async function passBookingsOf(
  tx: Tx,
  pass: TicketRow,
  rules: BookingRules,
  orderPaid: boolean,
  locale: string,
  fallback: string,
): Promise<PassBookings> {
  const rows = (
    await tx.execute(sql`SELECT ${TICKET_COLUMNS} FROM tickets WHERE booked_with = ${pass.id}
      ORDER BY position`)
  ).rows as unknown as TicketRow[];
  const names = await typesOf(tx, [...new Set(rows.map((t) => t.ticket_type_id))]);
  const sessions = await sessionViews(
    tx,
    [...new Set(rows.flatMap((t) => (t.session_id ? [t.session_id] : [])))],
    locale,
    fallback,
  );
  const start = (t: TicketRow) => {
    const at = t.session_id ? sessions.get(t.session_id)?.startsAt : undefined;
    return at ? Date.parse(at) : Number.MAX_SAFE_INTEGER;
  };
  const sorted = [...rows].sort((a, b) => start(a) - start(b));
  return {
    ...passUses(pass.uses, rules),
    allowOverlap: rules.allowOverlap ?? false,
    closesBefore: rules.closesBefore ?? 0,
    bookings: sorted.map((t) => ticketView(t, orderPaid, names, locale, fallback, "view")),
    sessions: [...sessions.values()].sort(
      (a, b) =>
        (a.startsAt ? Date.parse(a.startsAt) : Infinity) -
        (b.startsAt ? Date.parse(b.startsAt) : Infinity),
    ),
  };
}

/** A ticket's page as `who`'s token opens it; 404 unless its MAC matches. */
export async function ticketPage(
  tx: Tx,
  site: OrderPageDeps["site"],
  who: { id: string; kind: "order" | "view" | "manage"; mac: string },
  locale?: string,
): Promise<TicketPage> {
  const [t] = (
    await tx.execute(
      sql`SELECT ${TICKET_COLUMNS}, order_id, event_id FROM tickets WHERE id = ${who.id}`,
    )
  ).rows as unknown as (TicketRow & { order_id: string; event_id: string })[];
  if (
    !t ||
    !tokenMatches(
      { kind: who.kind, mac: who.mac },
      { id: t.id, accessSecret: t.access_secret, tokenVersion: t.token_version },
    )
  ) {
    throw notFound();
  }
  const order = (await findOrder(tx, t.order_id))!;
  const fallback = await defaultLocale(tx, order.event_id);
  const loc = locale ?? order.locale ?? fallback;
  const names = await typesOf(tx, [t.ticket_type_id]);
  const capability = who.kind === "manage" ? "manage" : "view";
  const s = t.session_id
    ? (await sessionViews(tx, [t.session_id], loc, fallback)).get(t.session_id)
    : undefined;
  const rules = t.booked_with ? null : (names.get(t.ticket_type_id)?.booking ?? null);
  const token = accessToken(capability, {
    id: t.id,
    accessSecret: t.access_secret,
    tokenVersion: t.token_version,
  });
  const pages = await orderPages(tx, site, order.event_id, order.locale);
  const app = await saveToApp(tx, order.event_id, "ticket", token, pages?.ticket(token) ?? null);
  return {
    eventId: order.event_id,
    capability,
    ticket: ticketView(t, order.state === "paid", names, loc, fallback, capability),
    personalized: names.get(t.ticket_type_id)?.personalized ?? false,
    ...(s ? { session: s } : {}),
    ...(rules
      ? { pass: await passBookingsOf(tx, t, rules, order.state === "paid", loc, fallback) }
      : {}),
    ...(app ? { saveToApp: app } : {}),
  };
}

export async function readTicket(
  deps: OrderPageDeps,
  eventId: string,
  token: string,
  locale?: string,
): Promise<TicketPage> {
  const who = await tokenOwner(deps.db, eventId, token, ["view", "manage"]);
  return withOrg(deps.db, who.orgId, (tx) => ticketPage(tx, deps.site, who, locale));
}

export async function updateTicket(
  deps: OrderPageDeps,
  eventId: string,
  token: string,
  input: unknown,
): Promise<TicketPage> {
  const who = await tokenOwner(deps.db, eventId, token, ["view", "manage"]);
  if (who.kind !== "manage") throw new ServiceError("manage_token_required", 403);
  const body = parse(ticketUpdateSchema, input);
  return withOrg(deps.db, who.orgId, async (tx) => {
    const page = await ticketPage(tx, deps.site, who);
    if (page.ticket.state === "cancelled") throw new ServiceError("ticket_cancelled", 409);
    const name = body.holderName?.replace(/\s+/g, " ").trim() || null;
    if (page.personalized && !name) {
      throw new ServiceError("invalid_details", 422, {
        fields: [{ key: "holderName", code: "required" }],
      });
    }
    await tx.execute(sql`UPDATE tickets SET holder_name = ${name}, updated_at = now()
      WHERE id = ${who.id}`);
    return ticketPage(tx, deps.site, who);
  });
}
