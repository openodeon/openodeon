/** Ticketing setup: payment accounts, ticket types, stock, price lists and codes. */
import { sql } from "drizzle-orm";
import {
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uuid,
} from "drizzle-orm/pg-core";

import { users } from "./auth.ts";
import { feedColumns, privateColumns, publication, translatableJson, tz } from "./columns.ts";

// Ticketing: an organization's payment accounts and their sealed credentials, and an edition's
// ticket types (a feed table), pools of stock, price lists, sessions' sales and settings.

/** A Stripe account of the organization, with the legal details its receipts carry. */
export const paymentAccounts = pgTable("payment_accounts", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  name: text().notNull(),
  mode: text().$type<"live" | "test">().notNull(),
  provider: text().$type<"stripe">().notNull(),
  legalName: text("legal_name").notNull(),
  streetAddress: text("street_address").notNull(),
  taxId: text("tax_id"),
  ...privateColumns(),
});

/**
 * How a payment account reaches Stripe, sealed. `connection` `key`: its restricted key and its
 * webhook's signing secret; `public` identifies them, and `webhook` is how the endpoint was made,
 * null while there is no signing secret. `app`: the tokens of the install's Stripe App for the
 * Stripe account `stripeAccountId`, the access token lapsing at `tokenExpiresAt`.
 */
export const paymentAccountCredentials = pgTable(
  "payment_account_credentials",
  {
    orgId: text("org_id").notNull(),
    paymentAccountId: uuid("payment_account_id").notNull(),
    sealed: text().notNull(),
    keyId: text("key_id").notNull(),
    public: jsonb().$type<Record<string, string>>().notNull().default({}),
    webhook: text().$type<"automatic" | "manual">(),
    webhookEndpointId: text("webhook_endpoint_id"),
    connection: text().$type<"key" | "app">().notNull().default("key"),
    stripeAccountId: text("stripe_account_id"),
    tokenExpiresAt: tz("token_expires_at"),
    checkedAt: tz("checked_at"),
    checkOk: boolean("check_ok"),
    updatedBy: text("updated_by").references(() => users.id, { onDelete: "set null" }),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.paymentAccountId] })],
);

export const ticketTypes = pgTable("ticket_types", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  // Its number in its edition (odeon_assign_short_id).
  shortId: integer("short_id").notNull(),
  name: translatableJson("name"),
  description: translatableJson("description"),
  kind: text().$type<"admission" | "addon">().notNull(),
  scope: text().$type<"edition" | "days" | "session">().notNull(),
  days: text()
    .array()
    .notNull()
    .default(sql`'{}'`),
  price: integer().notNull(),
  taxRate: doublePrecision("tax_rate"),
  saleFrom: tz("sale_from"),
  saleUntil: tz("sale_until"),
  minPerOrder: integer("min_per_order"),
  maxPerOrder: integer("max_per_order"),
  personalized: boolean(),
  hidden: boolean(),
  requiresCode: boolean("requires_code"),
  checkInText: translatableJson("check_in_text"),
  booking: jsonb().$type<Record<string, unknown>>(),
  position: integer().notNull(),
  ...publication(),
  ...feedColumns(),
});

/** A pool of stock; `taken` is the server's alone. */
export const allocations = pgTable("allocations", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  sessionId: uuid("session_id"),
  name: text(),
  size: integer(),
  allTypes: boolean("all_types"),
  ticketTypeIds: uuid("ticket_type_ids")
    .array()
    .notNull()
    .default(sql`'{}'`),
  taken: integer().notNull().default(0),
  ...privateColumns(),
});

export const priceLists = pgTable("price_lists", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  name: text().notNull(),
  prices: jsonb().$type<{ ticketTypeId: string; price: number }[]>().notNull().default([]),
  ...privateColumns(),
});

/** A session's sales, and what it shows while it sells natively (`derived_*`). */
export const sessionTickets = pgTable("session_tickets", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  sessionId: uuid("session_id").notNull(),
  priceListId: uuid("price_list_id"),
  roomAllocationId: uuid("room_allocation_id"),
  overrides: jsonb().$type<Record<string, unknown>[]>(),
  derivedPriceMin: doublePrecision("derived_price_min"),
  derivedPriceMax: doublePrecision("derived_price_max"),
  derivedCurrency: text("derived_currency"),
  derivedOnSaleAt: tz("derived_on_sale_at"),
  derivedSaleUntil: tz("derived_sale_until"),
  derivedAvailability: text("derived_availability"),
  ...privateColumns(),
});

export const ticketSettings = pgTable("ticket_settings", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  currency: text().notNull(),
  terms: translatableJson("terms"),
  orderButtonLabel: translatableJson("order_button_label"),
  liveAccountId: uuid("live_account_id"),
  testAccountId: uuid("test_account_id"),
  salesOpen: boolean("sales_open"),
  questions: jsonb().$type<Record<string, unknown>[]>(),
  testKeyVersion: integer("test_key_version").notNull().default(1),
  ...privateColumns(),
});

/** A discount and unlock code of an edition; `used` is the server's alone. */
export const codes = pgTable("codes", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  code: text().notNull(),
  effect: text().notNull(),
  value: doublePrecision(),
  appliesTo: text("applies_to").notNull(),
  ticketTypeIds: uuid("ticket_type_ids")
    .array()
    .notNull()
    .default(sql`'{}'`),
  allocationId: uuid("allocation_id"),
  sessionId: uuid("session_id"),
  maxUses: integer("max_uses"),
  maxPerOrder: integer("max_per_order"),
  validFrom: tz("valid_from"),
  validUntil: tz("valid_until"),
  tag: text(),
  used: integer().notNull().default(0),
  ...privateColumns(),
});
