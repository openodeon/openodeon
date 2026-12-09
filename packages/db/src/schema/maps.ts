/** Maps, their features and their styles. */
import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uuid,
} from "drizzle-orm/pg-core";

import { feedColumns, publication, translatableJson, tz } from "./columns.ts";

/**
 * MapLibre styles of maps, by content name, as the `maps` feed names them. Public reads
 * find the organization with odeon_public_map_style(name), then read here through withOrg.
 */
export const mapStyles = pgTable(
  "map_styles",
  {
    orgId: text("org_id").notNull(),
    name: text().notNull(),
    body: jsonb().$type<Record<string, unknown>>().notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.name] })],
);

// The map

/** A map of an edition. `tiles` is set by the server only (the `map.tiles` job). */
export const maps = pgTable("maps", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  // The edition's event, for the foreign keys: a map's venue is a place of that event.
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  name: translatableJson("name"),
  placeId: uuid("place_id"),
  bounds: jsonb().$type<Record<string, number>>(),
  center: jsonb().$type<Record<string, number>>(),
  zoom: doublePrecision(),
  bearing: doublePrecision(),
  pitch: doublePrecision(),
  view: jsonb().$type<Record<string, number>>(),
  basemap: text().$type<"streets" | "none">().notNull(),
  overlays: jsonb().$type<Record<string, unknown>[]>(),
  tiles: jsonb().$type<Record<string, unknown>>(),
  position: integer().notNull(),
  ...publication(),
  ...feedColumns(),
});

/**
 * A feature of a map: a GeoJSON geometry, and what it stands for (`target_entity`, `place` or
 * `collection:<key>`, and `target_id`), or a name of its own.
 */
export const mapFeatures = pgTable("map_features", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  mapId: uuid("map_id").notNull(),
  geometry: jsonb().$type<Record<string, unknown>>().notNull(),
  targetEntity: text("target_entity"),
  targetId: uuid("target_id"),
  name: translatableJson("name"),
  icon: text(),
  iconId: uuid("icon_id"),
  color: text(),
  opacity: doublePrecision(),
  height: doublePrecision(),
  base: doublePrecision(),
  size: text().$type<"s" | "m" | "l">(),
  showLabel: boolean("show_label"),
  minZoom: doublePrecision("min_zoom"),
  position: integer().notNull(),
  ...publication(),
  ...feedColumns(),
});
