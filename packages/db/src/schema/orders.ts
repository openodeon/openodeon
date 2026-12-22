/** Ticket sales: orders, tickets, payments, the ledger and what app installs claimed. */
import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  smallint,
  text,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { tz, uuidArray } from "./columns.ts";

// Ticket sales: orders, their lines, tickets and the money, an edition's signing keys, receipt
// numbers and the ledger. Private tables: no feed columns.

/** The public half of an edition's signing key, by `kid`. */
export const editionSigningKeys = pgTable(
  "edition_signing_keys",
  {
    orgId: text("org_id").notNull(),
    eventId: uuid("event_id").notNull(),
    editionId: uuid("edition_id").notNull(),
    kid: smallint().notNull(),
    publicKey: text("public_key").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.editionId, t.kid] })],
);

/** An edition's active private signing key, sealed. Not exported. */
export const editionSigningPrivateKeys = pgTable(
  "edition_signing_private_keys",
  {
    orgId: text("org_id").notNull(),
    editionId: uuid("edition_id").notNull(),
    kid: smallint().notNull(),
    sealed: text().notNull(),
    keyId: text("key_id").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.editionId] })],
);

/** Gapless numbers per payment account: receipts. */
export const orgCounters = pgTable(
  "org_counters",
  {
    orgId: text("org_id").notNull(),
    paymentAccountId: uuid("payment_account_id").notNull(),
    kind: text().$type<"receipt">().notNull(),
    value: bigint({ mode: "number" }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.paymentAccountId, t.kind] })],
);

export const orders = pgTable("orders", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  code: text().notNull(),
  basketId: text("basket_id"),
  state: text().$type<"held" | "pending" | "paid" | "expired" | "cancelled">().notNull(),
  source: text().$type<"web" | "app" | "go" | "staff">().notNull(),
  test: boolean().notNull().default(false),
  email: text(),
  name: text(),
  locale: text(),
  answers: jsonb().$type<Record<string, unknown>>().notNull().default({}),
  consent: boolean(),
  termsAcceptedAt: tz("terms_accepted_at"),
  currency: text().notNull(),
  total: integer().notNull(),
  heldUntil: tz("held_until"),
  sweptAt: tz("swept_at"),
  paymentAccountId: uuid("payment_account_id"),
  paymentStarts: smallint("payment_starts").notNull().default(0),
  senderPrefix: text("sender_prefix"),
  replacedBy: uuid("replaced_by"),
  receiptNumber: bigint("receipt_number", { mode: "number" }),
  needsReview: boolean("needs_review").notNull().default(false),
  accessSecret: text("access_secret").notNull(),
  tokenVersion: integer("token_version").notNull().default(1),
  claimHash: text("claim_hash"),
  claimedByDevice: uuid("claimed_by_device"),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
  paidAt: tz("paid_at"),
  endedAt: tz("ended_at"),
  anonymizedAt: tz("anonymized_at"),
  /** `email` in lowercase, computed by Postgres: what orders are found by. */
  emailKey: text("email_key").generatedAlwaysAs(sql`lower(email)`),
});

export const orderLines = pgTable("order_lines", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  orderId: uuid("order_id").notNull(),
  position: smallint().notNull(),
  ticketTypeId: uuid("ticket_type_id").notNull(),
  sessionId: uuid("session_id"),
  quantity: integer().notNull(),
  listPrice: integer("list_price").notNull(),
  discount: integer().notNull().default(0),
  price: integer().notNull(),
  tax: integer().notNull(),
  taxRate: doublePrecision("tax_rate").notNull().default(0),
  codeId: uuid("code_id"),
  allocationIds: uuidArray("allocation_ids"),
  holders: jsonb().$type<(string | null)[]>().notNull().default([]),
});

export const tickets = pgTable("tickets", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  orderId: uuid("order_id").notNull(),
  lineId: uuid("line_id"),
  position: smallint().notNull(),
  ticketTypeId: uuid("ticket_type_id").notNull(),
  sessionId: uuid("session_id"),
  listPrice: integer("list_price").notNull(),
  discount: integer().notNull().default(0),
  price: integer().notNull(),
  tax: integer().notNull(),
  taxRate: doublePrecision("tax_rate").notNull().default(0),
  codeId: uuid("code_id"),
  bookedWith: uuid("booked_with"),
  uses: integer().notNull().default(0),
  holderName: text("holder_name"),
  holderEmail: text("holder_email"),
  state: text().$type<"valid" | "cancelled" | "blocked">().notNull(),
  stockReleased: boolean("stock_released").notNull().default(false),
  allocationIds: uuidArray("allocation_ids"),
  test: boolean().notNull().default(false),
  kid: smallint().notNull(),
  seed: text().notNull(),
  secret: text().notNull(),
  accessSecret: text("access_secret").notNull(),
  tokenVersion: integer("token_version").notNull().default(1),
  refundId: uuid("refund_id"),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
  cancelledAt: tz("cancelled_at"),
});

export const ticketRevocations = pgTable("ticket_revocations", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  ticketId: uuid("ticket_id").notNull(),
  seed: text().notNull(),
  reason: text().$type<"cancelled" | "blocked">().notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
  liftedAt: tz("lifted_at"),
});

