/**
 * What a paired scanner holds offline: its lists, keys, types, sessions, revocations, the scans of
 * its lists and, for a `names` device, their tickets, by change from a cursor.
 *
 * One `withOrg` transaction of the device's organization. It reads without row locks; its only
 * write, after every read but the keys', is the device's own row (`last_sync_at`).
 */
import { createHash } from "node:crypto";
import type { Db, Tx } from "@openodeon/db";
import { withOrg } from "@openodeon/db";
import type { CheckInSync } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { pgArray } from "../../resources/store.ts";
import { isoSql, trimInstant } from "../../time.ts";
import { defaultLocale, pickText, sessionViews } from "../orders.ts";
import { keysOf, typesOfEdition } from "./decide.ts";
import { deviceLabel, deviceSelf, loadDevice, type DeviceRow } from "./devices.ts";
import { editionEnd, type EditionRow } from "./edition.ts";
import { activeList, admitsSql, anyOf, deviceList, listRows, type ListRow } from "./lists.ts";
import { opt } from "./shared.ts";
import type { CheckInService, ScannerCaller } from "./types.ts";

interface SyncEnv {
  db: Db;
  now: () => number;
}

/** A change is sent again for this long after it, so a slow commit is never skipped. */
const SYNC_MARGIN_MS = 60_000;
/** Tickets and scans per sync answer; `more` says when another page waits. */
const SYNC_TICKETS_PAGE = 2000;
const SYNC_SCANS_PAGE = 5000;

const NIL = "00000000-0000-0000-0000-000000000000";

interface Cursor {
  v: 1;
  /** The scope the positions belong to. */
  s: string;
  t: [string, string] | null;
  c: [string, string] | null;
  r: string | null;
}

function readCursor(c: string | undefined): Cursor | null {
  if (!c) return null;
  try {
    const v = JSON.parse(Buffer.from(c, "base64url").toString("utf8")) as Cursor;
    return v?.v === 1 && typeof v.s === "string" ? v : null;
  } catch {
    return null;
  }
}

const writeCursor = (c: Cursor) => Buffer.from(JSON.stringify(c)).toString("base64url");

/** Tickets (`names` only), by change, a page at a time. */
async function changedTickets(
  tx: Tx,
  e: EditionRow,
  lists: ListRow[],
  cur: Cursor,
  reset: boolean,
): Promise<{
  items: NonNullable<CheckInSync["tickets"]>;
  full: boolean;
  last: [string, string] | null;
}> {
  const inScope = anyOf(lists.map(admitsSql));
  const rows = (
    await tx.execute(sql`SELECT t.id, t.seed, t.state, tt.short_id AS type_short_id,
        s.short_id::bigint AS session_short_id, coalesce(t.holder_name, o.name) AS holder_name,
        o.code AS order_code, ${isoSql("t.updated_at")} AS updated_at,
        (SELECT jsonb_agg(DISTINCT r.seed) FROM ticket_revocations r
          WHERE r.ticket_id = t.id AND r.seed <> t.seed) AS previous_seeds
      FROM tickets t JOIN ticket_types tt ON tt.id = t.ticket_type_id
      JOIN orders o ON o.id = t.order_id
      LEFT JOIN sessions s ON s.id = t.session_id
      WHERE t.edition_id = ${e.id} AND NOT t.test AND (${inScope})
        ${reset ? sql`AND t.state <> 'cancelled'` : sql``}
        ${cur.t ? sql`AND (t.updated_at, t.id) > (${cur.t[0]}::timestamptz, ${cur.t[1]}::uuid)` : sql``}
      ORDER BY t.updated_at, t.id
      LIMIT ${SYNC_TICKETS_PAGE + 1}`)
  ).rows as {
    id: string;
    seed: string;
    state: "valid" | "cancelled" | "blocked";
    type_short_id: number;
    session_short_id: string | number | null;
    holder_name: string | null;
    order_code: string;
    updated_at: string;
    previous_seeds: string[] | null;
  }[];
  const page = rows.slice(0, SYNC_TICKETS_PAGE);
  const last = page.at(-1);
  return {
    full: rows.length > SYNC_TICKETS_PAGE,
    last: last ? [last.updated_at, last.id] : null,
    items: page.map((r) => ({
      id: r.id,
      seed: r.seed,
      ...(r.previous_seeds?.length ? { previousSeeds: r.previous_seeds } : {}),
      state: r.state,
      typeShortId: r.type_short_id,
      ...(r.session_short_id !== null ? { sessionShortId: Number(r.session_short_id) } : {}),
      ...opt("holderName", r.holder_name),
      orderCode: r.order_code,
    })),
  };
}

/**
 * Scans of the device's lists, by change, a page at a time, with the seeds of the tickets they
 * are of: both profiles.
 */
