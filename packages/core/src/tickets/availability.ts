/**
 * `GET /v1/events/{id}/availability`: where the tickets of an edition stand now, as states and
 * never counts, for the checkout page, the website and the apps. Public: the event's id is the
 * address. The server keeps each answer in memory for a short time (`apps/server`), apart from the
 * feeds and their notifications, so a sale changes no feed.
 *
 * It covers the edition asked for, else the event's current edition, while its event has the
 * `tickets` product and its ticket settings have sales open; otherwise `open` is false and nothing
 * is listed. Listed are:
 *
 * - `sessions`: each session that sells natively and has not ended (its end, else its start, is
 *   to come, or it has neither), with its state and the state of each type sold for it;
 * - `ticketTypes`: each published type of the `edition` and `days` scopes.
 *
 * Hidden types are never listed. Unlike the sessions feed, every state here is of the moment: a
 * sale not open yet is `comingSoon`, one over is `ended`, and a cancelled session is `ended`. A
 * pass's or day ticket's sale is over by `passSaleUntil` of the schema: at its `saleUntil`, and
 * at the latest when its last day, or the edition, ends.
 */
import { withOrg, type Db } from "@openodeon/db";
import {
  editionTypeAvailability,
  SESSION_AVAILABILITIES,
  sessionAvailabilityAt,
  sessionSales,
  uuid,
  type SessionTicketOverride,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { ServiceError } from "../errors.ts";
import { publicLookup } from "../organizations/suspension.ts";
import {
  editionCurrency,
  editionPools,
  editionTypes,
  priceListRows,
  saleEdition,
  sessionTimes,
} from "./derive.ts";

const state = z.enum(SESSION_AVAILABILITIES);

export const eventAvailabilitySchema = z
  .object({
    eventId: z.string(),
    editionId: z.string().nullable().describe("The edition the states are of; null for none."),
    open: z
      .boolean()
      .describe(
        "Whether the edition sells: its event has the `tickets` product and its sales are open.",
      ),
    sessions: z
      .record(
        z.string(),
        z.object({
          availability: state
            .optional()
            .describe("The best state of its public types; absent when it sells none."),
          types: z.record(z.string(), state).describe("By ticket type id."),
        }),
      )
      .describe("By session id: the sessions that sell natively and have not ended."),
    ticketTypes: z
      .record(z.string(), state)
      .describe("By ticket type id: the public types of the `edition` and `days` scopes."),
  })
  .meta({ id: "EventAvailability" });
export type EventAvailability = z.infer<typeof eventAvailabilitySchema>;

/**
 * The availability of `eventId`'s edition at `now`: `editionId` when given (an edition of the
 * event), else its current one. 404 `event_not_found` for an event that is not live,
 * `edition_not_found` for an edition not of it.
 */
export async function eventAvailability(
  db: Db,
  eventId: string,
  opts: { editionId?: string; now?: number } = {},
): Promise<EventAvailability> {
  const now = opts.now ?? Date.now();
  if (!uuid.safeParse(eventId).success) throw new ServiceError("event_not_found", 404);
  if (opts.editionId !== undefined && !uuid.safeParse(opts.editionId).success) {
    throw new ServiceError("edition_not_found", 404);
  }
  const [owner] = await publicLookup<{ org_id: string; event_id: string }>(
    db,
    sql`odeon_public_event_by_id(${eventId})`,
  );
  if (!owner) throw new ServiceError("event_not_found", 404);
  return withOrg(db, owner.org_id, async (tx) => {
    const [found] = (
      await tx.execute(
        opts.editionId === undefined
          ? sql`SELECT odeon_current_edition(${eventId}) AS id,
              (odeon_event_products(${eventId}) ->> 'tickets')::boolean AS tickets`
          : sql`SELECT id, (odeon_event_products(${eventId}) ->> 'tickets')::boolean AS tickets
              FROM editions WHERE id = ${opts.editionId} AND event_id = ${eventId}
                AND deleted_at IS NULL`,
      )
    ).rows as { id: string | null; tickets: boolean }[];
    if (!found) throw new ServiceError("edition_not_found", 404);
    const editionId = found.id;
    const closed: EventAvailability = {
      eventId: owner.event_id,
      editionId,
      open: false,
      sessions: {},
      ticketTypes: {},
    };
    if (!editionId || !found.tickets) return closed;
    const [settings] = (
      await tx.execute(sql`SELECT sales_open FROM ticket_settings
        WHERE edition_id = ${editionId} AND deleted_at IS NULL`)
    ).rows as { sales_open: boolean | null }[];
    const currency = await editionCurrency(tx, editionId);
    if (!settings?.sales_open || !currency) return closed;

    const types = (await editionTypes(tx, editionId)).filter(
      (t) => t.status === "published" && !t.hidden,
    );
    const pools = await editionPools(tx, editionId);
    const edition = (await saleEdition(tx, editionId))!;
    const ticketTypes: Record<string, (typeof SESSION_AVAILABILITIES)[number]> = {};
    for (const t of types) {
      if (t.scope !== "session") {
        ticketTypes[t.id] = editionTypeAvailability(t, edition, pools, now);
      }
    }

    const sales = (
      await tx.execute(sql`SELECT st.session_id, st.price_list_id, st.overrides
        FROM session_tickets st JOIN sessions s ON s.id = st.session_id
        WHERE st.edition_id = ${editionId} AND st.deleted_at IS NULL AND s.deleted_at IS NULL
          AND s.status = 'published' AND (s.published_at IS NULL OR s.published_at <= now())
          AND (coalesce(s.ends_at, s.starts_at) IS NULL
            OR coalesce(s.ends_at, s.starts_at) > ${new Date(now).toISOString()}::timestamptz)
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
    const sessions: EventAvailability["sessions"] = {};
    for (const r of sales) {
      const session = times.get(r.session_id)!;
      const sale = sessionSales({
        session,
        currency,
        ...(r.price_list_id && lists.has(r.price_list_id)
          ? { prices: lists.get(r.price_list_id)! }
          : {}),
        ...(r.overrides ? { overrides: r.overrides } : {}),
        types,
        pools,
      });
      const at = sessionAvailabilityAt(sale, session.cancelledAt !== undefined, now);
      sessions[r.session_id] = at;
    }
    return { eventId: owner.event_id, editionId, open: true, sessions, ticketTypes };
  });
}
