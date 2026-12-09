/** Custom collections and their items. */
import { integer, jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";

import { feedColumns, publication, translatableJson } from "./columns.ts";

/** A custom collection. `key` is unique per event, deleted collections included. */
export const collections = pgTable("collections", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  key: text().notNull(),
  name: translatableJson("name"),
  jsonSchema: jsonb("json_schema").$type<Record<string, unknown>>().notNull(),
  ...feedColumns(),
});

/** An item of a custom collection. event_id is the collection's event, for the foreign keys. */
export const collectionItems = pgTable("collection_items", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  collectionId: uuid("collection_id").notNull(),
  editionId: uuid("edition_id"),
  data: jsonb().$type<Record<string, unknown>>().notNull(),
  position: integer().notNull(),
  ...publication(),
  ...feedColumns(),
});
