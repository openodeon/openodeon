/**
 * The work of the content jobs, without the job runner: apps/server defines the
 * tasks and calls these with a transaction scoped to the job's organization. Each one is
 * idempotent, so a retried job repeats nothing that already happened.
 */
import type { Tx } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { systemCaller } from "./access/context.ts";
import { resourceDefs } from "./resources/defs.ts";
import { auditIn } from "./write/path.ts";

/**
 * Tables of entities with `status`, which a scheduled `publishedAt` makes public. Not pages: a
 * page goes live with a publish of the site, and its feed serves the live version.
 */
const SCHEDULED_TABLES = resourceDefs
  .filter((d) => d.hasStatus && d.name !== "pages")
  .map((d) => d.tableName);

/**
 * Touches every item whose `publishedAt` has passed but that was last written before it, so it
 * moves up its feed and clients that had its tombstone get it back with a later `updatedAt`. A
 * touched row's `updatedAt` is then after its `publishedAt`, which is what makes running this again
 * do nothing. The touch of a lineup or activity entry moves the sessions naming its participant
 * or activity up their feed too (`odeon_lineup_entry_changed`, `odeon_activity_entry_changed`),
 * since their items list only what is public.
 */
export async function publishScheduled(tx: Tx, orgId: string): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const table of SCHEDULED_TABLES) {
    const t = sql.raw(table);
    const r = await tx.execute(sql`
      UPDATE ${t} SET seq = seq
      WHERE status = 'published' AND published_at IS NOT NULL AND published_at <= now()
        AND updated_at < published_at AND deleted_at IS NULL
      RETURNING id`);
    if (r.rows.length) counts[table] = r.rows.length;
  }
  if (Object.keys(counts).length) {
    await auditIn(tx, systemCaller(orgId), {
      action: "content.publish_scheduled",
      summary: { touched: counts },
    });
  }
  return counts;
}
