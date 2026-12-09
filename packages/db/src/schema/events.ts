/** Events, editions and sessions. */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  date,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  text,
  uuid,
} from "drizzle-orm/pg-core";

import { organizations } from "./auth.ts";
import { tagIds, translatableJson, tz, xid8 } from "./columns.ts";
import type { Link, PublicationStatus, Translatable } from "./types.ts";

// Tenant tables. Every one has org_id and the org_isolation RLS policy.

export const events = pgTable("events", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id")
    .notNull()
    .references(() => organizations.id),
  // The event's own name (the brand); an edition's name is the year's.
  name: translatableJson("name"),
  slug: text().notNull(),
  // Whether the event runs a year-round programme (a venue). Set when the event is made.
  perpetual: boolean().notNull(),
  defaultLocale: text("default_locale").notNull(),
  enabledLocales: text("enabled_locales").array().notNull(),
  schemaVersion: integer("schema_version").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
  deletedAt: tz("deleted_at"),
  // The edition the organizer made current; null picks it by dates (odeon_current_edition).
  currentEditionId: uuid("current_edition_id"),
  // What the event calls its activities ("Film", "Films"), both or neither.
  activityName: translatableJson("activity_name"),
  activityNamePlural: translatableJson("activity_name_plural"),
});

export const editions = pgTable("editions", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  name: jsonb().$type<Translatable>().notNull().default({}),
  startsOn: date("starts_on"),
  endsOn: date("ends_on"),
  timeZone: text("time_zone").notNull(),
  schemaVersion: integer("schema_version").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
  deletedAt: tz("deleted_at"),
  // Local HH:MM, null means 00:00.
  dayStartsAt: text("day_starts_at"),
  // The next short id of its ticket types (odeon_assign_short_id).
  nextTicketTypeShortId: integer("next_ticket_type_short_id").notNull().default(1),
});

export const sessions = pgTable("sessions", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  // The edition's event, for the foreign keys (also those of session_participants and
  // session_activities).
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  // A short text of its own ("Doors open"), beside its activities and participants.
  label: translatableJson("label"),
  startsAt: tz("starts_at"),
  endsAt: tz("ends_at"),
  schemaVersion: integer("schema_version").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
  deletedAt: tz("deleted_at"),
  seq: bigint({ mode: "bigint" })
    .notNull()
    .default(sql`nextval('odeon_feed_seq')`),
  // The writing transaction, for feed positions that never skip a late commit.
  xid: xid8()
    .notNull()
    .default(sql`pg_current_xact_id()`),
  // Activities are in sessionActivities, participants in sessionParticipants.
  day: date(),
  placeId: uuid("place_id"),
  categoryId: uuid("category_id"),
  links: translatableJson<Link[]>("links"),
  tagIds: tagIds(),
  position: integer().notNull(),
  status: text().$type<PublicationStatus>().notNull(),
  publishedAt: tz("published_at"),
  // Set on a cancelled session, which stays public, and on a postponed one, which does too.
  cancelledAt: tz("cancelled_at"),
  postponedAt: tz("postponed_at"),
  doorsAt: tz("doors_at"),
  priceMin: doublePrecision("price_min"),
  priceMax: doublePrecision("price_max"),
  currency: text(),
  availability: text(),
  onSaleAt: tz("on_sale_at"),
  minimumAge: integer("minimum_age"),
  // Its number, unique in its edition (odeon_assign_short_id), which a ticket's signed secret
  // names.
  shortId: bigint("short_id", { mode: "number" }).notNull(),
});
