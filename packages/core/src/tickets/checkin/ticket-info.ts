/** What a scanner or staff see of a ticket, and the search of a list's tickets. */
import type { Tx } from "@openodeon/db";
import type { CheckInSearch } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../../errors.ts";
import { pgArray } from "../../resources/store.ts";
import { isoSql, trimInstant } from "../../time.ts";
import { defaultLocale, pickText } from "../orders.ts";
import { deviceLabel } from "./devices.ts";
import type { EditionRow } from "./edition.ts";
import { admitsSql, type ListRow } from "./lists.ts";
import { opt } from "./shared.ts";

export interface TicketInfo {
  id: string;
  seed: string;
  secret: string;
  state: "valid" | "cancelled" | "blocked";
  test: boolean;
  type_short_id: number;
  type_name: Record<string, string>;
  check_in_text: Record<string, string> | null;
  session_id: string | null;
  session_short_id: number | null;
  holder_name: string | null;
  order_code: string;
  revoked: boolean;
}

export const TICKET_INFO = sql.raw(`t.id, t.seed, t.secret, t.state, t.test,
  tt.short_id AS type_short_id, tt.name AS type_name, tt.check_in_text,
  t.session_id, s.short_id::bigint AS session_short_id,
  coalesce(t.holder_name, o.name) AS holder_name, o.code AS order_code,
  EXISTS (SELECT 1 FROM ticket_revocations r WHERE r.edition_id = t.edition_id
    AND r.seed = t.seed AND r.lifted_at IS NULL) AS revoked`);

export function readInfo(r: Record<string, unknown>): TicketInfo {
  const row = r as unknown as TicketInfo & { session_short_id: string | number | null };
  return {
    ...row,
    session_short_id: row.session_short_id === null ? null : Number(row.session_short_id),
  };
}

/** What the scanner shows of a ticket (H6); names and order codes for `names` and staff only. */
export function scanTicket(t: TicketInfo, withNames: boolean, locale: string, fallback: string) {
  const checkInText = pickText(t.check_in_text, locale, fallback);
  return {
    id: t.id,
    typeShortId: t.type_short_id,
    typeName: pickText(t.type_name, locale, fallback),
    ...(checkInText ? { checkInText } : {}),
    ...opt("sessionId", t.session_id),
    ...(withNames ? { ...opt("holderName", t.holder_name), orderCode: t.order_code } : {}),
  };
}

/**
 * The tickets `list` admits, test ones aside, with their scans on it that stand: with names, those
 * whose holder's or buyer's name holds `q` or whose order code is `q`; without, only those of the
 * order whose code is `q`, and no name or order code in the answer. At most 50.
 */
export async function searchTickets(
  tx: Tx,
  e: EditionRow,
  list: ListRow,
  q: { q?: string; locale?: string },
  withNames: boolean,
): Promise<CheckInSearch> {
  const text = (q.q ?? "").trim();
  if (text.length < 2 || text.length > 100) {
    throw new ServiceError("invalid_query", 400, { field: "q" });
  }
  const like = `%${text.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
  const match = withNames
    ? sql`(o.code = ${text.toUpperCase()} OR t.holder_name ILIKE ${like} OR o.name ILIKE ${like})`
    : sql`o.code = ${text.toUpperCase()}`;
  const rows = (
    await tx.execute(sql`SELECT ${TICKET_INFO}
      FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id
      JOIN orders o ON o.id = t.order_id LEFT JOIN sessions s ON s.id = t.session_id
      WHERE t.edition_id = ${e.id} AND NOT t.test AND ${admitsSql(list)} AND ${match}
      ORDER BY coalesce(t.holder_name, o.name), t.id
      LIMIT 50`)
  ).rows.map((r) => readInfo(r as Record<string, unknown>));
  const fallback = await defaultLocale(tx, e.event_id);
  const locale = q.locale ?? fallback;
  const scans = rows.length
    ? ((
        await tx.execute(sql`SELECT sc.ticket_id, ${isoSql("sc.scanned_at")} AS at,
            dv.name, dv.gate
          FROM checkin_scans sc LEFT JOIN checkin_devices dv ON dv.id = sc.device_id
          WHERE sc.list_id = ${list.id} AND sc.undone_at IS NULL
            AND sc.ticket_id = ANY(${pgArray(rows.map((r) => r.id))}::uuid[])
          ORDER BY sc.scanned_at`)
      ).rows as { ticket_id: string; at: string; name: string | null; gate: string | null }[])
    : [];
  return {
    items: rows.map((t) => ({
      ...scanTicket(t, withNames, locale, fallback),
      state: t.state,
      scans: scans
        .filter((s) => s.ticket_id === t.id)
        .map((s) => ({ at: trimInstant(s.at), device: deviceLabel(s.name, s.gate) })),
    })),
  };
}
