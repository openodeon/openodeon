/**
 * Staff's side of the lists and their scans: the overview, search and counts of a list, the scans
 * and the duplicate report, undoing a scan and admitting a ticket by hand. Reads are `runRead`,
 * writes one `runWrite` transaction each, all under `checkin:scan`.
 *
 * Locks, in the order each write takes them:
 *
 * - `undoScan`: the scan's row (its `UPDATE`);
 * - `admit`: the ticket `FOR KEY SHARE`, then the (ticket, list) advisory lock (`decide.ts`), then
 *   the scan's insert.
 */
import { randomBytes } from "node:crypto";
import type { Db } from "@openodeon/db";
import {
  checkInAdmitSchema,
  uuid,
  type CheckInCounts,
  type CheckInDeviceList,
  type CheckInDuplicates,
  type CheckInScanResult,
  type CheckInSearch,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { CallerContext } from "../../access/context.ts";
import { can } from "../../access/permissions.ts";
import { ServiceError } from "../../errors.ts";
import { trimInstant } from "../../time.ts";
import { runRead, runWrite } from "../../write/path.ts";
import { answer, decide, recordScan } from "./decide.ts";
import { deviceLabel } from "./devices.ts";
import { editionRow, staffEdition } from "./edition.ts";
import { countsOf, deviceList, listRows } from "./lists.ts";
import { iso, isoSqlText, opt, parse } from "./shared.ts";
import { searchTickets } from "./ticket-info.ts";
import type { CheckInDeps, CheckInService, ScanRecord } from "./types.ts";

interface StaffScanEnv {
  db: Db;
  core: CheckInDeps["core"];
  now: () => number;
}

const SCAN_RECORD = sql.raw(`sc.id, sc.list_id, sc.ticket_id, t.order_id, o.code AS order_code,
  t.ticket_type_id, coalesce(t.holder_name, o.name) AS holder_name, sc.device_id, d.name AS device_name,
  d.gate AS device_gate, ${isoSqlText("sc.scanned_at")} AS scanned_at,
  ${isoSqlText("sc.received_at")} AS received_at, sc.offline,
  ${isoSqlText("sc.undone_at")} AS undone_at`);

interface ScanRow {
  id: string;
  list_id: string;
  ticket_id: string;
  order_id: string;
  order_code: string;
  ticket_type_id: string;
  holder_name: string | null;
  device_id: string | null;
  device_name: string | null;
  device_gate: string | null;
  scanned_at: string;
  received_at: string;
  offline: boolean;
  undone_at: string | null;
}

function scanRecord(r: ScanRow, withNames: boolean): ScanRecord {
  return {
    id: r.id,
    listId: r.list_id,
    ticketId: r.ticket_id,
    orderId: r.order_id,
    orderCode: r.order_code,
    ticketTypeId: r.ticket_type_id,
    ...(withNames ? opt("holderName", r.holder_name) : {}),
    ...opt("deviceId", r.device_id),
    device: deviceLabel(r.device_name, r.device_gate),
    scannedAt: trimInstant(r.scanned_at),
    receivedAt: trimInstant(r.received_at),
    offline: r.offline,
    ...opt("undoneAt", iso(r.undone_at)),
  };
}

async function overview(
  { db }: StaffScanEnv,
  ctx: CallerContext,
  editionId: unknown,
): Promise<{ editionId: string; lists: CheckInDeviceList[] }> {
  return runRead(
    db,
    ctx,
    async (tx) => {
      const e = await staffEdition(tx, editionId);
      return { editionId: e.id, lists: (await listRows(tx, e.id)).map(deviceList) };
    },
    "checkin:scan",
  );
}

async function listSearch(
  { db }: StaffScanEnv,
  ctx: CallerContext,
  listId: string,
  q: { q?: string; locale?: string },
): Promise<CheckInSearch> {
  return runRead(
    db,
    ctx,
    async (tx) => {
      if (!uuid.safeParse(listId).success) throw new ServiceError("list_not_found", 404);
      const [ed] = (
        await tx.execute(sql`SELECT edition_id FROM checkin_lists
          WHERE id = ${listId} AND deleted_at IS NULL`)
      ).rows as { edition_id: string }[];
      if (!ed) throw new ServiceError("list_not_found", 404);
      const e = (await editionRow(tx, ed.edition_id))!;
      const [list] = await listRows(tx, e.id, listId);
      return searchTickets(tx, e, list!, q, can(ctx, "orders:read"));
    },
    "checkin:scan",
  );
}

async function listCounts(
  { db }: StaffScanEnv,
  ctx: CallerContext,
  listId: string,
): Promise<CheckInCounts> {
  return runRead(
    db,
    ctx,
    async (tx) => {
      if (!uuid.safeParse(listId).success) throw new ServiceError("list_not_found", 404);
      const [ed] = (
        await tx.execute(sql`SELECT edition_id FROM checkin_lists
          WHERE id = ${listId} AND deleted_at IS NULL`)
      ).rows as { edition_id: string }[];
      if (!ed) throw new ServiceError("list_not_found", 404);
      return countsOf(tx, (await listRows(tx, ed.edition_id, listId))[0]!);
    },
    "checkin:scan",
  );
}

async function scans(
  { db }: StaffScanEnv,
  ctx: CallerContext,
  q: { edition?: string; list?: string; ticket?: string; limit?: string },
): Promise<{ items: ScanRecord[] }> {
  return runRead(
    db,
    ctx,
    async (tx) => {
      const e = await staffEdition(tx, q.edition);
      const limit = Math.min(500, Math.max(1, Number(q.limit ?? 100) || 100));
      for (const [k, v] of [
        ["list", q.list],
        ["ticket", q.ticket],
      ] as const) {
        if (v !== undefined && !uuid.safeParse(v).success) {
          throw new ServiceError("invalid_query", 400, { field: k });
        }
      }
      const rows = (
        await tx.execute(sql`SELECT ${SCAN_RECORD}
          FROM checkin_scans sc JOIN tickets t ON t.id = sc.ticket_id
          JOIN orders o ON o.id = t.order_id
          LEFT JOIN checkin_devices d ON d.id = sc.device_id
          WHERE sc.edition_id = ${e.id}
            ${q.list ? sql`AND sc.list_id = ${q.list}` : sql``}
            ${q.ticket ? sql`AND sc.ticket_id = ${q.ticket}` : sql``}
          ORDER BY sc.scanned_at DESC, sc.id DESC
          LIMIT ${limit}`)
      ).rows as unknown as ScanRow[];
      const names = can(ctx, "orders:read");
      return { items: rows.map((r) => scanRecord(r, names)) };
    },
    "checkin:scan",
  );
}

async function duplicates(
  { db }: StaffScanEnv,
  ctx: CallerContext,
  q: { edition?: string; list?: string },
): Promise<CheckInDuplicates> {
  return runRead(
    db,
    ctx,
    async (tx) => {
      const e = await staffEdition(tx, q.edition);
      if (q.list !== undefined && !uuid.safeParse(q.list).success) {
        throw new ServiceError("invalid_query", 400, { field: "list" });
      }
      const rows = (
        await tx.execute(sql`SELECT ${SCAN_RECORD}
          FROM checkin_scans sc JOIN tickets t ON t.id = sc.ticket_id
          JOIN orders o ON o.id = t.order_id
          LEFT JOIN checkin_devices d ON d.id = sc.device_id
          WHERE sc.undone_at IS NULL AND (sc.ticket_id, sc.list_id) IN (
            SELECT ticket_id, list_id FROM checkin_scans
            WHERE edition_id = ${e.id} AND undone_at IS NULL
              ${q.list ? sql`AND list_id = ${q.list}` : sql``}
            GROUP BY ticket_id, list_id HAVING count(*) > 1
            LIMIT 1000)
          ORDER BY sc.list_id, sc.ticket_id, sc.scanned_at, sc.id`)
      ).rows as unknown as ScanRow[];
      const names = can(ctx, "orders:read");
      const groups = new Map<string, ScanRow[]>();
      for (const r of rows) {
        const k = `${r.list_id}:${r.ticket_id}`;
        groups.set(k, [...(groups.get(k) ?? []), r]);
      }
      return {
        items: [...groups.values()].map((g) => ({
          ticketId: g[0]!.ticket_id,
          listId: g[0]!.list_id,
          orderId: g[0]!.order_id,
          orderCode: g[0]!.order_code,
          ticketTypeId: g[0]!.ticket_type_id,
          ...(names ? opt("holderName", g[0]!.holder_name) : {}),
          scans: g.map((r) => scanRecord(r, names)),
        })),
      };
    },
    "checkin:scan",
  );
}

async function undoScan(
  { db }: StaffScanEnv,
  ctx: CallerContext,
  scanId: string,
): Promise<ScanRecord> {
  return runWrite(db, ctx, "checkin:scan", async (w) => {
    if (!uuid.safeParse(scanId).success) throw new ServiceError("not_found", 404);
    const r = await w.tx.execute(sql`UPDATE checkin_scans SET undone_at = now(),
        undone_by = NULL, updated_at = clock_timestamp()
      WHERE id = ${scanId} AND undone_at IS NULL`);
    const [row] = (
      await w.tx.execute(sql`SELECT ${SCAN_RECORD}
        FROM checkin_scans sc JOIN tickets t ON t.id = sc.ticket_id
        JOIN orders o ON o.id = t.order_id
        LEFT JOIN checkin_devices d ON d.id = sc.device_id
        WHERE sc.id = ${scanId}`)
    ).rows as unknown as ScanRow[];
    if (!row) throw new ServiceError("not_found", 404);
    if (!r.rowCount) throw new ServiceError("scan_undone", 409);
    w.audit({
      action: "checkin_scan.undo",
      entityType: "ticket",
      entityId: row.ticket_id,
      summary: { scan: scanId, list: row.list_id },
    });
    return scanRecord(row, w.can("orders:read"));
  });
}

async function admit(
  { db, core, now }: StaffScanEnv,
  ctx: CallerContext,
  input: unknown,
  locale?: string,
): Promise<CheckInScanResult> {
  const body = parse(checkInAdmitSchema, input);
  return runWrite(db, ctx, "checkin:scan", async (w) => {
    const [t] = (
      await w.tx.execute(sql`SELECT t.secret, t.edition_id FROM tickets t
        WHERE t.id = ${body.ticketId}`)
    ).rows as { secret: string; edition_id: string }[];
    if (!t) throw new ServiceError("ticket_not_found", 404);
    const e = (await editionRow(w.tx, t.edition_id))!;
    const [list] = await listRows(w.tx, e.id, body.listId);
    if (!list) throw new ServiceError("list_not_found", 404);
    const at = now();
    const nonce = randomBytes(16).toString("base64url");
    const { decided, ticket } = await decide(w.tx, core, {
      edition: e,
      list,
      secret: t.secret,
      now: at,
    });
    let scanId: string | undefined;
    if (decided.outcome === "ok" && ticket) {
      scanId =
        (await recordScan(w.tx, {
          orgId: ctx.orgId,
          edition: e,
          listId: list.id,
          ticket,
          deviceId: null,
          nonce,
          at: new Date(at).toISOString(),
          offline: false,
        })) ?? undefined;
      w.audit({
        action: "checkin_scan.admit",
        entityType: "ticket",
        entityId: ticket.id,
        summary: { scan: scanId ?? null, list: list.id },
      });
    }
    return answer(
      w.tx,
      { edition: e, decided, ticket, nonce },
      {
        recorded: scanId !== undefined,
        ...opt("scanId", scanId),
        withNames: w.can("orders:read"),
        ...opt("locale", locale),
      },
    );
  });
}

export function staffScanOps(
  env: StaffScanEnv,
): Pick<
  CheckInService,
  "overview" | "listSearch" | "listCounts" | "scans" | "duplicates" | "undoScan" | "admit"
> {
  return {
    overview: (ctx, editionId) => overview(env, ctx, editionId),
    listSearch: (ctx, listId, q) => listSearch(env, ctx, listId, q),
    listCounts: (ctx, listId) => listCounts(env, ctx, listId),
    scans: (ctx, q) => scans(env, ctx, q),
    duplicates: (ctx, q) => duplicates(env, ctx, q),
    undoScan: (ctx, scanId) => undoScan(env, ctx, scanId),
    admit: (ctx, input, locale) => admit(env, ctx, input, locale),
  };
}
