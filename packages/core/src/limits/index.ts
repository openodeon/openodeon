/**
 * Per-organization limits and usage. A limit is the organization's override in
 * `organization_limits`, else the install's default `limits.<key>` in `instance_settings`, else
 * none: what a self-hoster gets. Only the operator changes them (`odeon limits`, `PUT
 * /v1/instance/organizations/{id}/limits`); past one, the call that would add fails with `403
 * limit_reached` and `limit: "<key>"`.
 *
 * What counts:
 *
 * - `custom_domains`: the organization's custom hostnames, an apex and its `www` on one event
 *   counting once (site-domains/hostname.ts).
 * - `storage_bytes`: the bytes the organization keeps with the file driver: its `files` rows
 *   (media originals, uploads to `/v1/files`, import files) and its map tile files, each tile file
 *   once however many maps and builds name it. Media variants (derived, cached, re-made on demand)
 *   and build files, which Postgres holds, do not count.
 * - `events`: events not deleted. Restoring a deleted one counts as adding it.
 * - `members`: members plus open invitations to addresses that are not members yet. The operator's
 *   own owner invitations count but are never refused.
 * - `live_streams`: open `/v1/live` streams of the organization's editions in the server process
 *   that answers: each process holds its own streams and enforces the limit on them alone.
 *
 * Checks that add take an advisory lock per organization and key in the write's transaction, so
 * two writes cannot both pass the last unit of a limit.
 */
import { schema, withOrg, type Db, type Tx } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { ServiceError } from "../errors.ts";
import type { OperatorActor } from "../organizations/service.ts";
import { countedDomains } from "../site-domains/hostname.ts";

export const LIMIT_KEYS = [
  "custom_domains",
  "storage_bytes",
  "events",
  "members",
  "live_streams",
] as const;
export type LimitKey = (typeof LIMIT_KEYS)[number];

const LIMIT_DESCRIPTIONS: Record<LimitKey, string> = {
  custom_domains:
    "Custom hostnames of the organization's websites; an apex and its `www` count once.",
  storage_bytes:
    "Bytes stored with the file driver: media originals, uploaded and imported files, map tile files.",
  events: "Events not deleted.",
  members: "Members plus open invitations.",
  live_streams: "Open live streams (`GET /v1/live`) of its editions, per server process.",
};

const limitValue = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);

/** Every key with its effective limit; null is none. */
export const effectiveLimitsSchema = z
  .object(
    Object.fromEntries(
      LIMIT_KEYS.map((k) => [k, limitValue.nullable().describe(LIMIT_DESCRIPTIONS[k])]),
    ) as Record<LimitKey, z.ZodNullable<typeof limitValue>>,
  )
  .meta({ id: "Limits" });
export type EffectiveLimits = z.infer<typeof effectiveLimitsSchema>;

/** A change of overrides: a key set to null removes the override, an absent key stays. */
export const limitsInputSchema = z
  .object(
    Object.fromEntries(LIMIT_KEYS.map((k) => [k, limitValue.nullable().optional()])) as Record<
      LimitKey,
      z.ZodOptional<z.ZodNullable<typeof limitValue>>
    >,
  )
  .strict()
  .meta({ id: "LimitsInput" });
export type LimitsInput = z.infer<typeof limitsInputSchema>;

export const nextEditionSchema = z.object({
  eventId: z.string(),
  eventSlug: z.string(),
  editionId: z.string(),
  name: z.string().nullable().describe("The edition's name in its event's default language."),
  startsOn: z.string().describe("First day, `YYYY-MM-DD`, in the edition's time zone."),
  endsOn: z.string().describe("Last day, `YYYY-MM-DD`."),
});

