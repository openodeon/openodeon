/** Stored files and the media library. */
import { bigint, integer, pgTable, text, uuid } from "drizzle-orm/pg-core";

import { organizations, users } from "./auth.ts";
import { feedColumns, translatableJson, tz } from "./columns.ts";

export const files = pgTable("files", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id")
    .notNull()
    .references(() => organizations.id),
  key: text().notNull().unique(),
  contentType: text("content_type").notNull(),
  size: bigint({ mode: "number" }).notNull(),
  sha256: text().notNull(),
  /** An image's size in pixels, read from the bytes; null for any other file. */
  width: integer(),
  height: integer(),
  /** An image's ThumbHash in base64, made from the bytes; null for any other file. */
  thumbhash: text(),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: tz("created_at").notNull().defaultNow(),
});

/** Organization-owned media library item. */
export const media = pgTable("media", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id")
    .notNull()
    .references(() => organizations.id),
  fileId: uuid("file_id").notNull(),
  contentType: text("content_type").notNull(),
  size: bigint({ mode: "number" }).notNull(),
  width: integer(),
  height: integer(),
  thumbhash: text(),
  alt: translatableJson("alt"),
  credit: translatableJson("credit"),
  ...feedColumns(),
});
