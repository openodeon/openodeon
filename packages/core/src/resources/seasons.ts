/**
 * What differs for seasons: only a venue has them (`422 season_venue_only` on `eventId`), and two
 * live seasons of an event never share a day (`409 season_overlap` on `startsOn`). Both hold for
 * every write that makes a season live: a create, an update and a restore. The event's row is
 * locked first, so two writes of its seasons take turns.
 *
 * A season is named by a query's `seasonId` and nothing else. Deleting one that a block's query
 * names is allowed, as deleting a category is: the block then shows no session.
 */
import { sql } from "drizzle-orm";
import { ServiceError } from "../errors.ts";
import type { HookArgs, ResourceHooks } from "./define.ts";

export const seasonHooks: ResourceHooks = {
  async check({ w, op, owner, doc }: HookArgs) {
    if (op !== "create" && op !== "update" && op !== "restore") return;
    if (!owner.perpetual) {
      throw new ServiceError("season_venue_only", 422, { field: "eventId" });
    }
    await w.tx.execute(sql`SELECT 1 FROM events WHERE id = ${owner.eventId} FOR UPDATE`);
    const overlap = await w.tx.execute(sql`SELECT 1 FROM seasons
      WHERE event_id = ${owner.eventId} AND deleted_at IS NULL AND id <> ${doc.id as string}
        AND starts_on <= ${doc.endsOn as string}::date AND ends_on >= ${doc.startsOn as string}::date
      LIMIT 1`);
    if (overlap.rows.length) throw new ServiceError("season_overlap", 409, { field: "startsOn" });
  },
};
