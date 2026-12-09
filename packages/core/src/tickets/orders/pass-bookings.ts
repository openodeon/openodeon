/**
 * A pass's bookings (A9). A booking and a cancellation check the pass's and the sender's rate
 * limits, then run one transaction under admission control and a short `lock_timeout`
 * (`bookingTx`), in which `bookSession` and `cancelBooking` of `passes.ts` take the locks.
 */
import { withOrg, type Db, type Tx } from "@openodeon/db";
import { passBookSchema, uuid, type PassSessions, type TicketPage } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError, pgErrorCode } from "../../errors.ts";
import { truncateIp } from "../../forms/limits.ts";
import type { WindowLimiter } from "../../rate.ts";
import type { Admission } from "../admission.ts";
import { bookSession, cancelBooking, passSessions } from "../passes.ts";
import type { TicketSigner } from "../signing.ts";
import { tokenMatches } from "../tokens.ts";
import { notFound, parse, tokenOwner, type TokenOwner } from "./access.ts";
import {
  BOOKING_PASS_LIMIT,
  BOOKING_SENDER_LIMIT,
  BOOKING_WINDOW_MS,
  LOCK_TIMEOUT,
} from "./limits.ts";
import { ticketPage } from "./ticket-page.ts";
import type { OrderSender } from "./types.ts";
import { defaultLocale } from "./views.ts";

/** What a pass's bookings need of the service. */
export interface PassBookingDeps {
  db: Db;
  /** How the install addresses the website. */
  site: { baseDomain: string | null; siteUrl: string | null };
  signer: TicketSigner;
  now: () => number;
  limiter: WindowLimiter;
  admission: Admission;
}

/** The ticket a manage token opens, checked to book sessions; 403 with a view token. */
async function managedPass(db: Db, eventId: string, token: string): Promise<TokenOwner> {
  const who = await tokenOwner(db, eventId, token, ["view", "manage"]);
  if (who.kind !== "manage") throw new ServiceError("manage_token_required", 403);
  return who;
}

/** The ticket of `who`, its MAC checked (404 otherwise), with its order's locale. */
async function tokenTicket(
  tx: Tx,
  who: { id: string; kind: "order" | "view" | "manage"; mac: string },
  locale?: string,
): Promise<{ id: string; locale: string; fallback: string }> {
  const [t] = (
    await tx.execute(sql`SELECT t.id, t.access_secret, t.token_version, o.locale, o.event_id
      FROM tickets t JOIN orders o ON o.id = t.order_id WHERE t.id = ${who.id}`)
  ).rows as {
    id: string;
    access_secret: string;
    token_version: number;
    locale: string | null;
    event_id: string;
  }[];
  if (
    !t ||
    !tokenMatches(
      { kind: who.kind, mac: who.mac },
      { id: t.id, accessSecret: t.access_secret, tokenVersion: t.token_version },
    )
  ) {
    throw notFound();
  }
  const fallback = await defaultLocale(tx, t.event_id);
  return { id: t.id, locale: locale ?? t.locale ?? fallback, fallback };
}

/** Bookings and cancellations per pass and per sender prefix, in each process's memory. */
function bookingRate(
  limiter: WindowLimiter,
  eventId: string,
  passId: string,
  sender: OrderSender,
): void {
  const prefix = truncateIp(sender.address) ?? "";
  for (const [key, limit] of [
    [`b p ${passId}`, BOOKING_PASS_LIMIT],
    [`b s ${eventId.toLowerCase()} ${prefix}`, BOOKING_SENDER_LIMIT],
  ] as const) {
    const r = limiter.hit(key, limit, BOOKING_WINDOW_MS);
    if (!r.ok) throw new ServiceError("rate_limited", 429, { retryAfter: r.retryAfter });
  }
}

/** `fn` in a booking's transaction: admission control and a short lock timeout. */
async function bookingTx<T>(
  deps: Pick<PassBookingDeps, "db" | "admission">,
  eventId: string,
  orgId: string,
  fn: (tx: Tx) => Promise<T>,
): Promise<T> {
  try {
    return await deps.admission.run(eventId.toLowerCase(), true, () =>
      withOrg(deps.db, orgId, async (tx) => {
        await tx.execute(sql.raw(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`));
        return fn(tx);
      }),
    );
  } catch (err) {
    if (pgErrorCode(err) === "55P03") throw new ServiceError("sales_busy", 429, { retryAfter: 1 });
    throw err;
  }
}

/** What a pass books (A9), with a manage token. */
export async function passSessionsOf(
  deps: Pick<PassBookingDeps, "db" | "now">,
  eventId: string,
  token: string,
  locale?: string,
): Promise<PassSessions> {
  const who = await managedPass(deps.db, eventId, token);
  return withOrg(deps.db, who.orgId, async (tx) => {
    const t = await tokenTicket(tx, who, locale);
    return passSessions(tx, {
      passId: t.id,
      locale: t.locale,
      fallback: t.fallback,
      now: deps.now(),
    });
  });
}

/** Books a session with a pass, with its manage token: answers the pass's page. */
export async function book(
  deps: PassBookingDeps,
  eventId: string,
  token: string,
  input: unknown,
  sender: OrderSender,
  locale?: string,
): Promise<TicketPage> {
  const who = await managedPass(deps.db, eventId, token);
  const body = parse(passBookSchema, input);
  bookingRate(deps.limiter, eventId, who.id, sender);
  return bookingTx(deps, eventId, who.orgId, async (tx) => {
    const t = await tokenTicket(tx, who, locale);
    await bookSession(tx, deps.signer, {
      passId: t.id,
      sessionId: body.sessionId.toLowerCase(),
      locale: t.locale,
      fallback: t.fallback,
      now: deps.now(),
    });
    return ticketPage(tx, deps.site, who, locale);
  });
}

/** Cancels a booking of a pass, with its manage token: answers the pass's page. */
export async function cancelPassBooking(
  deps: PassBookingDeps,
  eventId: string,
  token: string,
  bookingId: string,
  sender: OrderSender,
  locale?: string,
): Promise<TicketPage> {
  const who = await managedPass(deps.db, eventId, token);
  if (!uuid.safeParse(bookingId).success) throw new ServiceError("booking_not_found", 404);
  bookingRate(deps.limiter, eventId, who.id, sender);
  return bookingTx(deps, eventId, who.orgId, async (tx) => {
    const t = await tokenTicket(tx, who, locale);
    await cancelBooking(tx, {
      passId: t.id,
      bookingId: bookingId.toLowerCase(),
      now: deps.now(),
    });
    return ticketPage(tx, deps.site, who, locale);
  });
}

/**
 * `fn` as a booking or a cancellation of pass `passId` runs, for a pass reached otherwise than by
 * its manage token: the rate limits, then the booking's transaction.
 */
export function passBooking<T>(
  deps: PassBookingDeps,
  ev: { orgId: string; eventId: string },
  passId: string,
  sender: OrderSender,
  fn: (tx: Tx, deps: { signer: TicketSigner; now: number }) => Promise<T>,
): Promise<T> {
  bookingRate(deps.limiter, ev.eventId, passId, sender);
  return bookingTx(deps, ev.eventId, ev.orgId, (tx) =>
    fn(tx, { signer: deps.signer, now: deps.now() }),
  );
}
