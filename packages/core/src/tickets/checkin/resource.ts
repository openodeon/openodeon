/** The `checkin-lists` resource: its hooks and filters, and the lists the server makes itself. */
import type { Tx } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { ServiceError } from "../../errors.ts";
import type { ListFilterSpec, ResourceHooks } from "../../resources/define.ts";

/**
 * A session's or an edition's own list is the server's (`automatic`): staff change its name,
 * types, window and fast mode, never delete it (409 `automatic_list`). What a list admits does not change. A day
 * lies within the edition's dates (422 `day_outside_edition`); a session is of the edition.
 * A list with scans is never removed for good (409 `in_use`).
 */
export const checkInListHooks: ResourceHooks = {
  select: sql`t.automatic AS _automatic`,
  read(row, doc) {
    if (row._automatic === true) doc.automatic = true;
  },
  async check({ w, op, owner, doc, prev }) {
    if (op === "delete") {
      if (prev?.automatic === true) throw new ServiceError("automatic_list", 409);
      return;
    }
    if (op !== "create") return;
    if (typeof doc.day === "string") {
      const [e] = (
        await w.tx.execute(sql`SELECT starts_on::text AS starts_on, ends_on::text AS ends_on
          FROM editions WHERE id = ${owner.editionId!}`)
      ).rows as { starts_on: string | null; ends_on: string | null }[];
      const last = e?.ends_on ?? e?.starts_on;
      if (!e?.starts_on || doc.day < e.starts_on || doc.day > last!) {
        throw new ServiceError("day_outside_edition", 422, { field: "day" });
      }
    }
    if (typeof doc.sessionId === "string") {
      const [s] = (
        await w.tx.execute(sql`SELECT 1 FROM sessions WHERE id = ${doc.sessionId}
          AND edition_id = ${owner.editionId!} AND deleted_at IS NULL`)
      ).rows;
      if (!s) throw new ServiceError("reference_not_found", 422, { field: "sessionId" });
    }
  },
  async purge({ w, doc }) {
    const [used] = (
      await w.tx.execute(
        sql`SELECT 1 FROM checkin_scans WHERE list_id = ${doc.id as string} LIMIT 1`,
      )
    ).rows;
    if (used) throw new ServiceError("in_use", 409);
  },
};

export const checkInListFilters: Record<string, ListFilterSpec> = {
  session: {
    type: "uuid",
    description: "Only the lists of this session (uuid).",
    where: (v) => sql`t.session_id = ${v}`,
  },
  admits: {
    type: ["edition", "day", "session"],
    description: "Only the lists that admit the edition, a day, or a session.",
    where: (v) => sql`t.admits = ${v}`,
  },
};

/** Makes a session's own list, when it has none: called when its sales are made or restored. */
export async function ensureSessionList(
  tx: Tx,
  orgId: string,
  owner: { eventId: string; editionId: string },
  sessionId: string,
): Promise<void> {
  await tx.execute(sql`INSERT INTO checkin_lists (org_id, event_id, edition_id, admits,
      session_id, automatic, schema_version)
    VALUES (${orgId}, ${owner.eventId}, ${owner.editionId}, 'session', ${sessionId}, true, 1)
    ON CONFLICT (session_id) WHERE automatic AND deleted_at IS NULL DO NOTHING`);
}

/**
 * Makes an edition's own list (`admits: edition`, no window), when it has none, once its sales are
 * open and it has a published `edition` or `days` admission type: called after its ticket settings
 * and its types are written. One live per edition, by the partial unique index.
 */
export async function ensureEditionList(
  tx: Tx,
  orgId: string,
  owner: { eventId: string; editionId: string },
): Promise<void> {
  await tx.execute(sql`INSERT INTO checkin_lists (org_id, event_id, edition_id, admits, automatic,
      schema_version)
    SELECT ${orgId}, ${owner.eventId}, ${owner.editionId}, 'edition', true, 1
    WHERE EXISTS (SELECT 1 FROM ticket_settings WHERE edition_id = ${owner.editionId}
        AND deleted_at IS NULL AND sales_open)
      AND EXISTS (SELECT 1 FROM ticket_types WHERE edition_id = ${owner.editionId}
        AND deleted_at IS NULL AND status = 'published' AND kind = 'admission'
        AND scope IN ('edition', 'days'))
    ON CONFLICT (edition_id) WHERE automatic AND admits = 'edition' AND deleted_at IS NULL
    DO NOTHING`);
}

/** Whether a ticket was admitted on any list and the scan stands. */
export async function ticketCheckedIn(tx: Tx, ticketId: string): Promise<boolean> {
  const [r] = (
    await tx.execute(sql`SELECT 1 FROM checkin_scans
      WHERE ticket_id = ${ticketId} AND undone_at IS NULL LIMIT 1`)
  ).rows;
  return r !== undefined;
}
