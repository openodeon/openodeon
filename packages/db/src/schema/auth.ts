/** Better Auth's tables: users, sessions, accounts, organizations and their members. */
import { bigint, boolean, pgTable, text, unique } from "drizzle-orm/pg-core";

import { tz } from "./columns.ts";

// Better Auth. Better Auth writes these; the server mostly reads them.

export const users = pgTable("users", {
  id: text().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  emailVerified: boolean("email_verified").notNull(),
  image: text(),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
  // The admin language the user chose: a BCP 47 tag, separate from content locales.
  adminLocale: text("admin_locale"),
});

export const authSessions = pgTable("auth_sessions", {
  id: text().primaryKey(),
  expiresAt: tz("expires_at").notNull(),
  token: text().notNull().unique(),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  activeOrganizationId: text("active_organization_id"),
});

export const accounts = pgTable("accounts", {
  id: text().primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: tz("access_token_expires_at"),
  refreshTokenExpiresAt: tz("refresh_token_expires_at"),
  scope: text(),
  password: text(),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull(),
});

export const verifications = pgTable("verifications", {
  id: text().primaryKey(),
  identifier: text().notNull(),
  value: text().notNull(),
  expiresAt: tz("expires_at").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
});

export const organizations = pgTable("organizations", {
  id: text().primaryKey(),
  name: text().notNull(),
  slug: text().notNull().unique(),
  logo: text(),
  createdAt: tz("created_at").notNull(),
  metadata: text(),
  // Ours, not Better Auth's.
  suspendedAt: tz("suspended_at"),
  suspendedReason: text("suspended_reason"),
  // Ours: set while the organization is being deleted, and its feed epoch floor.
  deletingAt: tz("deleting_at"),
  feedEpoch: bigint("feed_epoch", { mode: "number" }).notNull().default(0),
  // Ours: the operator's MCP switch and scopes for this organization.
  mcpEnabled: boolean("mcp_enabled"),
  mcpScopes: text("mcp_scopes").array(),
  // Ours: the operator's switch that takes the openodeon attribution off, under a license.
  whiteLabel: boolean("white_label").notNull().default(false),
});

export const members = pgTable(
  "members",
  {
    id: text().primaryKey(),
    organizationId: text("organization_id")
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    role: text().notNull(),
    createdAt: tz("created_at").notNull(),
    // Ours: when a support access membership ends; null for any other.
    supportExpiresAt: tz("support_expires_at"),
  },
  (t) => [unique().on(t.organizationId, t.userId)],
);

export const invitations = pgTable("invitations", {
  id: text().primaryKey(),
  organizationId: text("organization_id")
    .notNull()
    .references(() => organizations.id, { onDelete: "cascade" }),
  email: text().notNull(),
  role: text(),
  status: text().notNull(),
  expiresAt: tz("expires_at").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
  // Null for an invitation the operator made.
  inviterId: text("inviter_id").references(() => users.id, { onDelete: "cascade" }),
});
