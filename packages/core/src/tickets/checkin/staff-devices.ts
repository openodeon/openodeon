/**
 * Staff's side of the scanners: pairing codes and invites, and the devices of an edition. Reads
 * are `runRead`, writes one `runWrite` transaction each, all under `checkin:scan`.
 *
 * Locks, in the order each write takes them:
 *
 * - `createPairing`: the lapsed or replaced pairings it deletes, then the new pairing's row;
 * - `cancelPairing`: the pairing's row (its `DELETE`);
 * - `updateDevice`: the device's row `FOR UPDATE`;
 * - `revokeDevice`: the device's row (its `UPDATE`).
 */
import type { Db, Tx } from "@openodeon/db";
import {
  CHECKIN_INVITE_MS,
  CHECKIN_INVITE_PATH,
  CHECKIN_PAIRING_MS,
  checkInDeviceUpdateSchema,
  checkInPairingCreateSchema,
  uuid,
  type CheckInDeviceRecord,
  type CheckInInvite,
  type CheckInProfile,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { CallerContext } from "../../access/context.ts";
import { ServiceError } from "../../errors.ts";
import { pgArray } from "../../resources/store.ts";
import { isoSql, trimInstant } from "../../time.ts";
import { runRead, runWrite } from "../../write/path.ts";
import {
  DEVICE_COLUMNS,
  deviceRecord,
  hash,
  newToken,
  PAIRING_TOKEN_PREFIX,
  type DeviceRow,
} from "./devices.ts";
import { editionRow, staffEdition } from "./edition.ts";
import { opt, parse } from "./shared.ts";
import type { CheckInService } from "./types.ts";

interface StaffDeviceEnv {
  db: Db;
  now: () => number;
  /** The server's public address, without a trailing slash. */
  serverBase: string;
}

async function checkListIds(tx: Tx, editionId: string, ids: readonly string[]): Promise<void> {
  if (!ids.length) return;
  const found = (
    await tx.execute(sql`SELECT id FROM checkin_lists WHERE edition_id = ${editionId}
      AND deleted_at IS NULL AND id = ANY(${pgArray([...ids])}::uuid[])`)
  ).rows.length;
  if (found !== new Set(ids).size) {
    throw new ServiceError("reference_not_found", 422, { field: "listIds" });
  }
}

async function createPairing(
  { db, now, serverBase }: StaffDeviceEnv,
  ctx: CallerContext,
  input: unknown,
): Promise<{ id: string; token: string; expiresAt: string; qr: string; link?: string }> {
  const body = parse(checkInPairingCreateSchema, input);
  return runWrite(db, ctx, "checkin:scan", async (w) => {
    // A `names` device holds buyers' names and order codes: orders' data.
    if (body.profile === "names") w.require("orders:read");
    const e = await staffEdition(w.tx, body.editionId);
    await checkListIds(w.tx, e.id, body.listIds ?? []);
    // Codes that lapsed unused are of no use: gone when the next is made, and so is the
    // unused code this one replaces.
    await w.tx.execute(sql`DELETE FROM checkin_pairings
      WHERE edition_id = ${e.id} AND used_at IS NULL
        AND (expires_at < now() ${body.replaces ? sql`OR id = ${body.replaces}` : sql``})`);
    const token = newToken(PAIRING_TOKEN_PREFIX);
    const invite = body.invite === true;
    const expiresAt = new Date(
      now() + (invite ? CHECKIN_INVITE_MS : CHECKIN_PAIRING_MS),
    ).toISOString();
    const [p] = (
      await w.tx.execute(sql`INSERT INTO checkin_pairings (org_id, event_id, edition_id,
          code_hash, name, gate, profile, list_ids, invite, expires_at)
        VALUES (${ctx.orgId}, ${e.event_id}, ${e.id}, ${hash(token)}, ${body.name},
          ${body.gate ?? null}, ${body.profile}, ${pgArray(body.listIds ?? [])}::uuid[],
          ${invite}, ${expiresAt}::timestamptz)
        RETURNING id`)
    ).rows as { id: string }[];
    w.audit({
      action: "checkin_device.pairing",
      entityType: "edition",
      entityId: e.id,
      summary: {
        pairing: p!.id,
        name: body.name,
        profile: body.profile,
        ...(invite ? { invite: true } : {}),
      },
    });
    return {
      id: p!.id,
      token,
      expiresAt: trimInstant(expiresAt),
      qr: JSON.stringify({ openodeonScan: 1, api: `${serverBase}/v1`, token }),
      ...(invite ? { link: `${serverBase}${CHECKIN_INVITE_PATH}/${token}` } : {}),
    };
  });
}

async function cancelPairing(
  { db }: StaffDeviceEnv,
  ctx: CallerContext,
  id: string,
): Promise<void> {
  return runWrite(db, ctx, "checkin:scan", async (w) => {
    if (!uuid.safeParse(id).success) throw new ServiceError("pairing_not_found", 404);
    const [p] = (
      await w.tx.execute(sql`DELETE FROM checkin_pairings
        WHERE id = ${id} AND used_at IS NULL RETURNING edition_id`)
    ).rows as { edition_id: string }[];
    if (!p) throw new ServiceError("pairing_not_found", 404);
    w.audit({
      action: "checkin_device.pairing_cancel",
      entityType: "edition",
      entityId: p.edition_id,
      summary: { pairing: id },
    });
  });
}

async function invites(
  { db }: StaffDeviceEnv,
  ctx: CallerContext,
  editionId: unknown,
): Promise<{ items: CheckInInvite[] }> {
  return runRead(
    db,
    ctx,
    async (tx) => {
      const e = await staffEdition(tx, editionId);
      const rows = (
        await tx.execute(sql`SELECT p.id, p.name, p.gate, p.profile,
            to_jsonb(p.list_ids) AS list_ids, ${isoSql("p.created_at")} AS created_at,
            ${isoSql("p.expires_at")} AS expires_at
          FROM checkin_pairings p
          WHERE p.edition_id = ${e.id} AND p.invite AND p.used_at IS NULL
            AND p.expires_at > now()
          ORDER BY p.created_at DESC, p.id`)
      ).rows as {
        id: string;
        name: string;
        gate: string | null;
        profile: CheckInProfile;
        list_ids: string[];
        created_at: string;
        expires_at: string;
      }[];
      return {
        items: rows.map((r) => ({
          id: r.id,
          name: r.name,
          ...opt("gate", r.gate),
          profile: r.profile,
          listIds: r.list_ids,
          createdAt: trimInstant(r.created_at),
          expiresAt: trimInstant(r.expires_at),
        })),
      };
    },
    "checkin:scan",
  );
}

async function devices(
  { db }: StaffDeviceEnv,
  ctx: CallerContext,
  editionId: unknown,
): Promise<{ items: CheckInDeviceRecord[] }> {
  return runRead(
    db,
    ctx,
    async (tx) => {
      const e = await staffEdition(tx, editionId);
      const rows = (
        await tx.execute(sql`SELECT ${DEVICE_COLUMNS} FROM checkin_devices d
          WHERE d.edition_id = ${e.id} ORDER BY d.created_at, d.id`)
      ).rows as unknown as DeviceRow[];
      return { items: rows.map((d) => deviceRecord(d, e)) };
    },
    "checkin:scan",
  );
}

async function updateDevice(
  { db }: StaffDeviceEnv,
  ctx: CallerContext,
  id: string,
  input: unknown,
): Promise<CheckInDeviceRecord> {
  const body = parse(checkInDeviceUpdateSchema, input);
  return runWrite(db, ctx, "checkin:scan", async (w) => {
    if (body.profile === "names") w.require("orders:read");
    if (!uuid.safeParse(id).success) throw new ServiceError("not_found", 404);
    const [d] = (
      await w.tx.execute(sql`SELECT ${DEVICE_COLUMNS} FROM checkin_devices d
        WHERE d.id = ${id} FOR UPDATE`)
    ).rows as unknown as DeviceRow[];
    if (!d) throw new ServiceError("not_found", 404);
    if (d.revoked_at) throw new ServiceError("device_revoked", 409);
    if (body.listIds) await checkListIds(w.tx, d.edition_id, body.listIds);
    const [u] = (
      await w.tx.execute(sql`UPDATE checkin_devices d SET
          name = ${body.name ?? d.name},
          gate = ${body.gate === undefined ? d.gate : body.gate},
          profile = ${body.profile ?? d.profile},
          list_ids = ${pgArray(body.listIds ?? d.list_ids)}::uuid[],
          updated_at = now()
        WHERE d.id = ${id} RETURNING ${DEVICE_COLUMNS}`)
    ).rows as unknown as DeviceRow[];
    w.audit({
      action: "checkin_device.update",
      entityType: "checkin_device",
      entityId: id,
      summary: Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)),
    });
    return deviceRecord(u!, await editionRow(w.tx, u!.edition_id));
  });
}

