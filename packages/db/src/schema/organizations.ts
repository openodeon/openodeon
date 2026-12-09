/** What the instance keeps per organization: exports, deletions, limits, products and mail. */
import { sql } from "drizzle-orm";
import { bigint, boolean, integer, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";

import { organizations } from "./auth.ts";
import { tz } from "./columns.ts";

// Exports and deletions of organizations. Instance-level: they outlive the organization.

export const organizationExports = pgTable("organization_exports", {
  id: uuid().primaryKey().defaultRandom(),
  organizationId: text("organization_id").notNull(),
  status: text()
    .$type<"queued" | "running" | "done" | "failed" | "expired">()
    .notNull()
    .default("queued"),
  done: integer().notNull().default(0),
  total: integer(),
  bytes: bigint({ mode: "number" }),
  sha256: text(),
  storageKey: text("storage_key"),
  error: text(),
  requestedBy: text("requested_by").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
  startedAt: tz("started_at"),
  finishedAt: tz("finished_at"),
  expiresAt: tz("expires_at").notNull(),
});

export const organizationDeletions = pgTable("organization_deletions", {
  organizationId: text("organization_id").primaryKey(),
  slug: text().notNull(),
  name: text().notNull(),
  exportId: uuid("export_id")
    .notNull()
    .references(() => organizationExports.id),
  requestedBy: text("requested_by").notNull(),
  requestedAt: tz("requested_at").notNull().defaultNow(),
  memberUserIds: text("member_user_ids")
    .array()
    .notNull()
    .default(sql`'{}'`),
  status: text().$type<"running" | "done">().notNull().default("running"),
  step: text().$type<"rows" | "files" | "identity" | "done">().notNull().default("rows"),
  rowsDeleted: bigint("rows_deleted", { mode: "number" }).notNull().default(0),
  filesDeleted: integer("files_deleted").notNull().default(0),
  usersDeleted: integer("users_deleted").notNull().default(0),
  finishedAt: tz("finished_at"),
  movedTo: text("moved_to"),
  movedUntil: tz("moved_until")
    .notNull()
    .default(sql`now() + interval '24 months'`),
});

/** The events of deleted organizations, whose apps go to the deletion's `moved_to`. */
export const movedEvents = pgTable("moved_events", {
  eventId: uuid("event_id").primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organizationDeletions.organizationId),
  editionIds: uuid("edition_ids")
    .array()
    .notNull()
    .default(sql`'{}'`),
});

/** Overrides of the install's limits for one organization, written by the operator only. */
export const organizationLimits = pgTable(
  "organization_limits",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    key: text()
      .$type<"custom_domains" | "storage_bytes" | "events" | "members" | "live_streams">()
      .notNull(),
    value: bigint({ mode: "number" }).notNull(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.key] })],
);

/** Whether an event has its website and its app, set by the operator only. */
export const eventProducts = pgTable(
  "event_products",
  {
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id").notNull(),
    product: text().$type<"site" | "app" | "tickets">().notNull(),
    enabled: boolean().notNull(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.eventId, t.product] })],
);

/** The name and reply address of mail sent on an organization's behalf. */
export const organizationMail = pgTable("organization_mail", {
  orgId: text("org_id")
    .primaryKey()
    .references(() => organizations.id, { onDelete: "cascade" }),
  fromName: text("from_name"),
  replyTo: text("reply_to"),
  updatedAt: tz("updated_at").notNull().defaultNow(),
});
