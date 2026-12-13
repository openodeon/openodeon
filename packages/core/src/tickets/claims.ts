/**
 * My tickets in the event's app (G3): the orders and tickets an app install claimed with their
 * links, under the install's own identity (`push/devices.ts`, `Authorization: Bearer`).
 *
 * - An order's link claims the whole order (`device_orders`): every ticket of it, a pass's
 *   bookings included, with `manage`, as the order's page manages them. A ticket's link claims
 *   that ticket (`device_tickets`) with its kind: `view` or `manage`. A later manage link upgrades
 *   a view claim; a view link never lowers a live manage claim. Claiming again with a link made
 *   after a revocation renews the claim.
 * - A claim keeps the `token_version` of the row its link was made with. Every read and every
 *   booking through a claim checks it against the row's current one: raising `token_version`
 *   (staff's "revoke links") cuts off every install at once.
 * - The order or ticket must be of the install's event, else 404 `order_not_found`, as the pages
 *   answer a link of another event. An anonymized order is claimed no more (409
 *   `order_anonymized`), and anonymizing or erasing an order deletes its claims
 *   (`anonymize.ts`): a claim ties an install to a buyer's order.
 * - Tickets show once their order is paid: a claim of a held or pending order is kept and serves
 *   nothing until then. Cancelled and blocked tickets are served with their state, without a QR
 *   code.
 * - A pass claimed with `manage` books and cancels sessions through the install, with the same
 *   functions, refusals and limits as its manage link (`passes.ts`, `OrderService.passBooking`).
 * - Several installs may claim the same order or ticket; each is sent its own claims.
 * - A checkout an app opened carries the app's claim code (`#claim=`), which its order keeps as a
 *   hash (`orders.claim_hash`, moved to the order that replaces a hold). The app asks with the
 *   code (`claimCode`) from the moment it opens the checkout, which names the code as that
 *   install's (`device_checkouts`): the order held with it is tied to the install at once
 *   (`orders/attach.ts`), so once paid its tickets are among the install's at every read, asked
 *   with the code again or not. The ask answers `waiting` until a paid order holds it, then that order is claimed for the
 *   install exactly as its link claims it, once: the first install to claim it is recorded
 *   (`claimed_by_device`), any other is answered `ended`, and that install asking again gets the
 *   tickets its claim shows now without the claim being renewed (a revoked link stays revoked).
 *   An expired or cancelled order, an anonymized one, or a code older than `CLAIM_CODE_TTL_MS`
 *   is `ended`. A code no order of the install's event holds is `waiting`: nothing tells a code
 *   not used yet from one never made, and nothing about the order shows before it is paid.
 * - An install that verified an address (`device-email.ts`, `device_emails`) is also shown, at
 *   every read, the orders of its event whose buyer's address is that one, paid (or cancelled
 *   after), never test ones, each as an order claim shows it (`manage`, `byEmail`). Nothing of it
 *   is stored: a staff change of the order's address moves it, an anonymized or erased order
 *   leaves, a later order comes. Revoking links does not cut it off: it follows the buyer's
 *   current address, not a link. The install cannot remove such an order or ticket alone (409
 *   `order_from_email`): removing the address does.
 */
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  parseAccessToken,
  uuid,
  type DeviceCapability,
  type DeviceClaim,
  type DeviceClaimResult,
  type DeviceCodeClaim,
  type DeviceCodeClaimResult,
  type DeviceTicket,
  type DeviceTickets,
  type PassBook,
  type PassSessions,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import type { DeviceAuth } from "../push/devices.ts";
import {
  defaultLocale,
  orderPages,
  sessionViews,
  TICKET_COLUMNS,
  ticketView,
  typesOf,
  type OrderSender,
  type OrderService,
  type TicketRow,
} from "./orders.ts";
import { bookSession, cancelBooking, passSessions } from "./passes.ts";
import { attachToCheckoutDevice } from "./orders/attach.ts";
import { claimCodeHash, hashesMatch, tokenMatches } from "./tokens.ts";

/** How long after its order was made a claim code claims it. */
export const CLAIM_CODE_TTL_MS = 6 * 3600_000;