export const organizationUsageSchema = z
  .object({
    limits: effectiveLimitsSchema.describe(
      "The organization's override, else the install's default, else null (no limit).",
    ),
    usage: z
      .object(
        Object.fromEntries(LIMIT_KEYS.map((k) => [k, z.number().int().min(0)])) as Record<
          LimitKey,
          z.ZodNumber
        >,
      )
      .describe("What counts against each limit now."),
    nextEditions: z
      .array(nextEditionSchema)
      .describe(
        "Editions that are running or still to come, with both days set, by first day (at most 20). A venue's edition has no days and is never listed.",
      ),
  })
  .meta({ id: "Usage" });
export type OrganizationUsage = z.infer<typeof organizationUsageSchema>;

export function limitReached(key: LimitKey): ServiceError {
  return new ServiceError("limit_reached", 403, { limit: key });
}

/** Every key's effective limit, in `tx` (the organization's withOrg). */
export async function effectiveLimits(tx: Tx): Promise<EffectiveLimits> {
  const rows = (
    await tx.execute(sql`
      SELECT key, value::text AS value, 0 AS rank FROM organization_limits
        WHERE org_id = current_setting('odeon.org_id', true)
      UNION ALL
      SELECT substr(key, 8), CASE WHEN jsonb_typeof(value) = 'number' THEN value #>> '{}' END, 1
        FROM instance_settings WHERE key LIKE 'limits.%'
      ORDER BY rank`)
  ).rows as { key: string; value: string | null; rank: number }[];
  const out = Object.fromEntries(LIMIT_KEYS.map((k) => [k, null])) as EffectiveLimits;
  const seen = new Set<string>();
  for (const r of rows) {
    if (seen.has(r.key) || !(LIMIT_KEYS as readonly string[]).includes(r.key)) continue;
    seen.add(r.key);
    const n = r.value === null ? NaN : Number(r.value);
    out[r.key as LimitKey] = Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  return out;
}

/** One key's effective limit, in `tx` (the organization's withOrg). */
export async function effectiveLimit(tx: Tx, key: LimitKey): Promise<number | null> {
  const [row] = (
    await tx.execute(sql`
      SELECT coalesce(
        (SELECT to_jsonb(l.value) FROM organization_limits l
          WHERE l.org_id = current_setting('odeon.org_id', true) AND l.key = ${key}),
        (SELECT s.value FROM instance_settings s WHERE s.key = ${`limits.${key}`})) AS value`)
  ).rows as { value: unknown }[];
  const v = row?.value;
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 0 ? v : null;
}

/** One writer per organization and key until `tx` ends. */
export async function lockLimit(tx: Tx, orgId: string, key: LimitKey): Promise<void> {
  await tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended(${`limits:${key}:${orgId}`}, 0))`,
  );
}

/**
 * Bytes the organization keeps with the file driver: its file records, and each tile file a map
 * or a build of it names, once. Index-only on `files (org_id) INCLUDE (size)`.
 */
export async function storedBytes(tx: Tx): Promise<number> {
  const [row] = (
    await tx.execute(sql`
      SELECT (SELECT coalesce(sum(size), 0) FROM files
          WHERE org_id = current_setting('odeon.org_id', true))
        + (SELECT coalesce(sum(size), 0) FROM (
            SELECT DISTINCT ON (name) name, size FROM (
              SELECT tiles ->> 'name' AS name, (tiles ->> 'size')::bigint AS size FROM maps
                WHERE org_id = current_setting('odeon.org_id', true) AND deleted_at IS NULL
                  AND tiles ->> 'name' IS NOT NULL AND tiles ->> 'size' IS NOT NULL
              UNION ALL
              SELECT sha256, size FROM build_files
                WHERE org_id = current_setting('odeon.org_id', true) AND storage_key IS NOT NULL
            ) named) tiles) AS bytes`)
  ).rows as { bytes: string }[];
  return Number(row?.bytes ?? 0);
}

/**
 * Refuses `bytes` more when they would take the organization past `storage_bytes`. Locks the key
 * until `tx` ends: call it in the transaction that records the stored file, before storing it.
 */
export async function assertStorageRoom(tx: Tx, orgId: string, bytes: number): Promise<void> {
  const limit = await effectiveLimit(tx, "storage_bytes");
  if (limit === null) return;
  await lockLimit(tx, orgId, "storage_bytes");
  if ((await storedBytes(tx)) + bytes > limit) throw limitReached("storage_bytes");
}

const EVENT_COUNT = sql`SELECT count(*)::int AS n FROM events
  WHERE org_id = current_setting('odeon.org_id', true) AND deleted_at IS NULL`;

/** Refuses one more event past `events`. Locks the key until `tx` ends. */
export async function assertEventRoom(tx: Tx, orgId: string): Promise<void> {
  const limit = await effectiveLimit(tx, "events");
  if (limit === null) return;
  await lockLimit(tx, orgId, "events");
  const [row] = (await tx.execute(EVENT_COUNT)).rows as { n: number }[];
  if ((row?.n ?? 0) + 1 > limit) throw limitReached("events");
}

/** Members plus open invitations to addresses that are not members, each address once. */
async function memberCount(tx: Tx, orgId: string): Promise<number> {
  const [row] = (
    await tx.execute(sql`
      SELECT (SELECT count(*) FROM members WHERE organization_id = ${orgId}
                AND support_expires_at IS NULL)
        + (SELECT count(DISTINCT lower(i.email)) FROM invitations i
            WHERE i.organization_id = ${orgId} AND i.status = 'pending' AND i.expires_at > now()
              AND NOT EXISTS (SELECT 1 FROM members m JOIN users u ON u.id = m.user_id
                WHERE m.organization_id = ${orgId} AND lower(u.email) = lower(i.email)))::int AS n`)
  ).rows as { n: number | string }[];
  return Number(row?.n ?? 0);
}

/**
 * Whether one more member or invitation fits `members`: Better Auth's invitation and membership
 * hooks ask before they write. `email`, when given, is the address joining: one with an open
 * invitation already counts, so it always fits. No lock is taken: Better Auth inserts after the
 * hook returns, outside this transaction, so two invitations made at the same instant can both
 * pass the last unit.
 */
export async function memberRoom(db: Db, orgId: string, email: string | null): Promise<boolean> {
  return withOrg(db, orgId, async (tx) => {
    const limit = await effectiveLimit(tx, "members");
    if (limit === null) return true;
    if (email) {
      const [open] = (
        await tx.execute(sql`SELECT 1 FROM invitations WHERE organization_id = ${orgId}
          AND status = 'pending' AND expires_at > now() AND lower(email) = ${email.toLowerCase()}`)
      ).rows;
      if (open) return true;
    }
    // An organization always has room for its first member (the creator of a new one).
    const n = await memberCount(tx, orgId);
    return n === 0 || n + 1 <= limit;
  });
}

async function customDomainCount(tx: Tx): Promise<number> {
  const rows = (
    await tx.execute(sql`SELECT event_id::text AS "eventId", hostname FROM site_domains
      WHERE org_id = current_setting('odeon.org_id', true) AND kind = 'custom'`)
  ).rows as { eventId: string; hostname: string }[];
  return countedDomains(rows);
}

async function nextEditions(tx: Tx): Promise<OrganizationUsage["nextEditions"]> {
  const rows = (
    await tx.execute(sql`
      SELECT e.id::text AS event_id, e.slug, ed.id::text AS edition_id,
        coalesce(ed.name ->> e.default_locale,
          (SELECT v FROM jsonb_each_text(ed.name) x(k, v) ORDER BY k LIMIT 1)) AS name,
        ed.starts_on::text AS starts_on, ed.ends_on::text AS ends_on
      FROM editions ed JOIN events e ON e.id = ed.event_id
      WHERE ed.org_id = current_setting('odeon.org_id', true)
        AND ed.deleted_at IS NULL AND e.deleted_at IS NULL
        AND ed.starts_on IS NOT NULL AND ed.ends_on IS NOT NULL
        AND odeon_day_start(ed.ends_on + 1, ed.time_zone, ed.day_starts_at) > now()
      ORDER BY ed.starts_on, ed.id
      LIMIT 20`)
  ).rows as {
    event_id: string;
    slug: string;
    edition_id: string;
    name: string | null;
    starts_on: string;
    ends_on: string;
  }[];
  return rows.map((r) => ({
    eventId: r.event_id,
    eventSlug: r.slug,
    editionId: r.edition_id,
    name: r.name || null,
    startsOn: r.starts_on,
    endsOn: r.ends_on,
  }));
}

export interface UsageOptions {
  /** Open live streams of the organization in this process (the live hub); 0 without one. */
  liveStreams?: (orgId: string) => number;
}

/**
 * The organization's limits, usage and next editions, in one transaction: seven indexed reads
 * (limits, files, maps and build files, events, members and invitations, custom domains,
 * editions), each bounded by the organization's own rows.
 */
export async function organizationUsage(
  db: Db,
  orgId: string,
  o: UsageOptions = {},
): Promise<OrganizationUsage> {
  return withOrg(db, orgId, async (tx) => {
    const [found] = (await tx.execute(sql`SELECT 1 FROM organizations WHERE id = ${orgId}`)).rows;
    if (!found) throw new ServiceError("organization_not_found", 404);
    const limits = await effectiveLimits(tx);
    const [events] = (await tx.execute(EVENT_COUNT)).rows as { n: number }[];
    return {
      limits,
      usage: {
        custom_domains: await customDomainCount(tx),
        storage_bytes: await storedBytes(tx),
        events: events?.n ?? 0,
        members: await memberCount(tx, orgId),
        live_streams: o.liveStreams?.(orgId) ?? 0,
      },
      nextEditions: await nextEditions(tx),
    };
  });
}

/**
 * The operator's change of an organization's overrides (`PUT .../limits`): each key given is set,
 * or removed when null, with one `operator.limits_set` entry in the organization's log. Keys not
 * given stay. An organization past a lowered limit keeps what it has and can add nothing more.
 */
export async function setOrganizationLimits(
  db: Db,
  actor: OperatorActor,
  orgId: string,
  input: unknown,
): Promise<void> {
  const parsed = limitsInputSchema.safeParse(input ?? {});
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.map(String).join(".");
    throw new ServiceError("invalid_body", 400, field ? { field } : {});
  }
  await withOrg(db, orgId, (tx) => writeLimits(tx, actor, orgId, parsed.data));
}

/** Writes overrides in `tx`, the organization's withOrg, with their entry. */
export async function writeLimits(
  tx: Tx,
  actor: OperatorActor,
  orgId: string,
  input: LimitsInput,
): Promise<void> {
  const [found] = (await tx.execute(sql`SELECT 1 FROM organizations WHERE id = ${orgId}`)).rows;
  if (!found) throw new ServiceError("organization_not_found", 404);
  const changes: Record<string, number | null> = {};
  for (const key of LIMIT_KEYS) {
    const value = input[key];
    if (value === undefined) continue;
    changes[key] = value;
    await tx.execute(
      value === null
        ? sql`DELETE FROM organization_limits WHERE org_id = ${orgId} AND key = ${key}`
        : sql`INSERT INTO organization_limits (org_id, key, value) VALUES (${orgId}, ${key}, ${value})
            ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
    );
  }
  if (Object.keys(changes).length === 0) return;
  await tx.insert(schema.auditLog).values({
    orgId,
    actorUserId: actor.userId,
    source: "operator",
    clientName: actor.clientName,
    action: "operator.limits_set",
    entityType: "organization",
    entityId: orgId,
    summary: { limits: changes, ...actor.summary },
    requestId: actor.requestId ?? null,
  });
}
