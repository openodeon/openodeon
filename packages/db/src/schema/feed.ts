/** Layout snapshots and the tombstones of the feeds. */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uuid,
} from "drizzle-orm/pg-core";

import { tz, xid8 } from "./columns.ts";

// Layout snapshots, by content name. Public reads find the organization with
// odeon_public_snapshot(name), then read here through withOrg.
export const layoutSnapshots = pgTable(
  "layout_snapshots",
  {
    orgId: text("org_id").notNull(),
    name: text().notNull(),
    eventId: uuid("event_id").notNull(),
    proto: integer().notNull(),
    schemaVersion: integer("schema_version").notNull(),
    locale: text().notNull(),
    capsHash: text("caps_hash").notNull(),
    body: jsonb().$type<Record<string, unknown>>().notNull(),
    dark: boolean().notNull().default(false),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.name] })],
);

/**
 * Which stored snapshot answers a pointer request: `key` is the sha256 of the build inputs,
 * `name` the snapshot in `layout_snapshots`.
 */
export const layoutSnapshotIndex = pgTable(
  "layout_snapshot_index",
  {
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id").notNull(),
    key: text().notNull(),
    name: text().notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.eventId, t.key] })],
);

/**
 * The tombstone of a row removed for good, at the position the row had in its feed (see the
 * baseline migration). Written by a purge and read by the feeds; no trigger maintains it.
 */
export const feedTombstones = pgTable(
  "feed_tombstones",
  {
    orgId: text("org_id").notNull(),
    feed: text().notNull(),
    scope: text().notNull(),
    id: uuid().notNull(),
    deletedAt: tz("deleted_at").notNull(),
    seq: bigint({ mode: "bigint" })
      .notNull()
      .default(sql`nextval('odeon_feed_seq')`),
    xid: xid8()
      .notNull()
      .default(sql`pg_current_xact_id()`),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.feed, t.scope, t.id] })],
);
