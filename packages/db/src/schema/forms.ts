/** Forms, their settings, submissions and challenges. */
import { sql } from "drizzle-orm";
import { boolean, integer, jsonb, pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";

import { organizations } from "./auth.ts";
import { feedColumns, privateColumns, publication, translatableJson, tz } from "./columns.ts";

// Forms. `forms` is content with a feed; the other three are
// private tables like the operations ones: no feed columns.

/** A form of an event. `fields` holds the field definitions, their labels translatable inline. */
export const forms = pgTable("forms", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  key: text().notNull(),
  name: text().notNull(),
  title: translatableJson("title"),
  intro: translatableJson("intro"),
  fields: jsonb().$type<Record<string, unknown>[]>().notNull().default([]),
  submitLabel: translatableJson("submit_label"),
  successMessage: translatableJson("success_message"),
  successButtonLabel: translatableJson("success_button_label"),
  successButtonUrl: text("success_button_url"),
  redirectUrl: text("redirect_url"),
  closesAt: tz("closes_at"),
  maxSubmissions: integer("max_submissions"),
  onePerEmail: boolean("one_per_email"),
  closedMessage: translatableJson("closed_message"),
  consentText: translatableJson("consent_text"),
  ...publication(),
  ...feedColumns(),
});

/** A form's private settings: one row per form, with the form's id. */
export const formSettings = pgTable("form_settings", {
  id: uuid().primaryKey(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  formId: uuid("form_id").notNull(),
  notifyEmails: text("notify_emails")
    .array()
    .notNull()
    .default(sql`'{}'`),
  mailLocale: text("mail_locale").notNull(),
  ...privateColumns(),
});

/** What a visitor sent through a form. */
export const formSubmissions = pgTable("form_submissions", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  formId: uuid("form_id").notNull(),
  data: jsonb().$type<Record<string, string | boolean | string[]>>().notNull(),
  emails: text()
    .array()
    .notNull()
    .default(sql`'{}'`),
  consent: boolean(),
  consentText: text("consent_text"),
  locale: text().notNull(),
  source: text().notNull(),
  ipPrefix: text("ip_prefix"),
  userAgent: text("user_agent"),
  handledAt: tz("handled_at"),
  // Not of whitespace alone, at most 2,000 characters (a CHECK of the migration).
  note: text(),
  // At most 10, none twice, each 1 to 40 characters (`odeon_form_tags_ok` in the migration).
  tags: text()
    .array()
    .notNull()
    .default(sql`'{}'`),
  ...privateColumns(),
});

/** Proof-of-work nonces already spent: one row per accepted challenge, until it expires. */
export const formChallenges = pgTable(
  "form_challenges",
  {
    orgId: text("org_id")
      .notNull()
      .references(() => organizations.id),
    nonce: text().notNull(),
    expiresAt: tz("expires_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.nonce] })],
);
