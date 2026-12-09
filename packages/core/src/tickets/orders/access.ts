/** Who a buyer's request reaches: the event it is addressed through, what its token opens. */
import type { Db, Tx } from "@openodeon/db";
import { parseAccessToken, uuid } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import { ServiceError } from "../../errors.ts";
import { publicLookup } from "../../organizations/suspension.ts";
import { findOrder, lockOrder, type OrderRow } from "../lifecycle.ts";
import { tokenMatches } from "../tokens.ts";

export const notFound = () => new ServiceError("order_not_found", 404);

export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input ?? {});
  if (!r.success) {
    const field = r.error.issues[0]?.path.map(String).join(".");
    throw new ServiceError("invalid_body", 400, field ? { field } : {});
  }
  return r.data;
}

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