async function changedScans(
  tx: Tx,
  e: EditionRow,
  d: DeviceRow,
  listIds: string[],
  cur: Cursor,
  reset: boolean,
): Promise<{
  items: CheckInSync["scans"];
  scannedTickets: CheckInSync["scannedTickets"];
  full: boolean;
  last: [string, string] | null;
}> {
  const scanRows = listIds.length
    ? ((
        await tx.execute(sql`SELECT sc.id, sc.ticket_id, sc.list_id, sc.device_id, sc.nonce,
            ${isoSql("sc.scanned_at")} AS scanned_at, ${isoSql("sc.updated_at")} AS updated_at,
            sc.undone_at IS NOT NULL AS undone, dv.name, dv.gate
          FROM checkin_scans sc LEFT JOIN checkin_devices dv ON dv.id = sc.device_id
          WHERE sc.edition_id = ${e.id} AND sc.list_id = ANY(${pgArray(listIds)}::uuid[])
            ${reset ? sql`AND sc.undone_at IS NULL` : sql``}
            ${cur.c ? sql`AND (sc.updated_at, sc.id) > (${cur.c[0]}::timestamptz, ${cur.c[1]}::uuid)` : sql``}
          ORDER BY sc.updated_at, sc.id
          LIMIT ${SYNC_SCANS_PAGE + 1}`)
      ).rows as {
        id: string;
        ticket_id: string;
        list_id: string;
        device_id: string | null;
        nonce: string;
        scanned_at: string;
        updated_at: string;
        undone: boolean;
        name: string | null;
        gate: string | null;
      }[])
    : [];
  const scansFull = scanRows.length > SYNC_SCANS_PAGE;
  const scanPage = scanRows.slice(0, SYNC_SCANS_PAGE);
  const scanTicketIds = [...new Set(scanPage.map((s) => s.ticket_id))];
  const scannedTickets = scanTicketIds.length
    ? (
        (
          await tx.execute(sql`SELECT t.id, jsonb_build_array(t.seed) || coalesce((
              SELECT jsonb_agg(DISTINCT r.seed) FROM ticket_revocations r
              WHERE r.ticket_id = t.id AND r.seed <> t.seed), '[]') AS seeds
            FROM tickets t WHERE t.id = ANY(${pgArray(scanTicketIds)}::uuid[])`)
        ).rows as { id: string; seeds: string[] }[]
      ).map((r) => ({ id: r.id, seeds: r.seeds }))
    : [];
  const last = scanPage.at(-1);
  return {
    full: scansFull,
    last: last ? [last.updated_at, last.id] : null,
    scannedTickets,
    items: scanPage.map((s) => ({
      id: s.id,
      ticketId: s.ticket_id,
      listId: s.list_id,
      at: trimInstant(s.scanned_at),
      device: deviceLabel(s.name, s.gate),
      own: s.device_id === d.id,
      ...(s.device_id === d.id ? { nonce: s.nonce } : {}),
      undone: s.undone,
    })),
  };
}

/** Revocations of the edition whose tickets are still valid: added and lifted. */
async function revocations(
  tx: Tx,
  e: EditionRow,
  cur: Cursor,
): Promise<{ revoked: string[]; unrevoked: string[] }> {
  const notPast = sql`(
    (tt.scope = 'session' AND (s.starts_at IS NULL
      OR coalesce(s.ends_at, s.starts_at) > now() - interval '1 day'))
    OR (tt.scope = 'days' AND (SELECT max(x)::date FROM unnest(tt.days) x) >= current_date - 1)
    OR (tt.scope = 'edition' AND (ed.ends_on IS NULL OR ed.ends_on >= current_date - 1)))`;
  const revRows = (
    await tx.execute(sql`SELECT r.seed, bool_or(r.lifted_at IS NULL) AS revoked
      FROM ticket_revocations r JOIN tickets t ON t.id = r.ticket_id
      JOIN ticket_types tt ON tt.id = t.ticket_type_id
      JOIN editions ed ON ed.id = r.edition_id
      LEFT JOIN sessions s ON s.id = t.session_id
      WHERE r.edition_id = ${e.id} AND ${notPast}
        ${
          cur.r
            ? sql`AND r.seed IN (SELECT seed FROM ticket_revocations
                WHERE edition_id = ${e.id} AND (created_at > ${cur.r}::timestamptz
                  OR lifted_at > ${cur.r}::timestamptz))`
            : sql``
        }
      GROUP BY r.seed`)
  ).rows as { seed: string; revoked: boolean }[];
  const revoked = revRows.filter((r) => r.revoked).map((r) => r.seed);
  const unrevoked = cur.r ? revRows.filter((r) => !r.revoked).map((r) => r.seed) : [];
  return { revoked, unrevoked };
}

