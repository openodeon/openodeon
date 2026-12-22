/** A check-in list's row with the window in force, the tickets it admits and its counts. */
import type { Tx } from "@openodeon/db";
import { dayStart, nextDate, type CheckInCounts, type CheckInDeviceList } from "@openodeon/schema";
import { sql, type SQL } from "drizzle-orm";
import { pgArray } from "../../resources/store.ts";
import { isoSql } from "../../time.ts";
import type { EditionRow } from "./edition.ts";
import { iso, opt } from "./shared.ts";

/** A device without lists of its own scans the lists whose window meets this span around now. */
const ACTIVE_BEFORE_MS = 24 * 3600_000;
const ACTIVE_AFTER_MS = 7 * 24 * 3600_000;

export interface ListRow {
  id: string;
  name: string | null;
  admits: "edition" | "day" | "session";
  day: string | null;
  session_id: string | null;
  session_short_id: number | null;
  automatic: boolean;
  fast_mode: boolean;
  ticket_type_ids: string[];
  type_short_ids: number[];
  valid_from: string | null;
  valid_until: string | null;
}

/** The live lists of an edition (or `id` alone) with the window in force. */
export async function listRows(tx: Tx, editionId: string, id?: string): Promise<ListRow[]> {
  return (
    await tx.execute(sql`SELECT l.id, l.name, l.admits, l.day::text AS day, l.session_id,
        s.short_id::bigint AS session_short_id, coalesce(l.automatic, false) AS automatic,
        coalesce(l.fast_mode, false) AS fast_mode, to_jsonb(l.ticket_type_ids) AS ticket_type_ids,
        (SELECT coalesce(jsonb_agg(tt.short_id ORDER BY tt.short_id), '[]') FROM ticket_types tt
          WHERE tt.id = ANY(l.ticket_type_ids)) AS type_short_ids,
        ${isoSql(`coalesce(l.valid_from, CASE WHEN l.admits = 'session' THEN
          coalesce(s.doors_at, s.starts_at - interval '60 minutes') END)`)} AS valid_from,
        ${isoSql(`coalesce(l.valid_until, CASE WHEN l.admits = 'session' THEN
          coalesce(s.ends_at, s.starts_at + make_interval(mins => nullif(dur.m, 0)),
            s.starts_at + interval '3 hours') + interval '60 minutes' END)`)} AS valid_until
      FROM checkin_lists l
      LEFT JOIN sessions s ON s.id = l.session_id
      LEFT JOIN LATERAL (SELECT sum(a.duration_minutes)::int AS m FROM session_activities sa
        JOIN activities a ON a.id = sa.activity_id AND a.deleted_at IS NULL
        WHERE sa.session_id = s.id) dur ON true
      WHERE l.edition_id = ${editionId} AND l.deleted_at IS NULL
        ${id ? sql`AND l.id = ${id}` : sql``}
      ORDER BY s.starts_at NULLS FIRST, l.day NULLS FIRST, l.created_at, l.id`)
  ).rows.map((r) => {
    const row = r as unknown as ListRow & { session_short_id: string | number | null };
    return {
      ...row,
      session_short_id: row.session_short_id === null ? null : Number(row.session_short_id),
    };
  });
}

export function deviceList(l: ListRow): CheckInDeviceList {
  return {
    id: l.id,
    ...opt("name", l.name),
    automatic: l.automatic,
    admits:
      l.admits === "edition"
        ? { kind: "edition" }
        : l.admits === "day"
          ? { kind: "day", day: l.day! }
          : { kind: "session", sessionShortId: l.session_short_id ?? 0 },
    ...opt("sessionId", l.session_id),
    ...(l.ticket_type_ids.length ? { typeShortIds: l.type_short_ids } : {}),
    ...opt("validFrom", iso(l.valid_from)),
    ...opt("validUntil", iso(l.valid_until)),
    fastMode: l.fast_mode,
  };
}

/** The window a list's scanners admit in, the core's default of a day list included. */
function listSpan(l: ListRow, e: EditionRow): { from: number | null; until: number | null } {
  if (l.admits === "day" && !l.valid_from && !l.valid_until) {
    const ds = e.day_starts_at ?? "00:00";
    return {
      from: dayStart(l.day!, e.time_zone, ds),
      until: dayStart(nextDate(l.day!), e.time_zone, ds),
    };
  }
  return {
    from: l.valid_from ? Date.parse(l.valid_from) : null,
    until: l.valid_until ? Date.parse(l.valid_until) : null,
  };
}

