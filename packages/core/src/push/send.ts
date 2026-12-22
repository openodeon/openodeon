/**
 * The database steps of sending a notification. The `push.send` job of the server runs
 * them around its transports:
 *
 * 1. `startSend`: under the notification's row lock, a scheduled notification whose time has come
 *    becomes `sending`, its audience is fanned out once into `push_deliveries`, and rows a killed
 *    worker left `in_flight` for too long become `failed` with `interrupted`;
 * 2. `claimDeliveries`: up to `PUSH_BATCH` due rows become `in_flight`, committed before anything
 *    is sent;
 * 3. `recordDeliveries`: what the transports made of them, with the notification's counters;
 * 4. `deliveryProgress` and `finishSend`: what is left, and the end state once nothing is.
 *
 * Rows only move forward, and a claimed row is never claimed again: a notification reaches an
 * install at most once, and a crash loses at most the batch in flight.
 */
import type { Tx } from "@openodeon/db";
import type { PushAudience, PushLink, PushPlatform } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { CallerContext } from "../access/context.ts";
import { auditIn } from "../write/path.ts";
import { audienceWhere } from "./audience.ts";
import type { DeliveryResult, PushLocales, PushText } from "./message.ts";

/** Rows claimed and recorded per transaction. */
export const PUSH_BATCH = 500;
/** Sends to one install before its row fails. */
export const PUSH_MAX_ATTEMPTS = 5;
/** An `in_flight` row older than this belongs to a run that died: it is not sent again. */
export const PUSH_INTERRUPTED_MS = 10 * 60_000;
const RETRY_BASE_MS = 5_000;
const RETRY_MAX_MS = 10 * 60_000;

/** A notification being sent, with what its messages need. */
export interface SendingNotification extends PushText, PushLocales {
  id: string;
  eventId: string;
}

/** A delivery code as stored: letters, digits, `_` and `.`, starting with a letter. */
export function deliveryCode(code: string): string {
  const clean = code.replace(/[^A-Za-z0-9_.]/g, "_").slice(0, 64);
  return /^[A-Za-z]/.test(clean) ? clean : `e_${clean}`.slice(0, 64);
}

/** A notification's error code (lowercase): `BadDeviceToken` → `bad_device_token`. */
const notificationCode = (code: string) =>
  deliveryCode(code)
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase();

/** Delay before trying a row again after its `attempts`-th try. */
export function retryDelay(attempts: number, retryAfterMs?: number): number {
  return Math.max(retryAfterMs ?? 0, Math.min(RETRY_BASE_MS * 2 ** attempts, RETRY_MAX_MS));
}

interface NotificationRow {
  event_id: string;
  state: string;
  send_at_due: boolean;
  targeted: number | null;
  title: Record<string, string>;
  body: Record<string, string>;
  link: PushLink | null;
  audience: PushAudience;
  default_locale: string;
  enabled_locales: string[];
}

/** Step 1. Null when there is nothing to send now (not due, cancelled, finished, deleted). */
export async function startSend(tx: Tx, id: string): Promise<SendingNotification | null> {
  const [n] = (
    await tx.execute(sql`
      SELECT n.event_id, n.state, coalesce(n.send_at <= now(), true) AS send_at_due, n.targeted,
        n.title, n.body, n.link, n.audience, e.default_locale, e.enabled_locales
      FROM push_notifications n JOIN events e ON e.id = n.event_id
      WHERE n.id = ${id} AND n.deleted_at IS NULL
      FOR UPDATE OF n`)
  ).rows as unknown as NotificationRow[];
  if (!n) return null;
  if (n.state === "scheduled") {
    if (!n.send_at_due) return null;
    await tx.execute(sql`
      UPDATE push_notifications SET state = 'sending', started_at = now(), updated_at = now()
      WHERE id = ${id}`);
  } else if (n.state !== "sending") {
    return null;
  }
  if (n.targeted === null) {
    const r = await tx.execute(sql`
      INSERT INTO push_deliveries (org_id, notification_id, device_id, platform)
      SELECT d.org_id, ${id}, d.id, d.platform FROM devices d
      WHERE ${audienceWhere(n.event_id, n.audience)}
      ON CONFLICT DO NOTHING`);
    await tx.execute(sql`
      UPDATE push_notifications SET targeted = ${r.rowCount ?? 0}, updated_at = now()
      WHERE id = ${id}`);
  }
  await tx.execute(sql`
    UPDATE push_deliveries SET status = 'failed', error = 'interrupted', updated_at = now()
    WHERE notification_id = ${id} AND status = 'in_flight'
      AND updated_at < now() - make_interval(secs => ${PUSH_INTERRUPTED_MS / 1000})`);
  return {
    id,
    eventId: n.event_id,
    title: n.title,
    body: n.body,
    ...(n.link ? { link: n.link } : {}),
    defaultLocale: n.default_locale,
    enabledLocales: n.enabled_locales,
  };
}

