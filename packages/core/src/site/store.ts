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
import { ServiceError } from "../errors.ts";
import { isoSql } from "../time.ts";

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

/** The table of each surface's published versions. */
const VERSIONS = { site: sql`site_versions`, app: sql`app_versions` };

/** A published version of the site or the app, as its list shows it. */
interface VersionRow {
  version: number;
  content_hash: string;
  note: string | null;
  created_by: string | null;
  created_at: string;
  diff_summary: Record<string, unknown>;
}

const VERSION_COLUMNS = sql`version, content_hash, note, created_by, diff_summary,
  ${isoSql("created_at")} AS created_at`;

/** A version's summary; `live` when it is the version `live`. */
export const versionSummary = (r: VersionRow, live: number | null) => ({
  version: r.version,
  contentHash: r.content_hash,
  note: r.note,
  createdBy: r.created_by,
  createdAt: r.created_at,
  live: r.version === live,
  diffSummary: r.diff_summary,
});

/** A stored version of the event's `surface`. Null when the event has no such version. */
export async function versionRow(
  tx: Tx,
  surface: "site" | "app",
  eventId: string,
  version: number,
): Promise<VersionRow | null> {
  const [row] = (
    await tx.execute(
      sql`SELECT ${VERSION_COLUMNS} FROM ${VERSIONS[surface]}
        WHERE event_id = ${eventId} AND version = ${version}`,
    )
  ).rows as unknown as VersionRow[];
  return row ?? null;
}

/** The number the next published version of the event's `surface` gets. */
export async function nextVersion(
  tx: Tx,
  surface: "site" | "app",
  eventId: string,
): Promise<number> {
  const [r] = (
    await tx.execute(
      sql`SELECT coalesce(max(version), 0) + 1 AS n FROM ${VERSIONS[surface]} WHERE event_id = ${eventId}`,
    )
  ).rows as { n: number }[];
  return Number(r!.n);
}

/** The version a page of versions starts below, from its cursor; 400 `invalid_cursor`. */
export function versionCursor(cursor: string | undefined): number | null {
  const before = cursor === undefined ? null : Number(cursor);
  if (before !== null && !(Number.isInteger(before) && before > 0)) {
    throw new ServiceError("invalid_cursor", 400);
  }
  return before;
}

/**
 * A page of the versions of the event's `surface`, newest first: `limit` of those below `before`
 * (null: from the newest), and the cursor of the next page. `live` is the live version.
 */
export async function versionPage(
  tx: Tx,
  surface: "site" | "app",
  eventId: string,
  q: { before: number | null; limit: number },
  live: number | null,
): Promise<{ items: ReturnType<typeof versionSummary>[]; nextCursor: string | null }> {
  const { before, limit } = q;
  const rows = (
    await tx.execute(sql`SELECT ${VERSION_COLUMNS} FROM ${VERSIONS[surface]}
      WHERE event_id = ${eventId} ${before === null ? sql`` : sql`AND version < ${before}`}
      ORDER BY version DESC LIMIT ${limit + 1}`)
  ).rows as unknown as VersionRow[];
  const page = rows.slice(0, limit);
  return {
    items: page.map((r) => versionSummary(r, live)),
    nextCursor: rows.length > limit ? String(page.at(-1)!.version) : null,
  };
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