export interface DeviceTicketService {
  /** Claims the order a link opens: answers the install's tickets and those of the order. */
  claimOrder(auth: DeviceAuth, body: DeviceClaim, locale?: string): Promise<DeviceClaimResult>;
  /** Claims the ticket a view or manage link opens, with that capability. */
  claimTicket(auth: DeviceAuth, body: DeviceClaim, locale?: string): Promise<DeviceClaimResult>;
  /**
   * The order an app's claim code names: `waiting`, `claimed` (claimed for the install, with its
   * tickets) or `ended`.
   */
  claimCode(
    auth: DeviceAuth,
    body: DeviceCodeClaim,
    locale?: string,
  ): Promise<DeviceCodeClaimResult>;
  /** Every ticket the install may show now. */
  list(auth: DeviceAuth, locale?: string): Promise<DeviceTickets>;
  /** Drops the install's claim of an order and of its tickets. 404 `claim_not_found`. */
  dropOrder(auth: DeviceAuth, orderId: string): Promise<void>;
  /**
   * Removes one ticket from the install: its own claim, and when its order is claimed, that claim
   * turns into claims of the order's other tickets. 404 `claim_not_found`; 409 `booking_of_pass`
   * for a booking that shows through its pass.
   */
  dropTicket(auth: DeviceAuth, ticketId: string): Promise<void>;
  /** What a claimed pass books. */
  passSessions(auth: DeviceAuth, ticketId: string, locale?: string): Promise<PassSessions>;
  /** Books a session with a claimed pass: answers the install's tickets. */
  book(
    auth: DeviceAuth,
    ticketId: string,
    body: PassBook,
    sender: OrderSender,
    locale?: string,
  ): Promise<DeviceTickets>;
  /** Cancels a booking of a claimed pass: answers the install's tickets. */
  cancelBooking(
    auth: DeviceAuth,
    ticketId: string,
    bookingId: string,
    sender: OrderSender,
    locale?: string,
  ): Promise<DeviceTickets>;
}

export interface DeviceTicketServiceOptions {
  db: Db;
  orders: Pick<OrderService, "passBooking">;
  /** Where the website is, for each ticket's `shareUrl`. */
  site: { baseDomain: string | null; siteUrl: string | null };
  now?: () => number;
}

const notFound = () => new ServiceError("order_not_found", 404);
const noClaim = () => new ServiceError("claim_not_found", 404);
const list = (ids: readonly string[]) => `{${ids.join(",")}}`;

/** A ticket served, with the order it is of. */
interface Served {
  orderId: string;
  ticket: DeviceTicket;
}

/** The orders a device's live claims name, of its event. */
async function liveLinkClaims(tx: Tx, auth: DeviceAuth): Promise<string[]> {
  const rows = (
    await tx.execute(sql`SELECT o.id FROM device_orders d JOIN orders o ON o.id = d.order_id
      WHERE d.device_id = ${auth.deviceId} AND o.event_id = ${auth.eventId}
        AND o.token_version = d.claimed_token_version`)
  ).rows as { id: string }[];
  return rows.map((r) => r.id);
}

/**
 * The orders a device's verified address brings: of its event, made with that address (trimmed
 * and lowercased, as "find my orders" compares it), paid or cancelled after it, not test ones, not
 * anonymized.
 */
async function emailOrders(tx: Tx, auth: DeviceAuth): Promise<string[]> {
  const rows = (
    await tx.execute(sql`SELECT o.id FROM device_emails de
      JOIN orders o ON o.event_id = ${auth.eventId} AND lower(o.email) = de.email
      WHERE de.device_id = ${auth.deviceId} AND o.email IS NOT NULL
        AND o.state IN ('paid', 'cancelled') AND NOT o.test AND o.anonymized_at IS NULL`)
  ).rows as { id: string }[];
  return rows.map((r) => r.id);
}

/** Whether the device's verified address brings order `orderId`. */
async function fromEmail(tx: Tx, auth: DeviceAuth, orderId: string): Promise<boolean> {
  return (await emailOrders(tx, auth)).includes(orderId);
}

/** The orders a device shows whole, with `manage`: its live order claims and its address's. */
async function liveOrderClaims(tx: Tx, auth: DeviceAuth): Promise<string[]> {
  return [...new Set([...(await liveLinkClaims(tx, auth)), ...(await emailOrders(tx, auth))])];
}

/** The tickets a device's live claims name, of its event, with their capability. */
async function liveTicketClaims(tx: Tx, auth: DeviceAuth): Promise<Map<string, DeviceCapability>> {
  const rows = (
    await tx.execute(sql`SELECT t.id, d.capability FROM device_tickets d
      JOIN tickets t ON t.id = d.ticket_id
      WHERE d.device_id = ${auth.deviceId} AND t.event_id = ${auth.eventId}
        AND t.token_version = d.claimed_token_version`)
  ).rows as { id: string; capability: DeviceCapability }[];
  return new Map(rows.map((r) => [r.id, r.capability]));
}

