/** Who a buyer's request reaches: the event it is addressed through, what its token opens. */
import type { Db, Tx } from "@openodeon/db";
import { parseAccessToken, uuid } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../../errors.ts";
import { publicLookup } from "../../organizations/suspension.ts";
import { findOrder, lockOrder, type OrderRow } from "../lifecycle.ts";
import { tokenMatches } from "../tokens.ts";

export const notFound = () => new ServiceError("order_not_found", 404);

/** The event `eventId` names and its organization; 404 `event_not_found`. */
export async function publicEvent(
  db: Db,
  eventId: string,
): Promise<{ orgId: string; eventId: string }> {
  if (!uuid.safeParse(eventId).success) throw new ServiceError("event_not_found", 404);
  const [owner] = await publicLookup<{ org_id: string; event_id: string }>(
    db,
    sql`odeon_public_event_by_id(${eventId})`,
  );
  if (!owner) throw new ServiceError("event_not_found", 404);
  return { orgId: owner.org_id, eventId: owner.event_id };
}

/**
 * The edition of `eventId` a buyer's request is about: `editionId` when given (an edition of the
 * event), else the event's current one (null for none), and whether the event has the `tickets`
 * product. 404 `edition_not_found` for an edition not of it. Runs in the event's organization.
 */
export async function ticketEdition(
  tx: Tx,
  eventId: string,
  editionId: string | undefined,
): Promise<{ id: string | null; tickets: boolean }> {
  const [found] = (
    await tx.execute(
      editionId === undefined
        ? sql`SELECT odeon_current_edition(${eventId}) AS id,
            (odeon_event_products(${eventId}) ->> 'tickets')::boolean AS tickets`
        : sql`SELECT id, (odeon_event_products(${eventId}) ->> 'tickets')::boolean AS tickets
            FROM editions WHERE id = ${editionId} AND event_id = ${eventId}
              AND deleted_at IS NULL`,
    )
  ).rows as { id: string | null; tickets: boolean }[];
  if (!found) throw new ServiceError("edition_not_found", 404);
  return found;
}

/** What an access token names, with its organization. */
export interface TokenOwner {
  orgId: string;
  id: string;
  kind: "order" | "view" | "manage";
  mac: string;
}

/** The org of what token names, checked to be of `eventId`. */
export async function tokenOwner(
  db: Db,
  eventId: string,
  token: string,
  kinds: readonly ("order" | "view" | "manage")[],
): Promise<TokenOwner> {
  const parsed = parseAccessToken(token);
  if (!parsed || !kinds.includes(parsed.kind) || !uuid.safeParse(eventId).success) throw notFound();
  const fn =
    parsed.kind === "order"
      ? sql`odeon_public_order(${parsed.id})`
      : sql`odeon_public_ticket(${parsed.id})`;
  const [row] = await publicLookup<{ org_id: string; event_id: string }>(db, fn);
  if (!row || row.event_id !== eventId.toLowerCase()) throw notFound();
  return { orgId: row.org_id, ...parsed };
}

/** The order a token opens, locked or not; 404 unless its MAC matches. */
export async function orderByToken(
  tx: Tx,
  id: string,
  mac: string,
  lock: boolean,
): Promise<OrderRow> {
  const order = lock ? await lockOrder(tx, id) : await findOrder(tx, id);
  if (
    !order ||
    !tokenMatches(
      { kind: "order", mac },
      { id: order.id, accessSecret: order.access_secret, tokenVersion: order.token_version },
    )
  ) {
    throw notFound();
  }
  return order;
}
