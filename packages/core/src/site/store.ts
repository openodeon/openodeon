/**
 * Stored snapshots and version bodies: what the pointer and a publish share. The pointer
 * looks its build inputs up in `layout_snapshot_index`; a miss, and a publish, compile the
 * snapshot and store it with its index row.
 */
import type { Tx } from "@openodeon/db";
import {
  capsHash,
  contentName,
  type AppVersionBody,
  type LayoutSnapshot,
  type OverridesByLocale,
  type Proto,
  type SiteVersionBody,
  type SnapshotEvent,
  type Surface,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { parseAppVersionBody } from "@openodeon/document";
import { parseVersionBody } from "@openodeon/document";

export interface SnapshotKeyInput {
  surface: Surface;
  locale: string;
  caps: readonly string[];
  proto: Proto;
  /** `content_hash` of the live version, null when nothing is published. */
  versionHash: string | null;
  event: SnapshotEvent;
  /** The event's name and the edition's name and links a snapshot flattens into its `event`. */
  texts?: unknown;
  /** An app snapshot's kill switches and maintenance mode. */
  controls?: unknown;
  /** An app snapshot's website: the site's base address and its live version's `content_hash`. */
  site?: unknown;
  /** An app snapshot's forms: where the pages of the event's forms are (`formPagesAddress`). */
  forms?: unknown;
  /** An app snapshot's checkout while the event sells tickets (`ticketPagesAddress`). */
  tickets?: unknown;
  minSupportedBuild: number;
  recommendedBuild: number;
  /** The server release: an upgrade can change what compile produces. */
  release: string;
  /** The install's logo.dev publishable key, which a snapshot carries. */
  logoDevToken?: string;
}

/** The sha256 of the build inputs of a snapshot: `layout_snapshot_index.key`. */
export function snapshotKey(k: SnapshotKeyInput): string {
  return contentName([
    k.surface,
    k.locale,
    capsHash([...k.caps]),
    k.proto,
    k.versionHash,
    k.event,
    k.minSupportedBuild,
    k.recommendedBuild,
    k.release,
    ...(k.texts === undefined ? [] : [k.texts]),
    ...(k.controls === undefined ? [] : [{ controls: k.controls }]),
    ...(k.site === undefined ? [] : [{ site: k.site }]),
    ...(k.forms === undefined ? [] : [{ forms: k.forms }]),
    ...(k.tickets === undefined ? [] : [{ tickets: k.tickets }]),
    ...(k.logoDevToken ? [{ logoDevToken: k.logoDevToken }] : []),
  ]);
}

/** The name the index holds for a key, if any. */
export async function indexedSnapshot(
  tx: Tx,
  eventId: string,
  key: string,
): Promise<string | null> {
  const [row] = (
    await tx.execute(
      sql`SELECT name FROM layout_snapshot_index WHERE event_id = ${eventId} AND key = ${key}`,
    )
  ).rows as { name: string }[];
  return row?.name ?? null;
}

/**
 * Stores a snapshot under its name, and under `key` in the index when one is given. Two first
 * callers may both insert; the conflict clauses keep one.
 */
export async function storeSnapshot(
  tx: Tx,
  at: { orgId: string; eventId: string; key?: string; dark?: boolean },
  name: string,
  snapshot: LayoutSnapshot,
): Promise<void> {
  await tx.execute(sql`INSERT INTO layout_snapshots
      (org_id, name, event_id, proto, schema_version, locale, caps_hash, body, dark)
    VALUES (${at.orgId}, ${name}, ${at.eventId}, ${snapshot.proto}, ${snapshot.schemaVersion},
      ${snapshot.locale}, ${snapshot.capsHash}, ${JSON.stringify(snapshot)}::jsonb,
      ${at.dark ?? false})
    ON CONFLICT (org_id, name) DO UPDATE SET dark = layout_snapshots.dark OR EXCLUDED.dark`);
  if (at.key === undefined) return;
  await tx.execute(sql`INSERT INTO layout_snapshot_index (org_id, event_id, key, name)
    VALUES (${at.orgId}, ${at.eventId}, ${at.key}, ${name})
    ON CONFLICT (org_id, event_id, key) DO NOTHING`);
}

/** The event's string overrides of one catalog, per locale: what a publish freezes. */
export async function catalogOverrides(
  tx: Tx,
  eventId: string,
  catalog: "site" | "app",
): Promise<OverridesByLocale> {
  const rows = (
    await tx.execute(
      sql`SELECT locale, message_id, value FROM string_overrides
        WHERE event_id = ${eventId} AND catalog = ${catalog} ORDER BY locale, message_id`,
    )
  ).rows as { locale: string; message_id: string; value: string }[];
  const out: OverridesByLocale = {};
  for (const r of rows) (out[r.locale] ??= {})[r.message_id] = r.value;
  return out;
}

/** A stored version's body, checked. Null when the event has no such version. */
export async function loadVersionBody(
  tx: Tx,
  eventId: string,
  version: number,
): Promise<SiteVersionBody | null> {
  const [row] = (
    await tx.execute(
      sql`SELECT body FROM site_versions WHERE event_id = ${eventId} AND version = ${version}`,
    )
  ).rows as { body: unknown }[];
  return row ? parseVersionBody(row.body) : null;
}

/** A stored app version's body, checked. Null when the event has no such version. */
export async function loadAppVersionBody(
  tx: Tx,
  eventId: string,
  version: number,
): Promise<AppVersionBody | null> {
  const [row] = (
    await tx.execute(
      sql`SELECT body FROM app_versions WHERE event_id = ${eventId} AND version = ${version}`,
    )
  ).rows as { body: unknown }[];
  return row ? parseAppVersionBody(row.body) : null;
}