const RANK: Record<DeviceCapability, number> = { view: 0, manage: 1 };

/** Every ticket a device's live claims show, by order (oldest first), then the order's own order. */
async function served(
  tx: Tx,
  site: DeviceTicketServiceOptions["site"],
  auth: DeviceAuth,
  locale: string | undefined,
): Promise<Served[]> {
  const linked = await liveLinkClaims(tx, auth);
  const byEmail = new Set(await emailOrders(tx, auth));
  const orderIds = [...new Set([...linked, ...byEmail])];
  const claims = await liveTicketClaims(tx, auth);
  if (!orderIds.length && !claims.size) return [];
  const claimed = [...claims.keys()];
  const rows = (
    await tx.execute(sql`SELECT ${TICKET_COLUMNS}, order_id, position FROM tickets
      WHERE order_id = ANY(${list(orderIds)}::uuid[]) OR id = ANY(${list(claimed)}::uuid[])
        OR booked_with = ANY(${list(claimed)}::uuid[])`)
  ).rows as unknown as (TicketRow & { order_id: string; position: number })[];
  if (!rows.length) return [];
  const orders = new Map(
    (
      (
        await tx.execute(sql`SELECT id, code, state, locale, created_at FROM orders
          WHERE id = ANY(${list([...new Set(rows.map((r) => r.order_id))])}::uuid[])`)
      ).rows as {
        id: string;
        code: string;
        state: string;
        locale: string | null;
        created_at: string;
      }[]
    ).map((o) => [o.id, o]),
  );
  // Tickets exist once an order is paid; a cancelled order's are served cancelled.
  const shown = rows.filter((t) => {
    const state = orders.get(t.order_id)?.state;
    return state === "paid" || state === "cancelled";
  });
  const fallback = await defaultLocale(tx, auth.eventId);
  const [device] = (await tx.execute(sql`SELECT locale FROM devices WHERE id = ${auth.deviceId}`))
    .rows as { locale: string }[];
  const loc = locale ?? device?.locale ?? fallback;
  const names = await typesOf(tx, [...new Set(shown.map((t) => t.ticket_type_id))]);
  const sessions = await sessionViews(
    tx,
    [...new Set(shown.flatMap((t) => (t.session_id ? [t.session_id] : [])))],
    loc,
    fallback,
  );
  const pagesByLocale = new Map<string, Awaited<ReturnType<typeof orderPages>>>();
  const pagesOf = async (orderLocale: string | null) => {
    const key = orderLocale ?? "";
    if (!pagesByLocale.has(key)) {
      pagesByLocale.set(key, await orderPages(tx, site, auth.eventId, orderLocale));
    }
    return pagesByLocale.get(key)!;
  };
  const inOrder = new Set(orderIds);
  const out: (Served & { sort: [string, string, number] })[] = [];
  for (const t of shown) {
    const order = orders.get(t.order_id)!;
    // What the claims give: the order's link manages all; a ticket's link its kind; a booking
    // shows through its claimed pass with the pass's.
    const direct = claims.get(t.id);
    const viaPass = t.booked_with ? claims.get(t.booked_with) : undefined;
    const capability: DeviceCapability = inOrder.has(t.order_id)
      ? "manage"
      : [direct, viaPass].reduce<DeviceCapability>(
          (best, c) => (c && RANK[c] > RANK[best] ? c : best),
          "view",
        );
    const tokens = inOrder.has(t.order_id) ? "order" : (direct ?? "view");
    const view = ticketView(t, order.state === "paid", names, loc, fallback, tokens);
    const pages = view.shareToken ? await pagesOf(order.locale) : null;
    const session = t.session_id ? sessions.get(t.session_id) : undefined;
    out.push({
      orderId: t.order_id,
      ticket: {
        ...view,
        orderCode: order.code,
        capability,
        personalized: names.get(t.ticket_type_id)?.personalized ?? false,
        ...(session ? { session } : {}),
        ...(pages && view.shareToken ? { shareUrl: pages.ticket(view.shareToken) } : {}),
        ...(byEmail.has(t.order_id) ? { byEmail: true as const } : {}),
      },
      sort: [order.created_at, order.id, t.position],
    });
  }
  out.sort(
    (a, b) =>
      a.sort[0].localeCompare(b.sort[0]) ||
      a.sort[1].localeCompare(b.sort[1]) ||
      a.sort[2] - b.sort[2],
  );
  return out.map(({ orderId, ticket }) => ({ orderId, ticket }));
}

