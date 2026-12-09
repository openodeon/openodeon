/**
 * App installs and their favorites. Everything here is public: an install registers
 * without a session, then authenticates every call with the secret it got back.
 *
 * Registering is checked in this order, after the body's shape:
 *
 * 1. the event exists, else 404 `event_not_found`;
 * 2. the rate limits, else 429 `rate_limited` with `retryAfter`;
 * 3. the proof of work, signed for the event, in its lifetime, solved and not seen before, else
 *    422 `challenge_invalid`;
 * 4. one transaction stores the install.
 *
 * Favorites are merged by the Rust core (`mergeFavorites`, openodeon-sync), the function the apps
 * run, so the server and every phone agree on the result. An install's calls write no audit entry:
 * they are not staff actions.
 *
 * The stats call adds the install's counters to the event's rollups with
 * `addStatCounts` and keeps nothing else: no install id with a count, no line logged with them.
 * An event whose live app has `measurement: "off"` counts nothing, so the call is accepted and
 * adds nothing.
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  APP_MEASUREMENT_DEFAULT,
  ianaTimeZone,
  localeTag,
  pushPlatform,
  pushTopic,
  uuid,
  type StatsBody,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { CoreBinding } from "../binding.ts";
import { ServiceError } from "../errors.ts";
import {
  checkFormChallenge,
  FORM_CHALLENGE_BITS,
  FORM_CHALLENGE_SKEW_MS,
  FORM_CHALLENGE_TTL_MS,
  issueFormChallenge,
  type FormChallenge,
} from "../forms/challenge.ts";
import { truncateIp } from "../forms/limits.ts";
import { addStatCounts, statHourWindow, statsBodyHours } from "../insights/write.ts";
import { createWindowLimiter, type WindowLimiter } from "../rate.ts";
import { pgArray } from "../resources/store.ts";
import { isoSql, trimInstant } from "../time.ts";
import { publicLookup } from "../organizations/suspension.ts";

/** The largest body of a registration or update, in bytes. */
export const DEVICE_BODY_MAX = 8 * 1024;
/** The largest body of a favorites merge, in bytes: 500 entries of about 120 bytes. */
export const FAVORITES_BODY_MAX = 128 * 1024;
/** Entries one merge takes, and entries one install keeps (un-favorites included). */
export const FAVORITES_BATCH_MAX = 500;
export const FAVORITES_MAX = 5000;

/**
 * Registrations per event and address prefix, and per event, in `DEVICE_WINDOW_MS`. The limit per
 * prefix is loose on purpose: a venue's wifi puts thousands of phones behind one address.
 */
export const DEVICE_SENDER_LIMIT = 300;
export const DEVICE_EVENT_LIMIT = 20_000;
export const DEVICE_WINDOW_MS = 10 * 60_000;
/** Calls of one install in `DEVICE_WINDOW_MS`. */
export const DEVICE_CALL_LIMIT = 120;
/**
 * Calls of `POST /v1/devices/{id}/claims` per install in the same window, counted apart from the
 * others: an app asks it every few seconds while a checkout it opened is on screen, and that must
 * not use up what its other calls may make.
 */
export const CLAIM_POLL_LIMIT = 240;

/**
 * `<kind>:<id>`: the kinds the server acts on are link target entities. Any other kind of this
 * shape is stored and returned, so an app that knows more kinds than the server loses nothing.
 */
export const FAVORITE_ITEM_ID = /^([a-z][a-z_]{0,31}):([A-Za-z0-9_-]{1,64})$/;

const deviceFields = {
  appVersion: z.string().trim().min(1).max(64).describe("The app's version, e.g. `1.4.2`."),
  build: z.int().min(0).max(2_147_483_647).describe("The app's build number."),
  locale: localeTag
    .max(64)
    .describe("The content locale the app shows (BCP 47), matched against the event's locales."),
  timeZone: ianaTimeZone.describe("The device's IANA time zone."),
  pushToken: z
    .string()
    .min(1)
    .max(4096)
    .describe("The APNs device token (hex) or the FCM registration token."),
  apnsEnvironment: z
    .enum(["production", "sandbox"])
    .describe("iOS only: the APNs environment of the build. Default `production`."),
  notificationsEnabled: z.boolean().describe("The user allowed notifications. Default false."),
  topics: z
    .array(pushTopic)
    .max(50)
    .describe("Topics the user opted into, named by the app (`[a-z0-9][a-z0-9_.-]{0,63}`)."),
};

