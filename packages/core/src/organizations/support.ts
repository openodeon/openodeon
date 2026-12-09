/**
 * Support access: the end of a time-boxed membership. A membership with
 * `support_expires_at` in the past grants nothing: the management API, MCP and Better Auth's
 * organization endpoints check it on each request (`endExpiredSupport` for the caller), and the
 * `organizations.support_expire` job removes the ones nobody touched. Each removal writes
 * `support_access.end` (source `operator`, reason `expired`) to the organization's log in the same
 * transaction, once: deleting the row is what claims it.
 */
import { schema, type Db } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { isoSql, trimInstant } from "../time.ts";

/** Removes expired support memberships (of one user, or all) and logs each end. */
export async function endExpiredSupport(db: Db, userId?: string): Promise<number> {
  const due = (
    await db.execute(sql`SELECT id FROM members
      WHERE support_expires_at IS NOT NULL AND support_expires_at <= now()
        AND (${userId ?? null}::text IS NULL OR user_id = ${userId ?? null})`)
  ).rows as { id: string }[];
  let ended = 0;
  for (const { id } of due) {
    await db.transaction(async (tx) => {
      const [r] = (
        await tx.execute(sql`DELETE FROM members m
          WHERE m.id = ${id} AND m.support_expires_at <= now()
          RETURNING m.organization_id, m.user_id, ${isoSql("m.support_expires_at")} AS ended_at,
            (SELECT u.email FROM users u WHERE u.id = m.user_id) AS email`)
      ).rows as {
        organization_id: string;
        user_id: string;
        ended_at: string;
        email: string | null;
      }[];
      if (!r) return;
      ended++;
      await tx.execute(sql`SELECT set_config('odeon.org_id', ${r.organization_id}, true)`);
      await tx.insert(schema.auditLog).values({
        orgId: r.organization_id,
        actorUserId: null,
        source: "operator",
        clientName: null,
        action: "support_access.end",
        entityType: "member",
        entityId: id,
        summary: {
          email: r.email,
          userId: r.user_id,
          reason: "expired",
          endedAt: trimInstant(r.ended_at),
        },
      });
    });
  }
  return ended;
}
