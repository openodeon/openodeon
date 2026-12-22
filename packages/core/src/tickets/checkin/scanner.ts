/**
 * What a paired scanner calls: pairing, its own record, scans online and uploaded, undo, search
 * and counts. Each operation is one `withOrg` transaction of the device's organization.
 *
 * Locks, in the order each transaction takes them:
 *
 * - `pair`: the pairing's row (its `UPDATE`), then the new device's row;
 * - `scan`: the ticket `FOR KEY SHARE`, then the (ticket, list) advisory lock (`decide.ts`), then
 *   the scan's insert;
 * - `upload`: per item in the order sent, the scan's row `FOR UPDATE` for an undo, or the scan's
 *   insert with no lock before it; last the device's row;
 * - `undo`: the scan's row `FOR UPDATE`.
 */
import type { Db, Tx } from "@openodeon/db";
import { withOrg } from "@openodeon/db";
import {
  CHECKIN_UNDO_MS,
  checkInPairSchema,
  checkInScanInputSchema,
  checkInUndoSchema,
  checkInUploadSchema,
  type CheckInCounts,
  type CheckInProfile,
  type CheckInScanResult,
  type CheckInSearch,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { parse, ServiceError } from "../../errors.ts";
import { publicLookup } from "../../organizations/suspension.ts";
import { pgArray } from "../../resources/store.ts";
import { isoSql } from "../../time.ts";
import { auditIn } from "../../write/path.ts";
import { answer, decide, recordScan } from "./decide.ts";
import {
  DEVICE_COLUMNS,
  DEVICE_TOKEN_PREFIX,
  deviceContext,
  deviceListRow,
  deviceSelf,
  hash,
  loadDevice,
  newToken,
  PAIRING_TOKEN_PREFIX,
  type DeviceRow,
} from "./devices.ts";
import { editionRow } from "./edition.ts";
import { listRows, type ReadCounts } from "./lists.ts";
import { opt } from "./shared.ts";
import { readInfo, searchTickets, TICKET_INFO } from "./ticket-info.ts";
import type { CheckInDeps, CheckInService, ScannerCaller, UploadAnswer } from "./types.ts";

interface ScannerEnv {
  db: Db;
  core: CheckInDeps["core"];
  now: () => number;
  readCounts: ReadCounts;
}

type DeviceSelf = ReturnType<typeof deviceSelf>;

/** Undoes a device's scan `nonce` at `at`; staff undo by id elsewhere. */
async function undoOwn(
  tx: Tx,
  d: DeviceRow,
  nonce: string,
  at: number,
): Promise<UploadAnswer["results"][number]> {
  const [s] = (
    await tx.execute(sql`SELECT id, ${isoSql("scanned_at")} AS scanned_at, undone_at
      FROM checkin_scans WHERE device_id = ${d.id} AND nonce = ${nonce} FOR UPDATE`)
  ).rows as { id: string; scanned_at: string; undone_at: string | null }[];
  if (!s) return { kind: "undo", nonce, result: "not_found" };
  if (s.undone_at) return { kind: "undo", nonce, result: "already_undone", scanId: s.id };
  if (at - Date.parse(s.scanned_at) > CHECKIN_UNDO_MS) {
    return { kind: "undo", nonce, result: "too_late", scanId: s.id };
  }
  await tx.execute(sql`UPDATE checkin_scans SET undone_at = now(), undone_by = ${d.id},
      updated_at = clock_timestamp()
    WHERE id = ${s.id}`);
  await auditIn(tx, deviceContext(d), {
    action: "checkin_scan.undo",
    entityType: "checkin_device",
    entityId: d.id,
    summary: { scan: s.id },
  });
  return { kind: "undo", nonce, result: "undone", scanId: s.id };
}

async function authenticate(
  { db }: ScannerEnv,
  header: string | undefined,
): Promise<ScannerCaller> {
  const token = /^Bearer\s+(\S+)$/i.exec(header ?? "")?.[1];
  if (!token?.startsWith(DEVICE_TOKEN_PREFIX)) {
    throw new ServiceError("device_unauthorized", 401);
  }
  const [row] = await publicLookup<{ org_id: string; device_id: string; revoked: boolean }>(
    db,
    sql`odeon_checkin_device(${hash(token)})`,
  );
  if (!row) throw new ServiceError("device_unauthorized", 401);
  if (row.revoked) throw new ServiceError("device_revoked", 401);
  return { orgId: row.org_id, deviceId: row.device_id };
}

async function pair(
  { db, now }: ScannerEnv,
  input: unknown,
): Promise<{ token: string; device: DeviceSelf }> {
  const body = parse(checkInPairSchema, input);
  if (!body.token.startsWith(PAIRING_TOKEN_PREFIX)) {
    throw new ServiceError("pairing_invalid", 401);
  }
  const [found] = await publicLookup<{ org_id: string; pairing_id: string }>(
    db,
    sql`odeon_checkin_pairing(${hash(body.token)})`,
  );
  if (!found) throw new ServiceError("pairing_invalid", 401);
  const token = newToken(DEVICE_TOKEN_PREFIX);
  return withOrg(db, found.org_id, async (tx) => {
    const [p] = (
      await tx.execute(sql`UPDATE checkin_pairings SET used_at = now()
        WHERE id = ${found.pairing_id} AND used_at IS NULL AND expires_at > now()
        RETURNING event_id, edition_id, name, gate, profile, to_jsonb(list_ids) AS list_ids`)
    ).rows as {
      event_id: string;
      edition_id: string;
      name: string;
      gate: string | null;
      profile: CheckInProfile;
      list_ids: string[];
    }[];
    if (!p) throw new ServiceError("pairing_invalid", 401);
    const [d] = (
      await tx.execute(sql`INSERT INTO checkin_devices AS d (org_id, event_id, edition_id,
          name, gate, profile, list_ids, token_hash, platform, app_version)
        VALUES (${found.org_id}, ${p.event_id}, ${p.edition_id}, ${p.name}, ${p.gate},
          ${p.profile}, ${pgArray(p.list_ids)}::uuid[], ${hash(token)},
          ${body.platform ?? null}, ${body.appVersion ?? null})
        RETURNING ${DEVICE_COLUMNS}`)
    ).rows as unknown as DeviceRow[];
    await tx.execute(sql`UPDATE checkin_pairings SET device_id = ${d!.id}
      WHERE id = ${found.pairing_id}`);
    await auditIn(tx, deviceContext(d!), {
      action: "checkin_device.paired",
      entityType: "checkin_device",
      entityId: d!.id,
      summary: { name: p.name, profile: p.profile, pairing: found.pairing_id },
    });
    const e = (await editionRow(tx, p.edition_id))!;
    return { token, device: deviceSelf(d!, e, now()) };
  });
}

async function device({ db, now }: ScannerEnv, caller: ScannerCaller): Promise<DeviceSelf> {
  return withOrg(db, caller.orgId, async (tx) => {
    const { d, e } = await loadDevice(tx, caller.deviceId, now);
    return deviceSelf(d, e, now());
  });
}

async function scan(
  { db, core, now }: ScannerEnv,
  caller: ScannerCaller,
  input: unknown,
  q: { locale?: string; requestId?: string } = {},
): Promise<CheckInScanResult> {
  const body = parse(checkInScanInputSchema, input);
  return withOrg(db, caller.orgId, async (tx) => {
    const { d, e } = await loadDevice(tx, caller.deviceId, now);
    const withNames = d.profile === "names";
    // A repeat of a nonce answers the admission the first recorded.
    const [prior] = (
      await tx.execute(sql`SELECT sc.id AS scan_id, sc.seed AS scan_seed, ${TICKET_INFO}
        FROM checkin_scans sc JOIN tickets t ON t.id = sc.ticket_id
        JOIN ticket_types tt ON tt.id = t.ticket_type_id JOIN orders o ON o.id = t.order_id
        LEFT JOIN sessions s ON s.id = t.session_id
        WHERE sc.device_id = ${d.id} AND sc.nonce = ${body.nonce}`)
    ).rows as Record<string, unknown>[];
    if (prior) {
      return answer(
        tx,
        {
          edition: e,
          decided: { outcome: "ok", seed: prior.scan_seed as string },
          ticket: readInfo(prior),
          nonce: body.nonce,
        },
        {
          recorded: true,
          scanId: prior.scan_id as string,
          withNames,
          ...opt("locale", q.locale),
        },
      );
    }
    const list = await deviceListRow(tx, d, body.listId);
    let secret = body.secret;
    if (body.ticketId) {
      if (!withNames) throw new ServiceError("profile_forbidden", 403);
      const [t] = (
        await tx.execute(sql`SELECT secret FROM tickets
          WHERE id = ${body.ticketId} AND edition_id = ${e.id}`)
      ).rows as { secret: string }[];
      if (!t) throw new ServiceError("ticket_not_found", 404);
      secret = t.secret;
    }
    const at = now();
    const { decided, ticket } = await decide(tx, core, {
      edition: e,
      list,
      secret: secret!,
      now: at,
    });
    let scanId: string | undefined;
    if (decided.outcome === "ok" && ticket) {
      scanId =
        (await recordScan(tx, {
          orgId: d.org_id,
          edition: e,
          listId: list.id,
          ticket,
          deviceId: d.id,
          nonce: body.nonce,
          at: new Date(at).toISOString(),
          offline: false,
        })) ?? undefined;
    }
    return answer(
      tx,
      { edition: e, decided, ticket, nonce: body.nonce },
      {
        recorded: scanId !== undefined,
        ...opt("scanId", scanId),
        withNames,
        ...opt("locale", q.locale),
      },
    );
  });
}

async function upload(
  { db, core, now }: ScannerEnv,
  caller: ScannerCaller,
  input: unknown,
): Promise<UploadAnswer> {
  const body = parse(checkInUploadSchema, input);
  return withOrg(db, caller.orgId, async (tx) => {
    const { d, e } = await loadDevice(tx, caller.deviceId, now);
    const lists = new Set((await listRows(tx, e.id)).map((l) => l.id));
    const results: UploadAnswer["results"] = [];
    for (const item of body.items) {
      if (item.kind === "undo") {
        results.push(await undoOwn(tx, d, item.nonce, Date.parse(item.at)));
        continue;
      }
      if (!lists.has(item.listId)) {
        results.push({ kind: "scan", nonce: item.nonce, result: "unknown_list" });
        continue;
      }
      let seed: string | null = null;
      try {
        seed = (JSON.parse(core.parseTicketSecret(item.secret)) as { seed: string }).seed;
      } catch {
        seed = null;
      }
      const [t] = seed
        ? ((
            await tx.execute(sql`SELECT id FROM tickets WHERE edition_id = ${e.id}
                AND seed = ${seed}
              UNION ALL
              SELECT ticket_id FROM ticket_revocations WHERE edition_id = ${e.id}
                AND seed = ${seed}
              LIMIT 1`)
          ).rows as { id: string }[])
        : [];
      if (!t || !seed) {
        results.push({ kind: "scan", nonce: item.nonce, result: "unknown_ticket" });
        continue;
      }
      const id = await recordScan(tx, {
        orgId: d.org_id,
        edition: e,
        listId: item.listId,
        ticket: { id: t.id, seed },
        deviceId: d.id,
        nonce: item.nonce,
        at: item.at,
        offline: true,
      });
      if (id) results.push({ kind: "scan", nonce: item.nonce, result: "recorded", scanId: id });
      else {
        const [r] = (
          await tx.execute(sql`SELECT id FROM checkin_scans
            WHERE device_id = ${d.id} AND nonce = ${item.nonce}`)
        ).rows as { id: string }[];
        results.push({
          kind: "scan",
          nonce: item.nonce,
          result: "repeat",
          ...opt("scanId", r?.id),
        });
      }
    }
    await tx.execute(sql`UPDATE checkin_devices SET queued = ${body.queued ?? null},
        last_seen_at = now()
      WHERE id = ${d.id}`);
    return { results };
  });
}

async function undo(
  { db, now }: ScannerEnv,
  caller: ScannerCaller,
  input: unknown,
): Promise<UploadAnswer["results"][number]> {
  const body = parse(checkInUndoSchema, input);
  return withOrg(db, caller.orgId, async (tx) => {
    const { d } = await loadDevice(tx, caller.deviceId, now);
    return undoOwn(tx, d, body.nonce, now());
  });
}

async function search(
  { db, now }: ScannerEnv,
  caller: ScannerCaller,
  q: { list?: string; q?: string; locale?: string },
): Promise<CheckInSearch> {
  return withOrg(db, caller.orgId, async (tx) => {
    const { d, e } = await loadDevice(tx, caller.deviceId, now);
    if (d.profile !== "names") throw new ServiceError("profile_forbidden", 403);
    const list = await deviceListRow(tx, d, q.list ?? "");
    return searchTickets(tx, e, list, q, true);
  });
}

async function counts(
  { db, now, readCounts }: ScannerEnv,
  caller: ScannerCaller,
  listId: string,
): Promise<CheckInCounts> {
  const list = await withOrg(db, caller.orgId, async (tx) => {
    const { d } = await loadDevice(tx, caller.deviceId, now);
    return deviceListRow(tx, d, listId);
  });
  return readCounts(caller.orgId, list);
}

export function scannerOps(
  env: ScannerEnv,
): Pick<
  CheckInService,
  "authenticate" | "pair" | "device" | "scan" | "upload" | "undo" | "search" | "counts"
> {
  return {
    authenticate: (header) => authenticate(env, header),
    pair: (input) => pair(env, input),
    device: (caller) => device(env, caller),
    scan: (caller, input, q) => scan(env, caller, input, q),
    upload: (caller, input) => upload(env, caller, input),
    undo: (caller, input) => undo(env, caller, input),
    search: (caller, q) => search(env, caller, q),
    counts: (caller, listId) => counts(env, caller, listId),
  };
}