export const deviceRegisterSchema = z
  .object({
    pow: z
      .string()
      .max(512)
      .describe("The solved challenge, `{challenge}:{n}` (`GET /devices/challenge`)."),
    platform: pushPlatform,
    appVersion: deviceFields.appVersion,
    build: deviceFields.build.optional(),
    locale: deviceFields.locale,
    timeZone: deviceFields.timeZone.optional(),
    pushToken: deviceFields.pushToken.optional(),
    apnsEnvironment: deviceFields.apnsEnvironment.optional(),
    notificationsEnabled: deviceFields.notificationsEnabled.optional(),
    topics: deviceFields.topics.optional(),
  })
  .meta({ id: "DeviceRegister" });
export type DeviceRegister = z.infer<typeof deviceRegisterSchema>;

export const deviceUpdateSchema = z
  .object({
    appVersion: deviceFields.appVersion.optional(),
    build: deviceFields.build.nullable().optional(),
    locale: deviceFields.locale.optional(),
    timeZone: deviceFields.timeZone.nullable().optional(),
    pushToken: deviceFields.pushToken.nullable().optional(),
    apnsEnvironment: deviceFields.apnsEnvironment.optional(),
    notificationsEnabled: deviceFields.notificationsEnabled.optional(),
    topics: deviceFields.topics.optional(),
  })
  .meta({ id: "DeviceUpdate" });
export type DeviceUpdate = z.infer<typeof deviceUpdateSchema>;

