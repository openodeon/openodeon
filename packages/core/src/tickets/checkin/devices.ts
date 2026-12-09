/** A paired scanner: its tokens, its row, what it and staff see of it, and the caller it is. */
import { createHash, randomBytes } from "node:crypto";
import type { Tx } from "@openodeon/db";
import {
  CHECKIN_DEVICE_EXPIRY_DAYS,
  uuid,
  type CheckInDeviceRecord,
  type CheckInProfile,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { CallerContext } from "../../access/context.ts";
import { ServiceError } from "../../errors.ts";
import { trimInstant } from "../../time.ts";
import { editionEnd, editionRow, type EditionRow } from "./edition.ts";
import { listRows, type ListRow } from "./lists.ts";
import { iso, isoSqlText, opt } from "./shared.ts";

export const PAIRING_TOKEN_PREFIX = "odeon_cp_";
export const DEVICE_TOKEN_PREFIX = "odeon_cd_";

export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export const newToken = (prefix: string) => prefix + randomBytes(32).toString("base64url");

export interface DeviceRow {
  id: string;
  org_id: string;
  event_id: string;
  edition_id: string;
  name: string;
  gate: string | null;
  profile: CheckInProfile;
  list_ids: string[];
  platform: string | null;
  app_version: string | null;
  queued: number | null;
  created_at: string;
  last_seen_at: string | null;
  last_sync_at: string | null;
  revoked_at: string | null;
}

export const DEVICE_COLUMNS = sql.raw(`d.id, d.org_id, d.event_id, d.edition_id, d.name, d.gate,
  d.profile, to_jsonb(d.list_ids) AS list_ids, d.platform, d.app_version, d.queued,
  ${isoSqlText("d.created_at")} AS created_at, ${isoSqlText("d.last_seen_at")} AS last_seen_at,
  ${isoSqlText("d.last_sync_at")} AS last_sync_at, ${isoSqlText("d.revoked_at")} AS revoked_at`);

/** When a device of edition `e` wipes what it holds: a week after the edition ends. */
function deviceExpiry(e: EditionRow): number | null {
  const end = editionEnd(e);
  return end === null ? null : end + CHECKIN_DEVICE_EXPIRY_DAYS * 86_400_000;
}

export const deviceLabel = (name: string | null, gate: string | null) =>
  name === null ? "admin" : gate ? `${name} (${gate})` : name;

export function deviceRecord(d: DeviceRow, e: EditionRow | null): CheckInDeviceRecord {
  const expires = e ? deviceExpiry(e) : null;
  return {
    id: d.id,
    editionId: d.edition_id,
    name: d.name,
    ...opt("gate", d.gate),
    profile: d.profile,
    listIds: d.list_ids,
    ...opt("platform", d.platform),
    ...opt("appVersion", d.app_version),
    ...opt("queued", d.queued),
    createdAt: trimInstant(d.created_at),
    ...opt("lastSeenAt", iso(d.last_seen_at)),
    ...opt("lastSyncAt", iso(d.last_sync_at)),
    ...opt("revokedAt", iso(d.revoked_at)),
    ...(expires !== null ? { expiresAt: new Date(expires).toISOString() } : {}),
  };
}

/** The caller a device's audited writes run as: `checkin:scan` and nothing else. */
export function deviceContext(d: DeviceRow, requestId?: string): CallerContext {
  return {
    orgId: d.org_id,
    userId: null,
    role: "sales",
    scopes: ["checkin:scan"],
    source: "api",
    clientName: `openodeon Scan: ${d.name}`,
    ...(requestId ? { requestId } : {}),
  };
}

export function deviceSelf(d: DeviceRow, e: EditionRow, now: number) {
  const expires = deviceExpiry(e) ?? now + CHECKIN_DEVICE_EXPIRY_DAYS * 86_400_000;
  return {
    id: d.id,
    eventId: d.event_id,
    editionId: d.edition_id,
    name: d.name,
    ...opt("gate", d.gate),
    profile: d.profile,
    listIds: d.list_ids,
    expiresAt: new Date(expires).toISOString(),
  };
}

/** The device `id`, live: not revoked (401 `device_revoked`) nor past its expiry at `now()`. */

export async function loadDevice(
  tx: Tx,
  id: string,
  now: () => number,
): Promise<{ d: DeviceRow; e: EditionRow }> {
  const [d] = (
    await tx.execute(sql`SELECT ${DEVICE_COLUMNS} FROM checkin_devices d WHERE d.id = ${id}`)
  ).rows as unknown as DeviceRow[];
  if (!d || d.revoked_at) throw new ServiceError("device_revoked", 401);
  const e = await editionRow(tx, d.edition_id);
  if (!e) throw new ServiceError("device_revoked", 401);
  const expires = deviceExpiry(e);
  if (expires !== null && expires <= now()) throw new ServiceError("device_expired", 401);
  return { d, e };
}

/** A device's list `id`: of its edition (404 `list_not_found`) and its lists (403). */
export async function deviceListRow(tx: Tx, d: DeviceRow, id: string): Promise<ListRow> {
  if (!uuid.safeParse(id).success) throw new ServiceError("list_not_found", 404);
  const [l] = await listRows(tx, d.edition_id, id);
  if (!l) throw new ServiceError("list_not_found", 404);
  if (d.list_ids.length && !d.list_ids.includes(l.id)) {
    throw new ServiceError("list_not_allowed", 403);
  }
  return l;
}
