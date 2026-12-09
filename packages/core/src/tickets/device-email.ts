/**
 * An app install's verified address (My tickets): the buyer types an address in the app, a
 * 6-digit code is mailed to it, and once the code is typed back the install shows every paid order
 * of its event made with that address, as an order's link would claim it (`claims.ts`). It gives
 * no more than "find my orders" does: whoever reads the inbox gets the orders.
 *
 * - Asking (`request`) always answers the same, whether or not the address holds an order: the
 *   code is mailed to any address. It needs mail (409 `mail_not_configured`) and is limited in
 *   Postgres per install, per address and per address prefix (`DEVICE_EMAIL_*`), since an install
 *   is cheap to register. A new code replaces the install's last one.
 * - A code is 6 random digits, kept as an HMAC of the install, the address and the code under a key
 *   derived from the server's secret, valid `DEVICE_EMAIL_CODE_TTL_MS` for one success. Each wrong
 *   try counts on the code and the fifth ends it; wrong tries also count per address over a day
 *   (`DEVICE_EMAIL_FAILURE_LIMIT`), so a code mailed to someone else's inbox cannot be guessed by
 *   asking for new ones. Every refusal is the same 422 `code_invalid`: wrong, expired, used, ended,
 *   asked for another address, or never asked.
 * - A verified address replaces the install's previous one. Removing it (`unlink`) removes the
 *   orders it brought; the install's link claims stay. It goes with its install
 *   (`DELETE /v1/devices/{id}`), and when staff erase the address (`erase` of the staff's orders).
 */
import { createHash, createHmac, hkdfSync, randomInt, timingSafeEqual } from "node:crypto";
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  deviceEmailRequestSchema,
  deviceEmailVerifySchema,
  formEmailKey,
  isFormEmail,
  type DeviceEmail,
  type DeviceTickets,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import { ServiceError } from "../errors.ts";
import { truncateIp } from "../forms/limits.ts";
import { readMailIdentity, type MailIdentity } from "../organizations/mail.ts";
import type { DeviceAuth, DeviceSender } from "../push/devices.ts";
import type { SharedWindowLimiter } from "../rate-shared.ts";
import { deviceTickets, type DeviceTicketServiceOptions } from "./claims.ts";
import { pickText } from "./orders.ts";

/** How long a mailed code is good for. */
export const DEVICE_EMAIL_CODE_TTL_MS = 10 * 60_000;
/** Wrong tries a code takes; the last one ends it. */
export const DEVICE_EMAIL_CODE_ATTEMPTS = 5;
/** Codes asked per install in an hour. */
export const DEVICE_EMAIL_DEVICE_LIMIT = 5;
/** Codes mailed to one address in an hour, and in a day, whatever the install or event. */
export const DEVICE_EMAIL_ADDRESS_LIMIT = 5;
export const DEVICE_EMAIL_ADDRESS_DAY_LIMIT = 10;
/** Codes asked per address prefix (/24, /48) in an hour. */
export const DEVICE_EMAIL_SENDER_LIMIT = 20;
/** Wrong codes typed for one address in a day, whatever the install. */
export const DEVICE_EMAIL_FAILURE_LIMIT = 10;
const HOUR_MS = 3600_000;
const DAY_MS = 24 * HOUR_MS;

/** The code's mail, which the server writes and sends. */
export interface DeviceEmailCodeMail {
  to: string;
  code: string;
  locale: string;
  eventName: string;
  identity: MailIdentity;
}

export interface DeviceEmailServiceOptions {
  db: Db;
  site: DeviceTicketServiceOptions["site"];
  sharedLimiter: SharedWindowLimiter;
  /** The server's secret: the codes' HMAC key is derived from it. */
  secret: string;
  mail: {
    /** Whether the install sends mail. */
    readonly configured: boolean;
    send(m: DeviceEmailCodeMail): Promise<void>;
  };
  now?: () => number;
}

export interface DeviceEmailService {
  /** Whether the install may verify an address, the one it verified and the buyer's name. */
  status(auth: DeviceAuth): Promise<DeviceEmail>;
  /** Mails a code to the address. Answers nothing, whatever the address holds. */
  request(auth: DeviceAuth, input: unknown, sender: DeviceSender): Promise<void>;
  /** Links the address with its code: answers the install's tickets, the address's among them. */
  verify(auth: DeviceAuth, input: unknown, locale?: string): Promise<DeviceTickets>;
  /** Removes the install's address and its pending code. */
  unlink(auth: DeviceAuth): Promise<void>;
}