async function revokeDevice(
  { db }: StaffDeviceEnv,
  ctx: CallerContext,
  id: string,
): Promise<CheckInDeviceRecord> {
  return runWrite(db, ctx, "checkin:scan", async (w) => {
    if (!uuid.safeParse(id).success) throw new ServiceError("not_found", 404);
    const [d] = (
      await w.tx.execute(sql`UPDATE checkin_devices d
        SET revoked_at = coalesce(revoked_at, now()), updated_at = now()
        WHERE d.id = ${id} RETURNING ${DEVICE_COLUMNS}`)
    ).rows as unknown as DeviceRow[];
    if (!d) throw new ServiceError("not_found", 404);
    w.audit({
      action: "checkin_device.revoke",
      entityType: "checkin_device",
      entityId: id,
      summary: { name: d.name },
    });
    return deviceRecord(d, await editionRow(w.tx, d.edition_id));
  });
}

export function staffDeviceOps(
  env: StaffDeviceEnv,
): Pick<
  CheckInService,
  "createPairing" | "cancelPairing" | "invites" | "devices" | "updateDevice" | "revokeDevice"
> {
  return {
    createPairing: (ctx, input) => createPairing(env, ctx, input),
    cancelPairing: (ctx, id) => cancelPairing(env, ctx, id),
    invites: (ctx, editionId) => invites(env, ctx, editionId),
    devices: (ctx, editionId) => devices(env, ctx, editionId),
    updateDevice: (ctx, id, input) => updateDevice(env, ctx, id, input),
    revokeDevice: (ctx, id) => revokeDevice(env, ctx, id),
  };
}