/**
 * Whether a notification a job was taken for more than `seconds` ago has stopped moving: it is
 * due or being sent, nothing was recorded for as long, and no run is in a transaction on it.
 * Holds its row lock, so it is not cancelled before the caller's transaction ends.
 */
export async function sendStalled(tx: Tx, id: string, seconds: number): Promise<boolean> {
  const r = await tx.execute(sql`
    SELECT 1 FROM push_notifications
    WHERE id = ${id} AND deleted_at IS NULL AND state IN ('scheduled', 'sending')
      AND updated_at < now() - make_interval(secs => ${seconds})
    FOR UPDATE SKIP LOCKED`);
  return r.rows.length > 0;
}

/** A claimed row, with what sending to the install needs. `token` is null when it lost it. */
export interface ClaimedDelivery {
  deviceId: string;
  platform: PushPlatform;
  attempts: number;
  token: string | null;
  apnsEnvironment: "production" | "sandbox" | null;
  locale: string;
}

/**
 * Step 2. The due rows, now `in_flight`; `cancelled` when the notification stopped being sent,
 * after its remaining rows were marked `cancelled`.
 */
export async function claimDeliveries(
  tx: Tx,
  id: string,
  limit = PUSH_BATCH,
): Promise<ClaimedDelivery[] | "cancelled"> {
  const [n] = (
    await tx.execute(sql`SELECT state FROM push_notifications WHERE id = ${id} FOR SHARE`)
  ).rows as { state: string }[];
  if (n?.state !== "sending") {
    await tx.execute(sql`
      UPDATE push_deliveries SET status = 'cancelled', updated_at = now()
      WHERE notification_id = ${id} AND status = 'pending'`);
    return "cancelled";
  }
  return (
    await tx.execute(sql`
      WITH due AS (
        SELECT device_id FROM push_deliveries
        WHERE notification_id = ${id} AND status = 'pending' AND next_attempt_at <= now()
        ORDER BY next_attempt_at, device_id LIMIT ${limit}
        FOR UPDATE SKIP LOCKED
      ), claimed AS (
        UPDATE push_deliveries p SET status = 'in_flight', attempts = p.attempts + 1,
          updated_at = now()
        FROM due WHERE p.notification_id = ${id} AND p.device_id = due.device_id
        RETURNING p.device_id, p.platform, p.attempts
      )
      SELECT c.device_id AS "deviceId", c.platform, c.attempts, d.push_token AS token,
        d.apns_environment AS "apnsEnvironment", d.locale
      FROM claimed c JOIN devices d ON d.id = c.device_id
      ORDER BY c.device_id`)
  ).rows as unknown as ClaimedDelivery[];
}

export interface DeliveryOutcome {
  delivery: ClaimedDelivery;
  /** The text's locale, when a message was made. */
  locale: string | null;
  result: DeliveryResult;
}

/** Step 3. Records outcomes of claimed rows, removes dead tokens and adds to the counters. */
export async function recordDeliveries(
  tx: Tx,
  id: string,
  outcomes: readonly DeliveryOutcome[],
  now = Date.now(),
): Promise<void> {
  if (!outcomes.length) return;
  const rows = outcomes.map(({ delivery: d, locale, result: r }) => {
    const retry = r.status === "retry" && d.attempts < PUSH_MAX_ATTEMPTS;
    const status = retry ? "pending" : r.status === "retry" ? "failed" : r.status;
    return {
      device_id: d.deviceId,
      status,
      error: r.status === "sent" ? null : deliveryCode(r.error),
      locale,
      next_at: retry
        ? new Date(now + retryDelay(d.attempts, r.status === "retry" ? r.retryAfterMs : undefined))
        : null,
      token: r.status === "invalid" ? d.token : null,
    };
  });
  await tx.execute(sql`
    UPDATE push_deliveries p SET status = r.status, error = r.error,
      locale = coalesce(r.locale, p.locale),
      next_attempt_at = coalesce(r.next_at, p.next_attempt_at),
      sent_at = CASE WHEN r.status = 'sent' THEN now() ELSE p.sent_at END, updated_at = now()
    FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(device_id uuid, status text,
      error text, locale text, next_at timestamptz)
    WHERE p.notification_id = ${id} AND p.device_id = r.device_id AND p.status = 'in_flight'`);
  const dead = rows.filter((r) => r.token !== null);
  if (dead.length) {
    // Only the token that failed: the install may have sent a new one meanwhile.
    await tx.execute(sql`
      UPDATE devices d SET push_token = NULL, token_invalid_at = now(), updated_at = now()
      FROM jsonb_to_recordset(${JSON.stringify(dead)}::jsonb) AS r(device_id uuid, token text)
      WHERE d.id = r.device_id AND d.push_token = r.token`);
  }
  const count = (s: string) => rows.filter((r) => r.status === s).length;
  await tx.execute(sql`
    UPDATE push_notifications SET sent = sent + ${count("sent")},
      failed = failed + ${count("failed")}, invalid = invalid + ${count("invalid")},
      updated_at = now()
    WHERE id = ${id}`);
}

