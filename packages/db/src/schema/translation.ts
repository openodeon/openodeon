/** Translation state, glossary, string overrides and translation imports. */
import { sql } from "drizzle-orm";
import { integer, jsonb, pgTable, primaryKey, text, unique, uuid } from "drizzle-orm/pg-core";

import { organizations, users } from "./auth.ts";
import { tz } from "./columns.ts";
import type { Translatable } from "./types.ts";

// Translation

/** Where a tracked write came from. */
export type TranslationOrigin = "admin" | "api" | "mcp" | "import";

/** Metadata about one translatable value (entity, field, locale), never the value. */
export const translationState = pgTable(
  "translation_state",
  {
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id"),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),
    field: text().notNull(),
    locale: text().notNull(),
    valueHash: text("value_hash").notNull(),
    sourceLocale: text("source_locale"),
    sourceHash: text("source_hash"),
    origin: text().$type<TranslationOrigin>().notNull(),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.entityType, t.entityId, t.field, t.locale] })],
);

export const glossaryTerms = pgTable(
  "glossary_terms",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id),
    term: text().notNull(),
    /** Locales that keep the term as it is. */
    keepLocales: text("keep_locales")
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** Fixed translation per locale. */
    translations: jsonb().$type<Translatable>().notNull().default({}),
    note: text(),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [unique().on(t.orgId, t.term)],
);

export type StringCatalog = "site" | "app";

export const stringOverrides = pgTable(
  "string_overrides",
  {
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id").notNull(),
    catalog: text().$type<StringCatalog>().notNull(),
    locale: text().notNull(),
    messageId: text("message_id").notNull(),
    value: text().notNull(),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.eventId, t.catalog, t.locale, t.messageId] })],
);

// Translation imports

export type TranslationImportFormat = "xliff" | "csv";

/** An XLIFF or CSV import applied by the `translations.import` job: its units and its report. */
export const translationImports = pgTable("translation_imports", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id")
    .notNull()
    .references(() => organizations.id),
  eventId: uuid("event_id").notNull(),
  locale: text().notNull(),
  format: text().$type<TranslationImportFormat>().notNull(),
  units: jsonb().$type<unknown[]>().notNull(),
  unitCount: integer("unit_count").notNull(),
  report: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  jobRunId: uuid("job_run_id"),
  createdBy: text("created_by").references(() => users.id, { onDelete: "set null" }),
  source: text().$type<"admin" | "api" | "mcp">().notNull(),
  scopes: text().array(),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
  finishedAt: tz("finished_at"),
});