const invalidCode = () => new ServiceError("code_invalid", 422);

function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const r = schema.safeParse(input ?? {});
  if (!r.success) {
    const field = r.error.issues[0]?.path.map(String).join(".");
    throw new ServiceError("invalid_body", 400, field ? { field } : {});
  }
  return r.data;
}

/** The address as orders are compared by, or 400 `invalid_body` on `email`. */
function addressOf(value: string): string {
  const key = formEmailKey(value);
  if (!key || !isFormEmail(value.trim())) {
    throw new ServiceError("invalid_body", 400, { field: "email" });
  }
  return key;
}

export function createDeviceEmailService(o: DeviceEmailServiceOptions): DeviceEmailService {
  const now = () => (o.now ?? Date.now)();
  const hmacKey = Buffer.from(
    hkdfSync("sha256", o.secret, Buffer.alloc(0), "openodeon device email code v1", 32),
  );
  const codeHash = (deviceId: string, email: string, code: string) =>
    createHmac("sha256", hmacKey).update(`${deviceId}\n${email}\n${code}`).digest("hex");
  const addressKey = (email: string) => createHash("sha256").update(email).digest("hex");

  const limit = async (key: string, max: number, ms: number) => {
    const d = await o.sharedLimiter.hit(key, max, ms);
    if (!d.ok) throw new ServiceError("rate_limited", 429, { retryAfter: d.retryAfter });
  };

  return {
    status(auth) {
      return withOrg(o.db, auth.orgId, async (tx) => {
        const [row] = (
          await tx.execute(sql`SELECT email, verified_at FROM device_emails
            WHERE device_id = ${auth.deviceId}`)
        ).rows as { email: string; verified_at: string | Date }[];
        if (!row) {
          return { available: o.mail.configured, email: null, verifiedAt: null, name: null };
        }
        const [latest] = (
          await tx.execute(sql`SELECT name FROM orders
            WHERE event_id = ${auth.eventId} AND lower(email) = ${row.email}
              AND state = 'paid' AND NOT test AND anonymized_at IS NULL AND name IS NOT NULL
            ORDER BY created_at DESC LIMIT 1`)
        ).rows as { name: string }[];
        return {
          available: o.mail.configured,
          email: row.email,
          verifiedAt: new Date(row.verified_at).toISOString(),
          name: latest?.name ?? null,
        };
      });
    },

    async request(auth, input, sender) {
      const body = parse(deviceEmailRequestSchema, input);
      const email = addressOf(body.email);
      if (!o.mail.configured) throw new ServiceError("mail_not_configured", 409);
      const address = addressKey(email);
      await limit(`tickets.device_email d ${auth.deviceId}`, DEVICE_EMAIL_DEVICE_LIMIT, HOUR_MS);
      await limit(`tickets.device_email e ${address}`, DEVICE_EMAIL_ADDRESS_LIMIT, HOUR_MS);
      await limit(`tickets.device_email e1d ${address}`, DEVICE_EMAIL_ADDRESS_DAY_LIMIT, DAY_MS);
      await limit(
        `tickets.device_email p ${truncateIp(sender.address) ?? ""}`,
        DEVICE_EMAIL_SENDER_LIMIT,
        HOUR_MS,
      );
      const code = String(randomInt(0, 1_000_000)).padStart(6, "0");
      const expires = new Date(now() + DEVICE_EMAIL_CODE_TTL_MS).toISOString();
      const mail = await withOrg(o.db, auth.orgId, async (tx) => {
        const [e] = (
          await tx.execute(sql`SELECT e.name, e.default_locale, d.locale AS device_locale
            FROM events e JOIN devices d ON d.id = ${auth.deviceId}
            WHERE e.id = ${auth.eventId}`)
        ).rows as {
          name: Record<string, string>;
          default_locale: string;
          device_locale: string;
        }[];
        if (!e) throw new ServiceError("device_unauthorized", 401);
        await tx.execute(sql`INSERT INTO device_email_codes (org_id, device_id, email, code_hash,
            attempts, expires_at)
          VALUES (${auth.orgId}, ${auth.deviceId}, ${email},
            ${codeHash(auth.deviceId, email, code)}, 0, ${expires}::timestamptz)
          ON CONFLICT (device_id) DO UPDATE SET email = EXCLUDED.email,
            code_hash = EXCLUDED.code_hash, attempts = 0, expires_at = EXCLUDED.expires_at,
            created_at = now()`);
        const locale = body.locale ?? e.device_locale ?? e.default_locale;
        return {
          to: email,
          code,
          locale,
          eventName: pickText(e.name, locale, e.default_locale),
          identity: await readMailIdentity(tx),
        };
      });
      try {
        await o.mail.send(mail);
      } catch {
        // The sender logs why; the code stays, and asking again replaces it.
        throw new ServiceError("mail_unavailable", 502);
      }
    },

    async verify(auth, input, locale) {
      const body = parse(deviceEmailVerifySchema, input);
      const email = addressOf(body.email);
      const failures = `tickets.device_email v ${addressKey(email)}`;
      const peek = await o.sharedLimiter.peek(failures, DEVICE_EMAIL_FAILURE_LIMIT);
      if (!peek.ok) throw new ServiceError("rate_limited", 429, { retryAfter: peek.retryAfter });
      const given = Buffer.from(codeHash(auth.deviceId, email, body.code), "hex");
      const at = new Date(now()).toISOString();
      // A refusal is answered after the transaction, so a wrong try's count is kept.
      const out = await withOrg(o.db, auth.orgId, async (tx: Tx) => {
        const [row] = (
          await tx.execute(sql`SELECT email, code_hash, attempts,
              expires_at <= ${at}::timestamptz AS expired
            FROM device_email_codes WHERE device_id = ${auth.deviceId} FOR UPDATE`)
        ).rows as { email: string; code_hash: string; attempts: number; expired: boolean }[];
        // Compared in constant time, against a hash of nothing when there is no code.
        const held = Buffer.from(row?.code_hash ?? "0".repeat(64), "hex");
        const match = timingSafeEqual(given, held) && !!row && row.email === email;
        if (!row) return null;
        if (row.expired) {
          await tx.execute(sql`DELETE FROM device_email_codes WHERE device_id = ${auth.deviceId}`);
          return null;
        }
        if (!match) {
          await (row.attempts + 1 >= DEVICE_EMAIL_CODE_ATTEMPTS
            ? tx.execute(sql`DELETE FROM device_email_codes WHERE device_id = ${auth.deviceId}`)
            : tx.execute(sql`UPDATE device_email_codes SET attempts = attempts + 1
                WHERE device_id = ${auth.deviceId}`));
          return { kind: "wrong" as const };
        }
        await tx.execute(sql`DELETE FROM device_email_codes WHERE device_id = ${auth.deviceId}`);
        await tx.execute(sql`INSERT INTO device_emails (org_id, device_id, email, verified_at)
          VALUES (${auth.orgId}, ${auth.deviceId}, ${email}, ${at}::timestamptz)
          ON CONFLICT (device_id) DO UPDATE SET email = EXCLUDED.email,
            verified_at = EXCLUDED.verified_at`);
        return { kind: "linked" as const, tickets: await deviceTickets(tx, o.site, auth, locale) };
      });
      if (out?.kind === "linked") return out.tickets;
      if (out?.kind === "wrong")
        await o.sharedLimiter.hit(failures, DEVICE_EMAIL_FAILURE_LIMIT, DAY_MS);
      throw invalidCode();
    },

    async unlink(auth) {
      await withOrg(o.db, auth.orgId, async (tx) => {
        await tx.execute(sql`DELETE FROM device_emails WHERE device_id = ${auth.deviceId}`);
        await tx.execute(sql`DELETE FROM device_email_codes WHERE device_id = ${auth.deviceId}`);
      });
    },
  };
}

/** Deletes the codes mailed to verify an address that expired untyped. Answers how many. */
export async function deleteExpiredDeviceEmailCodes(tx: Tx): Promise<number> {
  const r = await tx.execute(sql`DELETE FROM device_email_codes WHERE expires_at < now()`);
  return r.rowCount ?? 0;
}

/** Removes the installs' links to address `email` (as compared) and the codes mailed to it. */
export async function unlinkDeviceEmails(tx: Tx, email: string): Promise<number> {
  const r = await tx.execute(sql`DELETE FROM device_emails WHERE email = ${email}`);
  await tx.execute(sql`DELETE FROM device_email_codes WHERE email = ${email}`);
  return r.rowCount ?? 0;
}
