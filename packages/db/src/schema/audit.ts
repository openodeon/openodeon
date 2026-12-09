/** The audit log. */
import { sql } from "drizzle-orm";
import { jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";

import { organizations } from "./auth.ts";
import { tz } from "./columns.ts";

// Audit log. Append-only: the server's role may insert and select, not update or delete.

export type AuditSource = "admin" | "api" | "mcp" | "job" | "operator";

export const auditLog = pgTable("audit_log", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id")
    .notNull()
    .references(() => organizations.id),
  /** No foreign key: the entry keeps the id after the user is deleted. Null for the system. */
  actorUserId: text("actor_user_id"),
  source: text().$type<AuditSource>().notNull(),
  clientName: text("client_name"),
  action: text().notNull(),
  entityType: text("entity_type"),
  entityId: text("entity_id"),
  summary: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  requestId: text("request_id"),
  createdAt: tz("created_at")
    .notNull()
    .default(sql`clock_timestamp()`),
});
