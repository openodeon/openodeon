/** Instance-level tables: the migration ledger, settings, admins, operator tokens and rate limits. */
import { integer, jsonb, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";

import { users } from "./auth.ts";
import { tz } from "./columns.ts";

export const odeonMigrations = pgTable("odeon_migrations", {
  version: integer().primaryKey(),
  name: text().notNull(),
  sha256: text().notNull(),
  appliedAt: tz("applied_at").notNull().defaultNow(),
  release: text(),
});

// Instance

export const instanceSettings = pgTable("instance_settings", {
  key: text().primaryKey(),
  value: jsonb().notNull(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
});

// Instance admins. The server only reads this table.

export const instanceAdmins = pgTable("instance_admins", {
  userId: text("user_id")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  createdAt: tz("created_at").notNull().defaultNow(),
});

// Operator tokens. The server reads them and sets last_used_at, nothing more.

export const operatorTokens = pgTable("operator_tokens", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  tokenHash: text("token_hash").notNull().unique(),
  createdAt: tz("created_at").notNull().defaultNow(),
  lastUsedAt: tz("last_used_at"),
  revokedAt: tz("revoked_at"),
});

// Idempotency keys of the operator API.

export const operatorRequests = pgTable(
  "operator_requests",
  {
    actor: text().notNull(),
    key: text().notNull(),
    method: text().notNull(),
    path: text().notNull(),
    status: integer(),
    body: jsonb(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.actor, t.key] })],
);

// Rate limits of sign-in and of /api/auth, shared by every server process. `key` is an
// HMAC of what is counted, never the value itself.

export const rateLimits = pgTable("rate_limits", {
  key: text().primaryKey(),
  windowStart: tz("window_start").notNull(),
  count: integer().notNull(),
  expiresAt: tz("expires_at").notNull(),
});