export interface DeliveryProgress {
  pending: number;
  inFlight: number;
  /** When the earliest pending row is due, null without pending rows. */
  nextAt: Date | null;
}

/** Step 4. What is left of a notification's rows. */
export async function deliveryProgress(tx: Tx, id: string): Promise<DeliveryProgress> {
  const [r] = (
    await tx.execute(sql`
      SELECT count(*) FILTER (WHERE status = 'pending')::int AS pending,
        count(*) FILTER (WHERE status = 'in_flight')::int AS in_flight,
        min(next_attempt_at) FILTER (WHERE status = 'pending') AS next_at
      FROM push_deliveries WHERE notification_id = ${id}`)
  ).rows as { pending: number; in_flight: number; next_at: string | Date | null }[];
  return {
    pending: r?.pending ?? 0,
    inFlight: r?.in_flight ?? 0,
    nextAt: r?.next_at ? new Date(r.next_at) : null,
  };
}

/**
 * Step 4, once no row is pending or in flight: counters recounted from the rows, and a sending
 * notification ends `sent`, or `failed` when nothing was sent and something failed, with the
 * commonest code. A cancelled one keeps its state and gets exact counters. Audited as
 * `push_notification.finish`.
 */
export async function finishSend(tx: Tx, ctx: CallerContext, id: string): Promise<void> {
  const [n] = (
    await tx.execute(sql`SELECT state FROM push_notifications WHERE id = ${id} FOR UPDATE`)
  ).rows as { state: string }[];
  if (n?.state !== "sending" && n?.state !== "cancelled") return;
  const [c] = (
    await tx.execute(sql`
      SELECT count(*) FILTER (WHERE status = 'sent')::int AS sent,
        count(*) FILTER (WHERE status = 'failed')::int AS failed,
        count(*) FILTER (WHERE status = 'invalid')::int AS invalid,
        count(*) FILTER (WHERE status IN ('pending', 'in_flight'))::int AS open,
        (SELECT error FROM push_deliveries WHERE notification_id = ${id} AND status = 'failed'
          GROUP BY error ORDER BY count(*) DESC, error LIMIT 1) AS commonest
      FROM push_deliveries WHERE notification_id = ${id}`)
  ).rows as { sent: number; failed: number; invalid: number; open: number; commonest: string }[];
  if (!c || (n.state === "sending" && c.open > 0)) return;
  if (n.state === "cancelled") {
    await tx.execute(sql`
      UPDATE push_notifications SET sent = ${c.sent}, failed = ${c.failed},
        invalid = ${c.invalid}, updated_at = now()
      WHERE id = ${id}`);
    return;
  }
  const failed = c.sent === 0 && c.failed > 0;
  const error = failed && c.commonest ? notificationCode(c.commonest) : null;
  await tx.execute(sql`
    UPDATE push_notifications SET state = ${failed ? "failed" : "sent"}, sent = ${c.sent},
      failed = ${c.failed}, invalid = ${c.invalid}, error = ${error}, finished_at = now(),
      updated_at = now()
    WHERE id = ${id}`);
  await auditIn(tx, ctx, {
    action: "push_notification.finish",
    entityType: "push_notification",
    entityId: id,
    summary: {
      state: failed ? "failed" : "sent",
      sent: c.sent,
      failed: c.failed,
      invalid: c.invalid,
      ...(error ? { error } : {}),
    },
  });
}

/** Ends a notification that cannot be sent at all (a job's last attempt failed). */
export async function failSend(tx: Tx, ctx: CallerContext, id: string, code: string) {
  const error = notificationCode(code);
  const r = await tx.execute(sql`
    UPDATE push_notifications SET state = 'failed', error = ${error}, finished_at = now(),
      updated_at = now()
    WHERE id = ${id} AND state IN ('scheduled', 'sending')`);
  if (!r.rowCount) return;
  await tx.execute(sql`
    UPDATE push_deliveries SET status = 'failed', error = ${deliveryCode(code)}, updated_at = now()
    WHERE notification_id = ${id} AND status IN ('pending', 'in_flight')`);
  await auditIn(tx, ctx, {
    action: "push_notification.finish",
    entityType: "push_notification",
    entityId: id,
    summary: { state: "failed", error },
  });
}
