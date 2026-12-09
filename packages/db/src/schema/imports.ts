/** CSV and ICS imports and what they created. */
import { integer, jsonb, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";

import { organizations, users } from "./auth.ts";
import { tz } from "./columns.ts";

// Imports

export const importRefs = pgTable(
  "import_refs",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id),
    source: text().notNull(),
    entityType: text("entity_type").notNull(),
    externalId: text("external_id").notNull(),
    entityId: uuid("entity_id").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.source, t.entityType, t.externalId] })],
);

export type ImportKind = "csv" | "ics";
export type ImportStatus = "uploaded" | "previewed" | "applying" | "applied" | "failed";

export const imports = pgTable("imports", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id"),
  kind: text().$type<ImportKind>().notNull(),
  fileId: uuid("file_id").notNull(),
  mapping: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  status: text().$type<ImportStatus>().notNull().default("uploaded"),
  preview: jsonb().$type<Record<string, unknown>>(),
  counts: jsonb().$type<Record<string, number>>().notNull().default({}),
  jobRunId: uuid("job_run_id"),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
  finishedAt: tz("finished_at"),
});

export type ImportItemKind = "row" | "related";
export type ImportItemOutcome = "created" | "updated" | "unchanged" | "failed";

/** What each row of an applied import did, and the related items it created. */
export const importItems = pgTable(
  "import_items",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id),
    importId: uuid("import_id").notNull(),
    rowNumber: integer("row_number").notNull(),
    seq: integer().notNull(),
    kind: text().$type<ImportItemKind>().notNull(),
    outcome: text().$type<ImportItemOutcome>().notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id"),
    ref: text(),
    /** `{ version: 1, items: [{ code, field?, column? }] }`, for failed rows. */
    errors: jsonb().$type<{
      version: 1;
      items: { code: string; field?: string; column?: string }[];
    }>(),
  },
  (t) => [primaryKey({ columns: [t.importId, t.rowNumber, t.seq] })],
);
