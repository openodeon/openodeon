/** Websites and apps of an event: their versions, slugs, domains and retired labels. */
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { tz } from "./columns.ts";

/**
 * Platform labels an event gave up. No event of another organization gets one: a customer's name
 * may still follow it.
 */
export const siteRetiredLabels = pgTable("site_retired_labels", {
  label: text().primaryKey(),
  organizationId: text("organization_id").notNull(),
  retiredAt: tz("retired_at").notNull().defaultNow(),
});

/**
 * The site document of an event: the draft, with translations inline.
 * `liveVersion` names the published version, null when nothing is published.
 */
export const sites = pgTable(
  "sites",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id").notNull(),
    doc: jsonb().$type<Record<string, unknown>>().notNull(),
    schemaVersion: integer("schema_version").notNull(),
    liveVersion: integer("live_version"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [unique().on(t.orgId, t.id), unique().on(t.orgId, t.eventId)],
);

/** A published version of a website. Append-only for the server's role. */
export const siteVersions = pgTable(
  "site_versions",
  {
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id").notNull(),
    version: integer().notNull(),
    body: jsonb().$type<Record<string, unknown>>().notNull(),
    schemaVersion: integer("schema_version").notNull(),
    contentHash: text("content_hash").notNull(),
    diffSummary: jsonb("diff_summary").$type<Record<string, unknown>>().notNull(),
    note: text(),
    /** No foreign key: the row keeps the id after the user is deleted. */
    createdBy: text("created_by"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.eventId, t.version] })],
);

/**
 * The app document of an event: the draft with its screens, translations inline.
 * `liveVersion` names the published version, null while the default app is served. `controls`
 * are applied when written and versioned with nothing.
 */
export const apps = pgTable(
  "apps",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id").notNull(),
    doc: jsonb().$type<Record<string, unknown>>().notNull(),
    schemaVersion: integer("schema_version").notNull(),
    liveVersion: integer("live_version"),
    controls: jsonb().$type<Record<string, unknown>>().notNull(),
    controlsUpdatedAt: tz("controls_updated_at").notNull().defaultNow(),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [unique().on(t.orgId, t.eventId)],
);

/** A published version of an app. Append-only for the server's role. */
export const appVersions = pgTable(
  "app_versions",
  {
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id").notNull(),
    version: integer().notNull(),
    body: jsonb().$type<Record<string, unknown>>().notNull(),
    schemaVersion: integer("schema_version").notNull(),
    contentHash: text("content_hash").notNull(),
    diffSummary: jsonb("diff_summary").$type<Record<string, unknown>>().notNull(),
    note: text(),
    /** No foreign key: the row keeps the id after the user is deleted. */
    createdBy: text("created_by"),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.eventId, t.version] })],
);

/** Block types an app binary announced, by their capability hash. Install-wide. */
export const clientCapabilities = pgTable("client_capabilities", {
  capsHash: text("caps_hash").primaryKey(),
  blockTypes: text("block_types").array().notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
});

/**
 * Live slugs of activities, articles, pages, participants and places, one row per locale, kept by a
 * trigger from their `slug` column. Unique per event, entity type and locale. The lookup for
 * "page by slug in locale L".
 */
export const slugs = pgTable(
  "slugs",
  {
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id").notNull(),
    entityType: text("entity_type")
      .$type<"activity" | "article" | "page" | "participant" | "place">()
      .notNull(),
    entityId: uuid("entity_id").notNull(),
    locale: text().notNull(),
    slug: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.entityId, t.locale] })],
);

export type SiteDomainKind = "platform" | "custom";
export type SiteDomainStatus = "pending" | "verified" | "error";
export type SiteDomainStatusDetail =
  | "dns_missing"
  | "dns_mismatch"
  | "txt_missing"
  | "taken"
  | "dns_timeout";

/**
 * The hostnames an event's site answers at. `hostname` is one label for the
 * platform row and the full name for a custom one. A name routes while `verifiedAt` is set.
 */
export const siteDomains = pgTable("site_domains", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  kind: text().$type<SiteDomainKind>().notNull(),
  hostname: text().notNull(),
  isPrimary: boolean("is_primary").notNull().default(false),
  status: text().$type<SiteDomainStatus>().notNull(),
  statusDetail: text("status_detail").$type<SiteDomainStatusDetail>(),
  verifiedAt: tz("verified_at"),
  checkedAt: tz("checked_at"),
  failures: integer().notNull().default(0),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
});