export const deviceSchema = z
  .object({
    id: uuid,
    eventId: uuid,
    platform: pushPlatform,
    appVersion: z.string(),
    build: z.int().optional(),
    locale: z.string(),
    timeZone: z.string().optional(),
    pushToken: z.boolean().describe("The server holds a push token. The token is never sent back."),
    apnsEnvironment: z.enum(["production", "sandbox"]).optional(),
    notificationsEnabled: z.boolean(),
    topics: z.array(z.string()),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .meta({ id: "Device" });
export type Device = z.infer<typeof deviceSchema>;

export const deviceRegisteredSchema = z
  .object({
    id: uuid.describe("The install's id. Keep it with the secret."),
    secret: z
      .string()
      .describe(
        "Shown once. Keep it in the Keychain or Keystore and send it as `Authorization: Bearer <secret>`.",
      ),
    device: deviceSchema,
  })
  .meta({ id: "DeviceRegistered" });

/** A favorite exactly as openodeon-sync serialises it. */
export const favoriteSchema = z
  .object({
    itemId: z
      .string()
      .regex(FAVORITE_ITEM_ID)
      .describe("`<kind>:<id>`: `session:<uuid>`, `participant:<uuid>`, `place:<uuid>`, ..."),
    favorite: z
      .boolean()
      .describe("False records an un-favorite, which can win over an older true."),
    updatedAt: z
      .int()
      .min(0)
      .max(Number.MAX_SAFE_INTEGER)
      .describe("Milliseconds since the epoch, from the device clock."),
    deviceId: z.string().min(1).max(64).describe("The install's id."),
  })
  .meta({ id: "Favorite" });
export type Favorite = z.infer<typeof favoriteSchema>;

export const favoritesSchema = z
  .object({ favorites: z.array(favoriteSchema) })
  .meta({ id: "Favorites" });

export const favoritesMergeSchema = z
  .object({ favorites: z.array(favoriteSchema).max(FAVORITES_BATCH_MAX) })
  .meta({ id: "FavoritesMerge" });

/** An install that proved it holds its secret. */
export interface DeviceAuth {
  orgId: string;
  eventId: string;
  deviceId: string;
}

export interface DeviceSender {
  /** The caller's address, behind the trusted proxies. Only its prefix is counted. */
  address: string | null;
}

export interface DeviceServiceOptions {
  core: Pick<CoreBinding, "mergeFavorites">;
  /** The install's auth secret: the challenge's signing key is derived from it. */
  secret: string;
  /**
   * Leading zero bits a registration challenge asks for (`ODEON_DEVICES_POW_BITS`). Every app
   * build solves the challenge, so the server can always ask for it: a build that shipped
   * without the solver could never be made to, and it stays installed for years.
   */
  bits?: number;
  limiter?: WindowLimiter;
  now?: () => number;
  /** The per-event registration ceiling tripped (`devices.flood`). */
  onFlood?(eventId: string): void;
}

export interface DeviceService {
  challenge(eventId: string): Promise<FormChallenge>;
  /** Registers an install of the app of `eventId` (404 `event_not_found` for no live event). */
  register(
    eventId: string,
    input: DeviceRegister,
    sender: DeviceSender,
  ): Promise<{ id: string; secret: string; device: Device }>;
  /**
   * The install `id` when `secret` is its secret, else 401 `device_unauthorized`. Counted against
   * its calls; `bucket` `claims` counts a code's claim apart (`CLAIM_POLL_LIMIT`).
   */
  authenticate(id: string, secret: string | null, bucket?: "claims"): Promise<DeviceAuth>;
  get(auth: DeviceAuth): Promise<Device>;
  update(auth: DeviceAuth, patch: DeviceUpdate): Promise<Device>;
  /**
   * Deletes the install with its favorites, delivery records, claims and verified address
   * (`ON DELETE CASCADE`).
   */
  remove(auth: DeviceAuth): Promise<void>;
  favorites(auth: DeviceAuth): Promise<Favorite[]>;
  mergeFavorites(auth: DeviceAuth, entries: Favorite[]): Promise<Favorite[]>;
  /**
   * Adds the install's counters to the event's, in one transaction. A UTC hour outside
   * `statHourWindow` is 400 `invalid_body` with `field`
   * (`hours.<i>.hour`). Adds nothing when the live app's `measurement` is `off`.
   */
  addStats(auth: DeviceAuth, body: StatsBody): Promise<void>;
}

const hashSecret = (secret: string) => createHash("sha256").update(secret).digest("base64url");

/** Whether `secret` hashes to `stored`, compared in constant time. */
function secretMatches(secret: string, stored: string): boolean {
  const given = Buffer.from(hashSecret(secret));
  const held = Buffer.from(stored);
  return given.length === held.length && timingSafeEqual(given, held);
}

/** The subject a registration challenge is signed for: never a form's id. */
const challengeSubject = (eventId: string) => `devices-${eventId}`;

const DEVICE_SELECT = sql`id, event_id, platform, app_version, build, locale, time_zone,
  push_token IS NOT NULL AS has_token, apns_environment, notifications_enabled, topics,
  ${isoSql("created_at")} AS created_at, ${isoSql("updated_at")} AS updated_at`;

interface DeviceRow {
  id: string;
  event_id: string;
  platform: "ios" | "android";
  app_version: string;
  build: number | null;
  locale: string;
  time_zone: string | null;
  has_token: boolean;
  apns_environment: "production" | "sandbox" | null;
  notifications_enabled: boolean;
  topics: string[];
  created_at: string;
  updated_at: string;
}

function deviceOf(r: DeviceRow): Device {
  return {
    id: r.id,
    eventId: r.event_id,
    platform: r.platform,
    appVersion: r.app_version,
    ...(r.build !== null ? { build: r.build } : {}),
    locale: r.locale,
    ...(r.time_zone !== null ? { timeZone: r.time_zone } : {}),
    pushToken: r.has_token,
    ...(r.apns_environment !== null ? { apnsEnvironment: r.apns_environment } : {}),
    notificationsEnabled: r.notifications_enabled,
    topics: r.topics,
    createdAt: trimInstant(r.created_at),
    updatedAt: trimInstant(r.updated_at),
  };
}

/**
 * Clears `token` from the event's other installs: a token belongs to one install at a time. An
 * Android reinstall registers as a new install with the token the old one held, and would
 * otherwise get every push twice.
 */
async function releaseToken(tx: Tx, eventId: string, token: string, keep: string): Promise<void> {
  await tx.execute(sql`
    UPDATE devices SET push_token = NULL, updated_at = now()
    WHERE event_id = ${eventId} AND push_token = ${token} AND id <> ${keep}`);
}

interface FavoriteRow {
  item_id: string;
  favorite: boolean;
  updated_at_ms: string | number;
  writer: string;
}

const favoriteOf = (r: FavoriteRow): Favorite => ({
  itemId: r.item_id,
  favorite: r.favorite,
  updatedAt: Number(r.updated_at_ms),
  deviceId: r.writer,
});

async function readFavorites(tx: Tx, deviceId: string): Promise<Favorite[]> {
  const rows = (
    await tx.execute(sql`
      SELECT item_id, favorite, updated_at_ms, writer FROM device_favorites
      WHERE device_id = ${deviceId} ORDER BY item_id COLLATE "C"`)
  ).rows as unknown as FavoriteRow[];
  return rows.map(favoriteOf);
}

const sameFavorite = (a: Favorite, b: Favorite) =>
  a.favorite === b.favorite && a.updatedAt === b.updatedAt && a.deviceId === b.deviceId;

export function createDeviceService(db: Db, o: DeviceServiceOptions): DeviceService {
  const now = o.now ?? Date.now;
  const bits = o.bits ?? FORM_CHALLENGE_BITS;
  const limiter = o.limiter ?? createWindowLimiter(now);

  async function eventOrg(eventId: string): Promise<string> {
    if (!uuid.safeParse(eventId).success) throw new ServiceError("event_not_found", 404);
    const [r] = await publicLookup<{ org_id: string }>(
      db,
      sql`odeon_public_event_by_id(${eventId})`,
    );
    if (!r) throw new ServiceError("event_not_found", 404);
    return r.org_id;
  }

  const read = async (tx: Tx, id: string) => {
    const [r] = (await tx.execute(sql`SELECT ${DEVICE_SELECT} FROM devices WHERE id = ${id}`))
      .rows as unknown as DeviceRow[];
    if (!r) throw new ServiceError("device_unauthorized", 401);
    return deviceOf(r);
  };

  return {
    async challenge(eventId) {
      await eventOrg(eventId);
      return issueFormChallenge(o.secret, challengeSubject(eventId), bits, now());
    },

    async register(eventId, input, sender) {
      const orgId = await eventOrg(eventId);
      const prefix = truncateIp(sender.address);
      const rate = limiter.hit(
        `r ${eventId} ${prefix ?? ""}`,
        DEVICE_SENDER_LIMIT,
        DEVICE_WINDOW_MS,
      );
      if (!rate.ok) throw new ServiceError("rate_limited", 429, { retryAfter: rate.retryAfter });
      const flood = limiter.hit(`e ${eventId}`, DEVICE_EVENT_LIMIT, DEVICE_WINDOW_MS);
      if (!flood.ok) {
        if (flood.first) o.onFlood?.(eventId);
        throw new ServiceError("rate_limited", 429, { retryAfter: flood.retryAfter });
      }
      const checked = await checkFormChallenge(
        o.secret,
        challengeSubject(eventId),
        input.pow,
        now(),
      );
      if (!checked) throw new ServiceError("challenge_invalid", 422);

      const secret = randomBytes(32).toString("base64url");
      const id = crypto.randomUUID();
      const expires = new Date(checked.issuedAt + FORM_CHALLENGE_TTL_MS + FORM_CHALLENGE_SKEW_MS);
      const device = await withOrg(db, orgId, async (tx) => {
        // Single use, in the table form posts spend their challenges in.
        const spent = await tx.execute(sql`
          INSERT INTO form_challenges (org_id, nonce, expires_at)
          VALUES (${orgId}, ${checked.nonce}, ${expires.toISOString()}::timestamptz)
          ON CONFLICT DO NOTHING RETURNING nonce`);
        if (spent.rows.length !== 1) throw new ServiceError("challenge_invalid", 422);
        if (input.pushToken) await releaseToken(tx, eventId, input.pushToken, id);
        await tx.execute(sql`
          INSERT INTO devices (id, org_id, event_id, secret_hash, platform, app_version, build,
            locale, time_zone, push_token, apns_environment, notifications_enabled, topics)
          VALUES (${id}, ${orgId}, ${eventId}, ${hashSecret(secret)}, ${input.platform},
            ${input.appVersion}, ${input.build ?? null}, ${input.locale}, ${input.timeZone ?? null},
            ${input.pushToken ?? null},
            ${input.platform === "ios" ? (input.apnsEnvironment ?? "production") : null},
            ${input.notificationsEnabled ?? false}, ${pgArray(input.topics ?? [])}::text[])`);
        return read(tx, id);
      });
      return { id, secret, device };
    },

    async authenticate(id, secret, bucket) {
      const refused = () => new ServiceError("device_unauthorized", 401);
      if (!secret || secret.length > 128 || !uuid.safeParse(id).success) throw refused();
      const [owner] = await publicLookup<{ org_id: string }>(db, sql`odeon_public_device(${id})`);
      if (!owner) throw refused();
      // Counted for installs that exist only: unknown ids would fill the limiter.
      const rate = bucket
        ? limiter.hit(`d ${bucket} ${id}`, CLAIM_POLL_LIMIT, DEVICE_WINDOW_MS)
        : limiter.hit(`d ${id}`, DEVICE_CALL_LIMIT, DEVICE_WINDOW_MS);
      if (!rate.ok) throw new ServiceError("rate_limited", 429, { retryAfter: rate.retryAfter });
      const row = await withOrg(db, owner.org_id, async (tx) => {
        const [r] = (
          await tx.execute(sql`
            SELECT event_id, secret_hash, last_seen_at < now() - interval '1 hour' AS unseen
            FROM devices WHERE id = ${id}`)
        ).rows as { event_id: string; secret_hash: string; unseen: boolean }[];
        if (!r || !secretMatches(secret, r.secret_hash)) return null;
        // An install that calls is alive: at most one write an hour for it.
        if (r.unseen) {
          await tx.execute(sql`
            UPDATE devices SET last_seen_at = now()
            WHERE id = ${id} AND last_seen_at < now() - interval '1 hour'`);
        }
        return r;
      });
      if (!row) throw refused();
      return { orgId: owner.org_id, eventId: row.event_id, deviceId: id };
    },

    get(auth) {
      return withOrg(db, auth.orgId, (tx) => read(tx, auth.deviceId));
    },

    update(auth, patch) {
      return withOrg(db, auth.orgId, async (tx) => {
        const [cur] = (
          await tx.execute(sql`SELECT platform FROM devices WHERE id = ${auth.deviceId} FOR UPDATE`)
        ).rows as { platform: string }[];
        if (!cur) throw new ServiceError("device_unauthorized", 401);
        const sets = [];
        const col = (name: string, v: unknown) => sql`${sql.raw(name)} = ${v ?? null}`;
        if (patch.appVersion !== undefined) sets.push(col("app_version", patch.appVersion));
        if (patch.build !== undefined) sets.push(col("build", patch.build));
        if (patch.locale !== undefined) sets.push(col("locale", patch.locale));
        if (patch.timeZone !== undefined) sets.push(col("time_zone", patch.timeZone));
        if (patch.notificationsEnabled !== undefined) {
          sets.push(col("notifications_enabled", patch.notificationsEnabled));
        }
        if (patch.topics !== undefined) {
          sets.push(sql`topics = ${pgArray(patch.topics)}::text[]`);
        }
        if (patch.apnsEnvironment !== undefined && cur.platform === "ios") {
          sets.push(col("apns_environment", patch.apnsEnvironment));
        }
        if (patch.pushToken !== undefined) {
          if (patch.pushToken) {
            await releaseToken(tx, auth.eventId, patch.pushToken, auth.deviceId);
          }
          sets.push(col("push_token", patch.pushToken));
          sets.push(sql`token_invalid_at = NULL`);
        }
        sets.push(sql`updated_at = now()`, sql`last_seen_at = now()`);
        await tx.execute(
          sql`UPDATE devices SET ${sql.join(sets, sql`, `)} WHERE id = ${auth.deviceId}`,
        );
        return read(tx, auth.deviceId);
      });
    },

    async remove(auth) {
      await withOrg(db, auth.orgId, (tx) =>
        // Favorites, deliveries, claims and its verified address go with it (ON DELETE CASCADE).
        tx.execute(sql`DELETE FROM devices WHERE id = ${auth.deviceId}`),
      );
    },

    favorites(auth) {
      return withOrg(db, auth.orgId, (tx) => readFavorites(tx, auth.deviceId));
    },

    mergeFavorites(auth, entries) {
      const other = entries.findIndex((f) => f.deviceId !== auth.deviceId);
      if (other >= 0) throw new ServiceError("device_mismatch", 422, { index: other });
      return withOrg(db, auth.orgId, async (tx) => {
        // One merge at a time per install.
        await tx.execute(sql`SELECT 1 FROM devices WHERE id = ${auth.deviceId} FOR UPDATE`);
        const stored = await readFavorites(tx, auth.deviceId);
        const merged = JSON.parse(
          o.core.mergeFavorites(JSON.stringify(stored), JSON.stringify(entries)),
        ) as Favorite[];
        if (merged.length > FAVORITES_MAX) throw new ServiceError("too_many_favorites", 422);
        const before = new Map(stored.map((f) => [f.itemId, f]));
        const changed = merged.filter((f) => {
          const was = before.get(f.itemId);
          return !was || !sameFavorite(was, f);
        });
        if (changed.length) {
          const rows = changed.map((f) => {
            const [, kind, ref] = FAVORITE_ITEM_ID.exec(f.itemId)!;
            return {
              item_id: f.itemId,
              kind: kind!,
              ref_id: ref!,
              favorite: f.favorite,
              updated_at_ms: f.updatedAt,
              writer: f.deviceId,
            };
          });
          await tx.execute(sql`
            INSERT INTO device_favorites (org_id, device_id, event_id, item_id, kind, ref_id,
              favorite, updated_at_ms, writer)
            SELECT ${auth.orgId}, ${auth.deviceId}, ${auth.eventId}, r.item_id, r.kind, r.ref_id,
              r.favorite, r.updated_at_ms, r.writer
            FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(item_id text, kind text,
              ref_id text, favorite boolean, updated_at_ms bigint, writer text)
            ON CONFLICT (device_id, item_id) DO UPDATE SET favorite = excluded.favorite,
              updated_at_ms = excluded.updated_at_ms, writer = excluded.writer`);
        }
        return merged;
      });
    },

    async addStats(auth, body) {
      await withOrg(db, auth.orgId, async (tx) => {
        // The app the install runs is the live version; before the first publish, the default
        // document, which has no `measurement`.
        const [ev] = (
          await tx.execute(sql`
            SELECT av.body #>> '{app,measurement}' AS measurement
            FROM events e
            LEFT JOIN apps a ON a.event_id = e.id
            LEFT JOIN app_versions av ON av.event_id = a.event_id AND av.version = a.live_version
            WHERE e.id = ${auth.eventId}`)
        ).rows as { measurement: string | null }[];
        if (!ev) throw new ServiceError("device_unauthorized", 401);
        const { earliest, latest } = statHourWindow(new Date(now()));
        const outside = body.hours.findIndex((h) => h.hour < earliest || h.hour > latest);
        if (outside >= 0) {
          throw new ServiceError("invalid_body", 400, { field: `hours.${outside}.hour` });
        }
        if ((ev.measurement ?? APP_MEASUREMENT_DEFAULT) === "off") return;
        await addStatCounts(
          tx,
          { orgId: auth.orgId, eventId: auth.eventId, surface: "app" },
          statsBodyHours(body),
        );
      });
    },
  };
}
