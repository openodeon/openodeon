/** Column builders the table files share. */
import { sql } from "drizzle-orm";
import { bigint, customType, integer, jsonb, text, timestamp, uuid } from "drizzle-orm/pg-core";

import type { PublicationStatus } from "./types.ts";

export const tz = (name: string) => timestamp(name, { withTimezone: true });

/** A translatable jsonb column, `{}` when unset. */
export const translatableJson = <T = string>(name: string) =>
  jsonb(name).$type<Record<string, T>>().notNull().default({});

/** Tag references: an ordered uuid[] (the schema explains why not a join table). */
export const tagIds = () =>
  uuid("tag_ids")
    .array()
    .notNull()
    .default(sql`'{}'`);

/** 64-bit transaction id (`pg_current_xact_id()`), read as a decimal string. */
export const xid8 = customType<{ data: string; driverData: string }>({ dataType: () => "xid8" });

/**
 * What every feed table carries: timestamps, the tombstone and the feed position (seq, xid), all
 * maintained by the odeon_touch_feed_row trigger.
 */
export const feedColumns = () => ({
  schemaVersion: integer("schema_version").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
  deletedAt: tz("deleted_at"),
  seq: bigint({ mode: "bigint" })
    .notNull()
    .default(sql`nextval('odeon_feed_seq')`),
  xid: xid8()
    .notNull()
    .default(sql`pg_current_xact_id()`),
});

/** `status` and `publishedAt` (may be in the future: a scheduled item). */
export const publication = () => ({
  status: text().$type<PublicationStatus>().notNull(),
  publishedAt: tz("published_at"),
});

// Private tables have no feed columns (seq, xid), so no feed, snapshot or live
// notification can serve them.

/** Columns every private stored document has: its version and its timestamps. */
export const privateColumns = () => ({
  schemaVersion: integer("schema_version").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
  deletedAt: tz("deleted_at"),
});

export const uuidArray = (name: string) =>
  uuid(name)
    .array()
    .notNull()
    .default(sql`'{}'`);