/** Every ticket a device shows now, in `tx` of its organization. */
export async function deviceTickets(
  tx: Tx,
  site: DeviceTicketServiceOptions["site"],
  auth: DeviceAuth,
  locale?: string,
): Promise<DeviceTickets> {
  return { tickets: (await served(tx, site, auth, locale)).map((s) => s.ticket) };
}

const byEmailRefusal = () => new ServiceError("order_from_email", 409);

export function createDeviceTicketService(o: DeviceTicketServiceOptions): DeviceTicketService {
  const now = () => (o.now ?? Date.now)();

  const inOrg = <T>(auth: DeviceAuth, fn: (tx: Tx) => Promise<T>): Promise<T> =>
    withOrg(o.db, auth.orgId, fn);

  const tickets = (tx: Tx, auth: DeviceAuth, locale?: string) =>
    deviceTickets(tx, o.site, auth, locale);

  /**
   * The pass `ticketId` as a device's live claims give it with `manage`, with its order's locale:
   * 404 `claim_not_found` when none shows it, 403 `manage_token_required` for a view claim.
   */
  async function claimedPass(
    tx: Tx,
    auth: DeviceAuth,
    ticketId: string,
    locale: string | undefined,
  ): Promise<{ id: string; locale: string; fallback: string }> {
    if (!uuid.safeParse(ticketId).success) throw noClaim();
    const id = ticketId.toLowerCase();
    const [t] = (
      await tx.execute(sql`SELECT t.id, t.order_id, o.locale FROM tickets t
        JOIN orders o ON o.id = t.order_id
        WHERE t.id = ${id} AND t.event_id = ${auth.eventId} AND t.booked_with IS NULL`)
    ).rows as { id: string; order_id: string; locale: string | null }[];
    if (!t) throw noClaim();
    const direct = (await liveTicketClaims(tx, auth)).get(t.id);
    const byOrder = (await liveOrderClaims(tx, auth)).includes(t.order_id);
    if (!direct && !byOrder) throw noClaim();
    if (!byOrder && direct !== "manage") throw new ServiceError("manage_token_required", 403);
    const fallback = await defaultLocale(tx, auth.eventId);
    return { id: t.id, locale: locale ?? t.locale ?? fallback, fallback };
  }

  return {
    async claimOrder(auth, body, locale) {
      const token = parseAccessToken(body.token);
      if (!token || token.kind !== "order") throw notFound();
      return inOrg(auth, async (tx) => {
        const [order] = (
          await tx.execute(sql`SELECT id, event_id, access_secret, token_version,
              anonymized_at IS NOT NULL AS anonymized
            FROM orders WHERE id = ${token.id}`)
        ).rows as {
          id: string;
          event_id: string;
          access_secret: string;
          token_version: number;
          anonymized: boolean;
        }[];
        if (
          !order ||
          order.event_id !== auth.eventId ||
          !tokenMatches(token, {
            id: order.id,
            accessSecret: order.access_secret,
            tokenVersion: order.token_version,
          })
        ) {
          throw notFound();
        }
        if (order.anonymized) throw new ServiceError("order_anonymized", 409);
        await tx.execute(sql`INSERT INTO device_orders (org_id, device_id, order_id,
            claimed_token_version)
          VALUES (${auth.orgId}, ${auth.deviceId}, ${order.id}, ${order.token_version})
          ON CONFLICT (device_id, order_id)
          DO UPDATE SET claimed_token_version = EXCLUDED.claimed_token_version`);
        const all = await served(tx, o.site, auth, locale);
        return {
          tickets: all.map((s) => s.ticket),
          claimed: all.filter((s) => s.orderId === order.id).map((s) => s.ticket.id),
        };
      });
    },

    async claimTicket(auth, body, locale) {
      const token = parseAccessToken(body.token);
      if (!token || token.kind === "order") throw notFound();
      const capability: DeviceCapability = token.kind;
      return inOrg(auth, async (tx) => {
        const [t] = (
          await tx.execute(sql`SELECT t.id, t.event_id, t.order_id, t.access_secret,
              t.token_version, o.anonymized_at IS NOT NULL AS anonymized
            FROM tickets t JOIN orders o ON o.id = t.order_id WHERE t.id = ${token.id}`)
        ).rows as {
          id: string;
          event_id: string;
          order_id: string;
          access_secret: string;
          token_version: number;
          anonymized: boolean;
        }[];
        if (
          !t ||
          t.event_id !== auth.eventId ||
          !tokenMatches(token, {
            id: t.id,
            accessSecret: t.access_secret,
            tokenVersion: t.token_version,
          })
        ) {
          throw notFound();
        }
        if (t.anonymized) throw new ServiceError("order_anonymized", 409);
        // A live manage claim stays manage; a claim of a revoked link takes the new link's kind.
        await tx.execute(sql`INSERT INTO device_tickets (org_id, device_id, ticket_id, order_id,
            claimed_token_version, capability)
          VALUES (${auth.orgId}, ${auth.deviceId}, ${t.id}, ${t.order_id}, ${t.token_version},
            ${capability})
          ON CONFLICT (device_id, ticket_id) DO UPDATE SET
            capability = CASE WHEN device_tickets.claimed_token_version
                = EXCLUDED.claimed_token_version AND device_tickets.capability = 'manage'
              THEN 'manage' ELSE EXCLUDED.capability END,
            claimed_token_version = EXCLUDED.claimed_token_version`);
        const all = await served(tx, o.site, auth, locale);
        return {
          tickets: all.map((s) => s.ticket),
          claimed: all
            .filter((s) => s.ticket.id === t.id || s.ticket.bookedWith === t.id)
            .map((s) => s.ticket.id),
        };
      });
    },

    async claimCode(auth, body, locale) {
      const hash = claimCodeHash(body.code);
      const since = new Date(now() - CLAIM_CODE_TTL_MS).toISOString();
      return inOrg(auth, async (tx) => {
        // The code is this install's from its first ask: the checkout's order is tied to it as
        // soon as it is held (`attach.ts`). A code another install named is none of this one's.
        await tx.execute(sql`INSERT INTO device_checkouts (org_id, device_id, claim_hash)
          VALUES (${auth.orgId}, ${auth.deviceId}, ${hash})
          ON CONFLICT (org_id, claim_hash) DO NOTHING`);
        const [named] = (
          await tx.execute(sql`SELECT device_id FROM device_checkouts WHERE claim_hash = ${hash}`)
        ).rows as { device_id: string }[];
        if (named && named.device_id !== auth.deviceId) return { state: "ended" as const };
        // The order holding the code: a paid one first, then one still held or paying.
        const [order] = (
          await tx.execute(sql`SELECT id, state, claim_hash, claimed_by_device, token_version,
              anonymized_at IS NOT NULL AS anonymized, created_at > ${since}::timestamptz AS fresh
            FROM orders WHERE event_id = ${auth.eventId} AND claim_hash = ${hash}
            ORDER BY state = 'paid' DESC, state IN ('held', 'pending') DESC, created_at DESC
            LIMIT 1`)
        ).rows as {
          id: string;
          state: string;
          claim_hash: string;
          claimed_by_device: string | null;
          token_version: number;
          anonymized: boolean;
          fresh: boolean;
        }[];
        if (!order || !hashesMatch(order.claim_hash, hash)) return { state: "waiting" as const };
        const mine = order.claimed_by_device === auth.deviceId;
        if (order.claimed_by_device && !mine) return { state: "ended" as const };
        if (order.anonymized || (!mine && !order.fresh)) return { state: "ended" as const };
        if (order.state !== "held" && order.state !== "pending" && order.state !== "paid") {
          return { state: "ended" as const };
        }
        // An order held before the install named the code is tied to it now, as a hold made
        // after is: as the order's link claims it; a claim the install already has stays as it is.
        if (!mine && !(await attachToCheckoutDevice(tx, order.id))) {
          // Another install took it in the meantime.
          return { state: "ended" as const };
        }
        if (order.state !== "paid") return { state: "waiting" as const };
        const all = await served(tx, o.site, auth, locale);
        return {
          state: "claimed" as const,
          tickets: all.map((s) => s.ticket),
          claimed: all.filter((s) => s.orderId === order.id).map((s) => s.ticket.id),
        };
      });
    },

    list(auth, locale) {
      return inOrg(auth, (tx) => tickets(tx, auth, locale));
    },

    async dropOrder(auth, orderId) {
      if (!uuid.safeParse(orderId).success) throw noClaim();
      await inOrg(auth, async (tx) => {
        if (await fromEmail(tx, auth, orderId.toLowerCase())) throw byEmailRefusal();
        const a = await tx.execute(sql`DELETE FROM device_orders
          WHERE device_id = ${auth.deviceId} AND order_id = ${orderId.toLowerCase()}`);
        const b = await tx.execute(sql`DELETE FROM device_tickets
          WHERE device_id = ${auth.deviceId} AND order_id = ${orderId.toLowerCase()}`);
        if (!a.rowCount && !b.rowCount) throw noClaim();
      });
    },

    async dropTicket(auth, ticketId) {
      if (!uuid.safeParse(ticketId).success) throw noClaim();
      const id = ticketId.toLowerCase();
      await inOrg(auth, async (tx) => {
        const [t] = (
          await tx.execute(sql`SELECT id, order_id, booked_with FROM tickets
            WHERE id = ${id} AND event_id = ${auth.eventId}`)
        ).rows as { id: string; order_id: string; booked_with: string | null }[];
        if (!t) throw noClaim();
        if (await fromEmail(tx, auth, t.order_id)) throw byEmailRefusal();
        const own = await tx.execute(sql`DELETE FROM device_tickets
          WHERE device_id = ${auth.deviceId} AND ticket_id = ${t.id}`);
        const [order] = (
          await tx.execute(sql`SELECT o.token_version = d.claimed_token_version AS live
            FROM device_orders d JOIN orders o ON o.id = d.order_id
            WHERE d.device_id = ${auth.deviceId} AND d.order_id = ${t.order_id}`)
        ).rows as { live: boolean }[];
        const pass = t.booked_with ? (await liveTicketClaims(tx, auth)).has(t.booked_with) : false;
        if (t.booked_with && (order?.live || pass)) {
          // It shows through its pass: removing it alone would not hide it.
          if (!own.rowCount) throw new ServiceError("booking_of_pass", 409);
          return;
        }
        if (!order) {
          if (!own.rowCount) throw noClaim();
          return;
        }
        await tx.execute(sql`DELETE FROM device_orders
          WHERE device_id = ${auth.deviceId} AND order_id = ${t.order_id}`);
        if (!order.live) return;
        // The order's other tickets stay, each claimed as the order's link claimed it: manage, at
        // its own token version. Bookings come with their passes.
        await tx.execute(sql`INSERT INTO device_tickets (org_id, device_id, ticket_id, order_id,
            claimed_token_version, capability)
          SELECT ${auth.orgId}, ${auth.deviceId}, x.id, x.order_id, x.token_version, 'manage'
          FROM tickets x WHERE x.order_id = ${t.order_id} AND x.id <> ${t.id}
            AND x.booked_with IS NULL
          ON CONFLICT (device_id, ticket_id) DO UPDATE SET capability = 'manage',
            claimed_token_version = EXCLUDED.claimed_token_version`);
      });
    },

    passSessions(auth, ticketId, locale) {
      return inOrg(auth, async (tx) => {
        const pass = await claimedPass(tx, auth, ticketId, locale);
        return passSessions(tx, {
          passId: pass.id,
          locale: pass.locale,
          fallback: pass.fallback,
          now: now(),
        });
      });
    },

    async book(auth, ticketId, body, sender, locale) {
      if (!uuid.safeParse(ticketId).success) throw noClaim();
      return o.orders.passBooking(auth, ticketId.toLowerCase(), sender, async (tx, d) => {
        const pass = await claimedPass(tx, auth, ticketId, locale);
        await bookSession(tx, d.signer, {
          passId: pass.id,
          sessionId: body.sessionId.toLowerCase(),
          locale: pass.locale,
          fallback: pass.fallback,
          now: d.now,
        });
        return tickets(tx, auth, locale);
      });
    },

    async cancelBooking(auth, ticketId, bookingId, sender, locale) {
      if (!uuid.safeParse(ticketId).success) throw noClaim();
      if (!uuid.safeParse(bookingId).success) throw new ServiceError("booking_not_found", 404);
      return o.orders.passBooking(auth, ticketId.toLowerCase(), sender, async (tx, d) => {
        const pass = await claimedPass(tx, auth, ticketId, locale);
        await cancelBooking(tx, {
          passId: pass.id,
          bookingId: bookingId.toLowerCase(),
          now: d.now,
        });
        return tickets(tx, auth, locale);
      });
    },
  };
}
