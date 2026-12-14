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
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { ServiceError } from "../errors.ts";
import {
  editionCurrency,
  editionPools,
  editionTypes,
  saleEdition,
  sessionSaleInputs,
} from "./derive.ts";
import { publicEvent, ticketEdition } from "./orders/access.ts";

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
  const owner = await publicEvent(db, eventId);
  return withOrg(db, owner.orgId, async (tx) => {
    const found = await ticketEdition(tx, eventId, opts.editionId);
    const editionId = found.id;
    const closed: EventAvailability = {
      eventId: owner.eventId,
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

    const sessions: EventAvailability["sessions"] = {};
    for (const input of await sessionSaleInputs(tx, editionId, now)) {
      const sale = sessionSales({ ...input, currency, types, pools });
      const at = sessionAvailabilityAt(sale, input.session.cancelledAt !== undefined, now);
      sessions[input.session.id] = at;
    }
    return { eventId: owner.eventId, editionId, open: true, sessions, ticketTypes };
  });
}