/** Whether a list is active: its window meets the day before now to a week after. */
export function activeList(l: ListRow, e: EditionRow, now: number): boolean {
  const { from, until } = listSpan(l, e);
  return (
    (until === null || until > now - ACTIVE_BEFORE_MS) &&
    (from === null || from < now + ACTIVE_AFTER_MS)
  );
}

/** The tickets a list admits, over `t` (tickets) and `tt` (ticket_types). */
export function admitsSql(l: ListRow): SQL {
  const types = l.ticket_type_ids.length
    ? sql`t.ticket_type_id = ANY(${pgArray(l.ticket_type_ids)}::uuid[])`
    : sql`tt.kind = 'admission'`;
  const scope =
    l.admits === "session"
      ? sql`t.session_id = ${l.session_id}`
      : l.admits === "day"
        ? sql`(tt.scope = 'edition' OR (tt.scope = 'days' AND ${l.day}::text = ANY(tt.days)))`
        : sql`tt.scope IN ('edition', 'days')`;
  return sql`(${types} AND ${scope})`;
}

export function anyOf(parts: SQL[]): SQL {
  if (!parts.length) return sql`false`;
  return sql.join(
    parts.map((p) => sql`(${p})`),
    sql` OR `,
  );
}

export async function countsOf(tx: Tx, l: ListRow): Promise<CheckInCounts> {
  const rows = (
    await tx.execute(sql`SELECT t.ticket_type_id, tt.short_id,
        count(*) FILTER (WHERE t.state = 'valid')::int AS expected,
        count(*) FILTER (WHERE EXISTS (SELECT 1 FROM checkin_scans sc
          WHERE sc.ticket_id = t.id AND sc.list_id = ${l.id} AND sc.undone_at IS NULL))::int
          AS admitted
      FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id
      JOIN orders o ON o.id = t.order_id
      WHERE t.edition_id = (SELECT edition_id FROM checkin_lists WHERE id = ${l.id})
        AND NOT t.test AND o.state IN ('paid', 'cancelled') AND ${admitsSql(l)}
      GROUP BY t.ticket_type_id, tt.short_id
      ORDER BY tt.short_id`)
  ).rows as { ticket_type_id: string; short_id: number; expected: number; admitted: number }[];
  return {
    listId: l.id,
    admitted: rows.reduce((n, r) => n + r.admitted, 0),
    expected: rows.reduce((n, r) => n + r.expected, 0),
    types: rows.map((r) => ({
      ticketTypeId: r.ticket_type_id,
      typeShortId: r.short_id,
      admitted: r.admitted,
      expected: r.expected,
    })),
  };
}

/** Reads the counts of an organization's list, in a transaction of its own. */
export type ReadCounts = (orgId: string, l: ListRow) => Promise<CheckInCounts>;

/**
 * Counts a list once at a time, however many scanners and staff ask: each scan of each device asks
 * again, and counting reads every ticket the list admits. A caller that comes while a count runs
 * shares the next one with all who came meanwhile, never the one running, which may have started
 * before the scan the caller just made.
 */
export function sharedCounts(read: ReadCounts): ReadCounts {
  interface Running {
    ended: Promise<void>;
    next?: { list: ListRow; counts: Promise<CheckInCounts> };
  }
  const lists = new Map<string, Running>();
  const start: ReadCounts = (orgId, l) => {
    const counts = read(orgId, l);
    const end = () => {
      if (!running.next) lists.delete(l.id);
    };
    const running: Running = { ended: counts.then(end, end) };
    lists.set(l.id, running);
    return counts;
  };
  return (orgId, l) => {
    const running = lists.get(l.id);
    if (!running) return start(orgId, l);
    if (running.next) {
      running.next.list = l;
      return running.next.counts;
    }
    const next = { list: l } as NonNullable<Running["next"]>;
    next.counts = running.ended.then(() => start(orgId, next.list));
    running.next = next;
    return next.counts;
  };
}
