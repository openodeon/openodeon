/** The program of an event: tags, participants, activities, places, categories, seasons, partners and promos. */
import {
  date,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uuid,
} from "drizzle-orm/pg-core";

import { feedColumns, publication, tagIds, translatableJson, tz } from "./columns.ts";
import type { Detail, Link, Translatable } from "./types.ts";

// Festival pack. Every stored document table carries the feed columns; see
// feedColumns. Rows are soft-deleted (deleted_at) and served as tombstones.

export const tags = pgTable("tags", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  kind: text().notNull(),
  name: translatableJson("name"),
  iconId: uuid("icon_id"),
  position: integer().notNull(),
  ...feedColumns(),
});

export type ParticipantKind = "person" | "group";

export const participants = pgTable("participants", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  kind: text().$type<ParticipantKind>().notNull(),
  name: translatableJson("name"),
  // The detail page's slug.
  slug: translatableJson("slug"),
  bio: translatableJson("bio"),
  sortName: text("sort_name"),
  memberOfId: uuid("member_of_id"),
  imageId: uuid("image_id"),
  links: translatableJson<Link[]>("links"),
  details: translatableJson<Detail[]>("details"),
  tagIds: tagIds(),
  ...feedColumns(),
});

/** A participant on an edition's lineup. event_id is the edition's event, for the foreign keys. */
export const lineupEntries = pgTable("lineup_entries", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  participantId: uuid("participant_id").notNull(),
  position: integer().notNull(),
  rank: integer(),
  tagIds: tagIds(),
  ...publication(),
  ...feedColumns(),
});

/** A session's ordered participants, each with its billing. */
export const sessionParticipants = pgTable(
  "session_participants",
  {
    orgId: text("org_id").notNull(),
    // The session's event: a session lists participants of its own event only.
    eventId: uuid("event_id").notNull(),
    sessionId: uuid("session_id").notNull(),
    participantId: uuid("participant_id").notNull(),
    billing: text().$type<"headliner" | "support">().notNull(),
    position: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.participantId] })],
);

/** A session's ordered activities (activityIds). */
export const sessionActivities = pgTable(
  "session_activities",
  {
    orgId: text("org_id").notNull(),
    // The session's event: a session lists activities of its own event only.
    eventId: uuid("event_id").notNull(),
    sessionId: uuid("session_id").notNull(),
    activityId: uuid("activity_id").notNull(),
    position: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.sessionId, t.activityId] })],
);

/** A kind of activity of an event, with its fields and the roles of its participants. */
export const activityTypes = pgTable("activity_types", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  name: translatableJson("name"),
  namePlural: translatableJson("name_plural"),
  sessionsName: translatableJson("sessions_name"),
  jsonSchema: jsonb("json_schema").$type<Record<string, unknown>>(),
  roles: jsonb().$type<{ key: string; label: Translatable }[]>(),
  position: integer().notNull(),
  ...feedColumns(),
});

/** What is on: a film, a show, a talk. An activity entry puts it in an edition. */
export const activities = pgTable("activities", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  activityTypeId: uuid("activity_type_id"),
  title: translatableJson("title"),
  // The detail page's slug.
  slug: translatableJson("slug"),
  description: translatableJson("description"),
  imageId: uuid("image_id"),
  // Its type's field values.
  data: jsonb().$type<Record<string, unknown>>(),
  durationMinutes: integer("duration_minutes"),
  minimumAge: integer("minimum_age"),
  links: translatableJson<Link[]>("links"),
  tagIds: tagIds(),
  ...feedColumns(),
});

/** An activity's ordered participants, each with an optional role of its type. */
export const activityParticipants = pgTable(
  "activity_participants",
  {
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id").notNull(),
    activityId: uuid("activity_id").notNull(),
    participantId: uuid("participant_id").notNull(),
    role: text(),
    position: integer().notNull(),
  },
  (t) => [primaryKey({ columns: [t.activityId, t.position] })],
);

/** An activity in an edition. event_id is the edition's event, for the foreign keys. */
export const activityEntries = pgTable("activity_entries", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  activityId: uuid("activity_id").notNull(),
  position: integer().notNull(),
  tagIds: tagIds(),
  ...publication(),
  ...feedColumns(),
});

export type PlaceKind = "venue" | "stage" | "room" | "pitch" | "poi";

/** A place of an event. A place entry puts it in an edition. */
export const places = pgTable("places", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  kind: text().$type<PlaceKind>().notNull(),
  parentId: uuid("parent_id"),
  name: translatableJson("name"),
  // The detail page's slug.
  slug: translatableJson("slug"),
  description: translatableJson("description"),
  imageId: uuid("image_id"),
  latitude: doublePrecision(),
  longitude: doublePrecision(),
  floorPlanId: uuid("floor_plan_id"),
  links: translatableJson<Link[]>("links"),
  tagIds: tagIds(),
  // How many people it holds: what a session there sells by default.
  capacity: integer(),
  ...feedColumns(),
});

/** A place in an edition. event_id is the edition's event, for the foreign keys. */
export const placeEntries = pgTable("place_entries", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  placeId: uuid("place_id").notNull(),
  position: integer().notNull(),
  ...publication(),
  ...feedColumns(),
});

export const categories = pgTable("categories", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  name: translatableJson("name"),
  color: text(),
  position: integer().notNull(),
  ...feedColumns(),
});

/** A season of a venue: a named run of days. */
export const seasons = pgTable("seasons", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  name: translatableJson("name"),
  startsOn: date("starts_on").notNull(),
  endsOn: date("ends_on").notNull(),
  ...feedColumns(),
});

/** A partner of an event. A partner entry puts it in an edition. */
export const partners = pgTable("partners", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  name: translatableJson("name"),
  logoId: uuid("logo_id"),
  links: translatableJson<Link[]>("links"),
  tagIds: tagIds(),
  ...feedColumns(),
});

/** A partner in an edition. event_id is the edition's event, for the foreign keys. */
export const partnerEntries = pgTable("partner_entries", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  partnerId: uuid("partner_id").notNull(),
  position: integer().notNull(),
  tagIds: tagIds(),
  ...publication(),
  ...feedColumns(),
});

/** A promo of an event: its image and link per locale. A promo entry puts it in an edition. */
export const promos = pgTable("promos", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  name: text().notNull(),
  partnerId: uuid("partner_id"),
  imageId: translatableJson("image_id"),
  link: translatableJson<Record<string, unknown>>("link"),
  ...feedColumns(),
});

/** A promo in an edition. event_id is the edition's event, for the foreign keys. */
export const promoEntries = pgTable("promo_entries", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  promoId: uuid("promo_id").notNull(),
  placements: jsonb().$type<Record<string, unknown>[]>().notNull().default([]),
  startsAt: tz("starts_at"),
  endsAt: tz("ends_at"),
  ...publication(),
  ...feedColumns(),
});