export const paymentAttempts = pgTable(
  "payment_attempts",
  {
    id: uuid().primaryKey().defaultRandom(),
    orgId: text("org_id").notNull(),
    orderId: uuid("order_id").notNull(),
    number: smallint().notNull(),
    state: text()
      .$type<"creating" | "open" | "superseding" | "completed" | "expired" | "failed">()
      .notNull(),
    checkoutSessionId: text("checkout_session_id"),
    failureCode: text("failure_code"),
    failureMessage: text("failure_message"),
    createdAt: tz("created_at").notNull().defaultNow(),
    updatedAt: tz("updated_at").notNull().defaultNow(),
  },
  (t) => [unique().on(t.orderId, t.number)],
);

export const orderPayments = pgTable("order_payments", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  orderId: uuid("order_id").notNull(),
  attemptId: uuid("attempt_id"),
  provider: text().$type<"stripe" | "manual">().notNull(),
  amount: integer().notNull(),
  currency: text().notNull(),
  state: text().$type<"pending" | "confirmed" | "failed">().notNull(),
  checkoutSessionId: text("checkout_session_id"),
  paymentIntentId: text("payment_intent_id"),
  chargeId: text("charge_id"),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
  confirmedAt: tz("confirmed_at"),
});

export const orderRefunds = pgTable("order_refunds", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  orderId: uuid("order_id").notNull(),
  paymentId: uuid("payment_id"),
  amount: integer().notNull(),
  currency: text().notNull(),
  state: text().$type<"pending" | "succeeded" | "failed" | "canceled">().notNull(),
  source: text().$type<"provider" | "automatic" | "staff">().notNull(),
  reason: text(),
  providerRefundId: text("provider_refund_id"),
  receiptNumber: bigint("receipt_number", { mode: "number" }),
  ticketIds: uuidArray("ticket_ids"),
  manual: boolean().notNull().default(false),
  requestKey: text("request_key"),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
});

export const orderDisputes = pgTable("order_disputes", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  orderId: uuid("order_id").notNull(),
  disputeId: text("dispute_id").notNull().unique(),
  chargeId: text("charge_id"),
  amount: integer().notNull(),
  currency: text().notNull(),
  status: text().notNull(),
  reason: text(),
  createdAt: tz("created_at").notNull().defaultNow(),
  updatedAt: tz("updated_at").notNull().defaultNow(),
  closedAt: tz("closed_at"),
});

export const paymentEvents = pgTable(
  "payment_events",
  {
    orgId: text("org_id").notNull(),
    paymentAccountId: uuid("payment_account_id").notNull(),
    eventId: text("event_id").notNull(),
    type: text().notNull(),
    receivedAt: tz("received_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.paymentAccountId, t.eventId] })],
);

/**
 * Append-only: one row per ticket sold, per ticket cancelled, and per refund of a ticket's money
 * (or of money a part refund the provider reported names no ticket for).
 */
export const ticketLedger = pgTable("ticket_ledger", {
  id: uuid().primaryKey().defaultRandom(),
  orgId: text("org_id").notNull(),
  eventId: uuid("event_id").notNull(),
  editionId: uuid("edition_id").notNull(),
  orderId: uuid("order_id").notNull(),
  ticketId: uuid("ticket_id"),
  kind: text().$type<"sold" | "cancelled" | "refunded">().notNull(),
  ticketTypeId: uuid("ticket_type_id"),
  sessionId: uuid("session_id"),
  amount: integer().notNull(),
  tax: integer().notNull(),
  taxRate: doublePrecision("tax_rate"),
  codeId: uuid("code_id"),
  discount: integer().notNull().default(0),
  currency: text().notNull(),
  test: boolean().notNull(),
  refundId: uuid("refund_id"),
  createdAt: tz("created_at").notNull().defaultNow(),
});

/** An order an app install claimed with its order link (G3), checked against its token version. */
export const deviceOrders = pgTable(
  "device_orders",
  {
    orgId: text("org_id").notNull(),
    deviceId: uuid("device_id").notNull(),
    orderId: uuid("order_id").notNull(),
    claimedTokenVersion: integer("claimed_token_version").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.deviceId, t.orderId] })],
);

/** A ticket an app install claimed with a view or manage link (G3). */
export const deviceTickets = pgTable(
  "device_tickets",
  {
    orgId: text("org_id").notNull(),
    deviceId: uuid("device_id").notNull(),
    ticketId: uuid("ticket_id").notNull(),
    orderId: uuid("order_id").notNull(),
    claimedTokenVersion: integer("claimed_token_version").notNull(),
    capability: text().$type<"view" | "manage">().notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.deviceId, t.ticketId] })],
);

/** The address an app install verified with a mailed code: its event's paid orders of that address show on it. */
export const deviceEmails = pgTable("device_emails", {
  orgId: text("org_id").notNull(),
  deviceId: uuid("device_id").primaryKey(),
  email: text().notNull(),
  verifiedAt: tz("verified_at").notNull().defaultNow(),
});

/** The claim code of a checkout an app install opened, as its SHA-256, with that install. */
export const deviceCheckouts = pgTable(
  "device_checkouts",
  {
    orgId: text("org_id").notNull(),
    deviceId: uuid("device_id").notNull(),
    claimHash: text("claim_hash").notNull(),
    createdAt: tz("created_at").notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.claimHash] })],
);

/** The code mailed to an address an install asked to verify, kept as an HMAC. */
export const deviceEmailCodes = pgTable("device_email_codes", {
  orgId: text("org_id").notNull(),
  deviceId: uuid("device_id").primaryKey(),
  email: text().notNull(),
  codeHash: text("code_hash").notNull(),
  attempts: smallint().notNull().default(0),
  expiresAt: tz("expires_at").notNull(),
  createdAt: tz("created_at").notNull().defaultNow(),
});