/** The sessions the lists admit, as the scanner names them. */
async function listSessions(
  tx: Tx,
  lists: ListRow[],
  locale: string,
  fallback: string,
): Promise<CheckInSync["sessions"]> {
  const sessionIds = [...new Set(lists.flatMap((l) => (l.session_id ? [l.session_id] : [])))];
  const shortIds = new Map(
    sessionIds.length
      ? (
          (
            await tx.execute(sql`SELECT id, short_id::bigint AS short_id FROM sessions
              WHERE id = ANY(${pgArray(sessionIds)}::uuid[])`)
          ).rows as { id: string; short_id: string | number }[]
        ).map((r) => [r.id, Number(r.short_id)])
      : [],
  );
  const views = await sessionViews(tx, sessionIds, locale, fallback);
  return sessionIds.flatMap((id) => {
    const v = views.get(id);
    if (!v) return [];
    return [
      {
        id,
        shortId: shortIds.get(id) ?? 0,
        ...opt("title", v.title),
        ...opt("startsAt", v.startsAt),
        ...opt("endsAt", v.endsAt),
        ...opt("placeName", v.placeName),
        cancelled: v.cancelled,
      },
    ];
  });
}

async function sync(
  { db, now }: SyncEnv,
  caller: ScannerCaller,
  q: { cursor?: string; locale?: string },
): Promise<CheckInSync> {
  return withOrg(db, caller.orgId, async (tx) => {
    const t0 = now();
    const { d, e } = await loadDevice(tx, caller.deviceId, now);
    const all = await listRows(tx, e.id);
    const lists = d.list_ids.length
      ? all.filter((l) => d.list_ids.includes(l.id))
      : all.filter((l) => activeList(l, e, t0));
    const scope = createHash("sha256")
      .update(`${d.profile}:${lists.map((l) => l.id).join(",")}`)
      .digest("base64url")
      .slice(0, 16);
    const prev = readCursor(q.cursor);
    const reset = !prev || prev.s !== scope;
    const cur: Cursor = reset ? { v: 1, s: scope, t: null, c: null, r: null } : prev;
    const fallback = await defaultLocale(tx, e.event_id);
    const locale = q.locale ?? fallback;
    const listIds = lists.map((l) => l.id);
    const tickets = d.profile === "names" ? await changedTickets(tx, e, lists, cur, reset) : null;
    const scans = await changedScans(tx, e, d, listIds, cur, reset);
    const { revoked, unrevoked } = await revocations(tx, e, cur);

    const types = await typesOfEdition(tx, e.id);
    const sessions = await listSessions(tx, lists, locale, fallback);

    const margin = new Date(t0 - SYNC_MARGIN_MS).toISOString();
    const next: Cursor = {
      v: 1,
      s: scope,
      t: !tickets ? null : tickets.full ? tickets.last : [margin, NIL],
      c: scans.full ? scans.last : [margin, NIL],
      r: margin,
    };
    // Never go back past a position a full page reached.
    if (!tickets?.full && cur.t && next.t && cur.t[0] > next.t[0]) next.t = cur.t;
    if (!scans.full && cur.c && next.c && cur.c[0] > next.c[0]) next.c = cur.c;
    await tx.execute(sql`UPDATE checkin_devices SET last_sync_at = now(), last_seen_at = now()
      WHERE id = ${d.id}`);
    const end = editionEnd(e);
    return {
      reset,
      cursor: writeCursor(next),
      more: (tickets?.full ?? false) || scans.full,
      device: deviceSelf(d, e, t0),
      edition: {
        id: e.id,
        eventId: e.event_id,
        timeZone: e.time_zone,
        ...opt("dayStartsAt", e.day_starts_at),
        ...opt("startsOn", e.starts_on),
        ...opt("endsOn", e.ends_on),
        ...(end !== null ? { endsAt: new Date(end).toISOString() } : {}),
      },
      keys: await keysOf(tx, e.id),
      types: types.map((t) => {
        const text = pickText(t.check_in_text, locale, fallback);
        return {
          id: t.id,
          shortId: t.short_id,
          kind: t.kind,
          scope: t.scope,
          name: pickText(t.name, locale, fallback),
          ...(text ? { checkInText: text } : {}),
        };
      }),
      sessions,
      lists: lists.map(deviceList),
      revoked,
      unrevoked,
      ...(tickets ? { tickets: tickets.items } : {}),
      scannedTickets: scans.scannedTickets,
      scans: scans.items,
    };
  });
}

export function syncOps(env: SyncEnv): Pick<CheckInService, "sync"> {
  return { sync: (caller, q) => sync(env, caller, q) };
}
