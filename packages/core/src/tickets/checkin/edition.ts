/** The edition a list, a device or a scan belongs to. */
import type { Tx } from "@openodeon/db";
import { dayStart, nextDate, uuid } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../../errors.ts";

export interface EditionRow {
  id: string;
  event_id: string;
  time_zone: string;
  day_starts_at: string | null;
  starts_on: string | null;
  ends_on: string | null;
}

/** The instant an edition ends: the start of the day after its last. */
export function editionEnd(e: EditionRow): number | null {
  if (!e.starts_on) return null;
  return dayStart(nextDate(e.ends_on ?? e.starts_on), e.time_zone, e.day_starts_at ?? "00:00");
}

export async function editionRow(tx: Tx, id: string): Promise<EditionRow | null> {
  const [e] = (
    await tx.execute(sql`SELECT id, event_id, time_zone, day_starts_at::text AS day_starts_at,
        starts_on::text AS starts_on, ends_on::text AS ends_on
      FROM editions WHERE id = ${id} AND deleted_at IS NULL`)
  ).rows as unknown as EditionRow[];
  if (!e) return null;
  return { ...e, day_starts_at: e.day_starts_at ? e.day_starts_at.slice(0, 5) : null };
}

export async function staffEdition(tx: Tx, id: unknown): Promise<EditionRow> {
  if (typeof id !== "string" || !uuid.safeParse(id).success) {
    throw new ServiceError("invalid_query", 400, { field: "edition" });
  }
  const e = await editionRow(tx, id);
  if (!e) throw new ServiceError("edition_not_found", 404);
  return e;
}
