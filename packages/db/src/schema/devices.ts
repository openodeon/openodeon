/** App installs, their favorites and push notifications. */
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

import { users } from "./auth.ts";
import { privateColumns, translatableJson, tz } from "./columns.ts";

// Devices, favorites and push. Tenant tables; none is a feed table.

/** An app install of an event. `secretHash` is the sha256 of the secret it authenticates with. */
export const devices = pgTable("devices", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  secretHash: text("secret_hash").notNull(),
  platform: text().$type<"ios" | "android">().notNull(),
  appVersion: text("app_version").notNull(),
  build: integer(),
  locale: text().notNull(),
  timeZone: text("time_zone"),
  pushToken: text("push_token"),
  apnsEnvironment: text("apns_environment").$type<"production" | "sandbox">(),
  notificationsEnabled: boolean("notifications_enabled").notNull().default(false),
  topics: text()
    .array()
    .notNull()
    .default(sql`'{}'`),
  tokenInvalidAt: tz("token_invalid_at"),
  lastSeenAt: tz("last_seen_at").notNull().defaultNow(),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
});

/** An install's favorite of one item, as openodeon-sync merges it. */
export const deviceFavorites = pgTable(
  "device_favorites",
  {
    orgId: text("org_id").notNull(),
    deviceId: uuid("device_id").notNull(),
    eventId: uuid("event_id").notNull(),
    itemId: text("item_id").notNull(),
    kind: text().notNull(),
    refId: text("ref_id").notNull(),
    favorite: boolean().notNull(),
    updatedAtMs: bigint("updated_at_ms", { mode: "number" }).notNull(),
    writer: text().notNull(),
  },
  (t) => [primaryKey({ columns: [t.deviceId, t.itemId] })],
);

/** An event's APNs or FCM credential: the secret part sealed, the rest shown back. */
export const pushCredentials = pgTable(
  "push_credentials",
  {
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id").notNull(),
    platform: text().$type<"ios" | "android">().notNull(),
    sealed: text().notNull(),
    keyId: text("key_id").notNull(),
    public: jsonb().$type<Record<string, string>>().notNull().default({}),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.eventId, t.platform] })],
);

/** A push notification of an event, from draft to sent. */
export const pushNotifications = pgTable("push_notifications", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  title: translatableJson("title"),
  body: translatableJson("body"),
  link: jsonb().$type<Record<string, unknown>>(),
  audience: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  sendAt: tz("send_at"),
  state: text().notNull().default("draft"),
  targeted: integer(),
  sent: integer().notNull().default(0),
  failed: integer().notNull().default(0),
  invalid: integer().notNull().default(0),
  startedAt: tz("started_at"),
  finishedAt: tz("finished_at"),
  error: text(),
  ...privateColumns(),
});

/** What happened to one notification on one install. */
export const pushDeliveries = pgTable(
  "push_deliveries",
  {
    orgId: text("org_id").notNull(),
    notificationId: uuid("notification_id").notNull(),
    deviceId: uuid("device_id").notNull(),
    platform: text().$type<"ios" | "android">().notNull(),
    locale: text(),
    status: text().notNull().default("pending"),
    error: text(),
    attempts: integer().notNull().default(0),
    nextAttemptAt: tz("next_attempt_at").notNull().defaultNow(),
    sentAt: tz("sent_at"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.notificationId, t.deviceId] })],
);
