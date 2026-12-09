/**
 * Where the apps of a deleted organization went. Deleting an organization records its
 * events in `moved_events`, with their editions' ids, and the deletion's `moved_to`, the API
 * address on the install that imported it. Until the deletion's `moved_until` the server answers
 * an app's request for one of those events `308` to the same path there (`apps/server/src/moved.ts`).
 */
import type { Db, Tx } from "@openodeon/db";
import { sql } from "drizzle-orm";

/** How long an install keeps sending a moved organization's apps on: the apps' support window. */
export const MOVED_MONTHS_DEFAULT = 24;

/** Records the organization's events and their editions' ids, in the deletion's transaction. */
export async function recordMovedEvents(tx: Tx, orgId: string): Promise<void> {
  await tx.execute(sql`INSERT INTO moved_events (event_id, organization_id, edition_ids)
    SELECT e.id, e.org_id,
      coalesce((SELECT array_agg(d.id ORDER BY d.id) FROM editions d WHERE d.event_id = e.id), '{}')
    FROM events e WHERE e.org_id = ${orgId}
    ON CONFLICT (event_id) DO NOTHING`);
}

/**
 * Every event and edition id whose apps are sent on, with the address: deletions with `moved_to`
 * whose `moved_until` has not passed.
 */
export async function movedAddresses(db: Db): Promise<Map<string, string>> {
  const rows = (
    await db.execute(sql`SELECT m.event_id::text AS event_id, m.edition_ids::text[] AS edition_ids,
        d.moved_to
      FROM moved_events m JOIN organization_deletions d USING (organization_id)
      WHERE d.moved_to IS NOT NULL AND d.moved_until > now()`)
  ).rows as { event_id: string; edition_ids: string[]; moved_to: string }[];
  const out = new Map<string, string>();
  for (const r of rows) {
    out.set(r.event_id, r.moved_to);
    for (const e of r.edition_ids) out.set(e, r.moved_to);
  }
  return out;
}

/** Removes the events of deletions past `moved_until`; answers how many. */
export async function deleteExpiredMovedEvents(db: Db): Promise<number> {
  const r = await db.execute(sql`DELETE FROM moved_events m USING organization_deletions d
    WHERE d.organization_id = m.organization_id AND d.moved_until <= now()`);
  return r.rowCount ?? 0;
}
