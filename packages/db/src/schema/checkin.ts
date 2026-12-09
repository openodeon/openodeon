/** Check-in lists, scanners and scans. */
import { boolean, date, integer, pgTable, text, uuid } from "drizzle-orm/pg-core";

import { privateColumns, tz, uuidArray } from "./columns.ts";

// Check-in: lists, paired scanners and their scans. Private tables: no feed columns.

/** What a scanner admits: the edition, a day or a session (H1). */
export const checkinLists = pgTable("checkin_lists", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  name: text(),
  admits: text().$type<"edition" | "day" | "session">().notNull(),
  day: date(),
  sessionId: uuid("session_id"),
  automatic: boolean(),
  ticketTypeIds: uuidArray("ticket_type_ids"),
  validFrom: tz("valid_from"),
  validUntil: tz("valid_until"),
  fastMode: boolean("fast_mode"),
  ...privateColumns(),
});

/** A paired openodeon Scan install of one edition (H5). */
export const checkinDevices = pgTable("checkin_devices", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  name: text().notNull(),
  gate: text(),
  profile: text().$type<"gate" | "names">().notNull(),
  listIds: uuidArray("list_ids"),
  tokenHash: text("token_hash").notNull().unique(),
  platform: text(),
  appVersion: text("app_version"),
  queued: integer(),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
  lastSeenAt: tz("last_seen_at"),
  lastSyncAt: tz("last_sync_at"),
  revokedAt: tz("revoked_at"),
});

/** A single-use pairing code, by the hash of its token. */
export const checkinPairings = pgTable("checkin_pairings", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  codeHash: text("code_hash").notNull().unique(),
  name: text().notNull(),
  gate: text(),
  profile: text().$type<"gate" | "names">().notNull(),
  listIds: uuidArray("list_ids"),
  invite: boolean().notNull().default(false),
  expiresAt: tz("expires_at").notNull(),
  usedAt: tz("used_at"),
  deviceId: uuid("device_id"),
  createdAt: tz("created_at").notNull().defaultNow(),
});

/** One admission of a ticket on a check-in list. */
export const checkinScans = pgTable("checkin_scans", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  listId: uuid("list_id").notNull(),
  ticketId: uuid("ticket_id").notNull(),
  seed: text().notNull(),
  deviceId: uuid("device_id"),
  nonce: text().notNull(),
  scannedAt: tz("scanned_at").notNull(),
  receivedAt: tz("received_at").notNull(),
  offline: boolean().notNull().default(false),
  undoneAt: tz("undone_at"),
  undoneBy: uuid("undone_by"),
  updatedAt: tz("updated_at").notNull(),
});
