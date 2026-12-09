/**
 * Native ticket sales: the catalog and the availability of what is on sale.
 *
 * - `TicketType`: what is sold and at what price. It belongs to an edition. Its `scope` says what
 *   it admits to: the whole edition (a pass), festival days (`days`), or one session (`session`, a
 *   generic type such as "Adult", sold for every session whose price list holds it, the ticket
 *   naming its session).
 * - `Allocation`: how many. A pool of stock of the edition or of one session, linked to the types
 *   that draw from it. A type sells only while every pool it draws from has room. A session that
 *   sells has one pool of its own that every type sold for it draws from (`allTypes`, made with its
 *   `SessionTickets`); other pools of the session (sub-pools) and pools of the edition list their
 *   types. `size` absent is unlimited. How much is taken is the server's and never served.
 * - `PriceList`: the prices of session-scope types for the sessions that name it.
 * - `SessionTickets`: one session's sales: its price list, its capacity (the size of its own pool)
 *   and per-type overrides of price, sale window, or the type not sold there.
 * - `TicketSettings`: an edition's: its currency, its terms, the label of the order button, the
 *   payment accounts its orders use, and whether sales are open.
 * - `PaymentAccount`: a Stripe account of the organization, reused across events, with the legal
 *   details receipts carry. Its credentials are written apart and never read back.
 *
 * Prices are integers in the currency's minor unit (cents), tax included. `currencyExponent` says
 * how many decimals a currency has.
 *
 * Availability (`SESSION_AVAILABILITIES`: `onSale`, `comingSoon` before the sale starts,
 * `fewLeft`, `inCheckout` when buyers who have not paid yet hold what is left, `soldOut` and
 * `ended`) is a state, never a count. `stockState` gives a pool's state from its size, what is
 * taken and what live holds keep of it; `sessionSales` derives what a session that sells natively
 * shows (its prices, when it goes on sale and off, and its stock state); `availabilityAt` adds the
 * time. A session or type in `fewLeft`, `inCheckout` or
 * `soldOut` goes back to `onSale` only once its stock is a margin above the `fewLeft` threshold, so
 * holds that lapse and come back do not flip it back and forth. The rules are pinned by
 * `vectors/ticket-availability.json`.
 */
import { z } from "zod";
import {
  descriptionField,
  isoDate,
  positionField,
  publication,
  text,
  utcInstant,
  uuid,
} from "./common.ts";
import { dayStart, nextDate } from "./days.ts";
import { DAY_STARTS_AT_DEFAULT, type SessionAvailability } from "./entities.ts";
import { defineEntity } from "./entity.ts";
import { PLACE_CAPACITY_MAX } from "./festival.ts";
import { field, named } from "./fields.ts";
import { formFieldsSchema } from "./forms.ts";
import { msg } from "./i18n.ts";
import { translatable, type Flattened } from "./locale.ts";

// ---------------------------------------------------------------------------------------------
// Vocabulary

export const TICKET_KINDS = ["admission", "addon"] as const;
export type TicketKind = (typeof TICKET_KINDS)[number];

/**
 * The currencies an edition sells its tickets in (ISO 4217), in the order the admin lists them.
 * Stripe charges each of them from an account of any country.
 */
export const TICKET_CURRENCIES = [
  "EUR",
  "USD",
  "GBP",
  "CHF",
  "CAD",
  "AUD",
  "NZD",
  "SEK",
  "NOK",
  "DKK",
  "PLN",
  "CZK",
  "JPY",
] as const;
export type TicketCurrency = (typeof TICKET_CURRENCIES)[number];

export const TICKET_SCOPES = ["edition", "days", "session"] as const;
export type TicketScope = (typeof TICKET_SCOPES)[number];

export const PAYMENT_ACCOUNT_MODES = ["live", "test"] as const;
export type PaymentAccountMode = (typeof PAYMENT_ACCOUNT_MODES)[number];

export const PAYMENT_PROVIDERS = ["stripe"] as const;
export type PaymentProvider = (typeof PAYMENT_PROVIDERS)[number];

/**
 * What a payment account's Stripe restricted key must be allowed, in Stripe's names
 * (`{resource}_{read|write}`), whichever way its webhook is set up: the connection check probes
 * each, and the admin lists them for whoever makes the key.
 */
export const KEY_PERMISSIONS = [
  "checkout_sessions_read",
  "checkout_sessions_write",
  "payment_intents_read",
  "charges_read",
  "refunds_read",
  "refunds_write",
  "disputes_read",
  "webhook_endpoints_read",
] as const;

/** The permission that lets the server create the account's webhook endpoint itself. */
export const KEY_PERMISSION_WEBHOOK_WRITE = "webhook_endpoints_write";

/**
 * How a payment account's webhook endpoint is made: `automatic`, by the server with the key
 * (which then holds `Webhook Endpoints: Write`), or `manual`, by the organizer in Stripe's
 * dashboard, who pastes its signing secret (and the key needs no write on webhook endpoints).
 */
export const WEBHOOK_SETUPS = ["automatic", "manual"] as const;
export type WebhookSetup = (typeof WEBHOOK_SETUPS)[number];

/** What the key must be allowed for each way of making the webhook. */
export const KEY_PERMISSIONS_FOR: Readonly<Record<WebhookSetup, readonly string[]>> = {
  automatic: [...KEY_PERMISSIONS, KEY_PERMISSION_WEBHOOK_WRITE],
  manual: KEY_PERMISSIONS,
};

/**
 * Why Stripe cannot send a payment account's webhook to `url`, or null when it can: `local` for a
 * host on this machine or a private network (`localhost`, `*.localhost`, `*.local`, a loopback,
 * private or link-local address), `http_live` for plain `http` on a live account, which Stripe
 * refuses. Such an install tests with the Stripe CLI forwarding to it (`stripe listen
 * --forward-to {url}`) and the signing secret the CLI prints, a manual webhook.
 */
export function webhookAddressProblem(
  url: string,
  mode: "live" | "test",
): "local" | "http_live" | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "local";
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    (!host.includes(".") && !host.includes(":"))
  ) {
    return "local";
  }
  const v4 = /^(\d{1,3})\.(\d{1,3})\.\d{1,3}\.\d{1,3}$/.exec(host);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return "local";
    }
  } else if (host.includes(":")) {
    if (host === "::1" || host === "::" || /^f[cd]/.test(host) || /^fe[89ab]/.test(host)) {
      return "local";
    }
  }
  if (mode === "live" && parsed.protocol === "http:") return "http_live";
  return null;
}

/** What stock alone says, without the time: `availabilityAt` adds `comingSoon` and `ended`. */
export type StockState = "onSale" | "fewLeft" | "inCheckout" | "soldOut";

/** A ticket type's number in its edition, which a ticket's signed secret names: two bytes. */
export const TICKET_TYPE_SHORT_ID_MAX = 65_535;
/** The highest price of a ticket, in minor units. */
export const TICKET_PRICE_MAX = 100_000_000;
/** The most tickets of one type in one order. */
export const TICKETS_PER_ORDER_MAX = 100;
/** The most festival days a `days` type lists, within a span of as many days. */
export const TICKET_DAYS_MAX = 32;
/** The most rows of a price list, of a session's overrides, and types of an allocation. */
export const TICKET_LIST_MAX = 200;
/** The most bookings a pack holds (`booking.maxUses`). */
export const PASS_USES_MAX = 1_000;
/** The longest booking closes before its session starts, in minutes: a week. */
export const BOOKING_CLOSES_MAX = 10_080;

// ---------------------------------------------------------------------------------------------
// Entities

const ticketPrice = z.int().min(0).max(TICKET_PRICE_MAX);
const staffName = z.string().trim().min(1).max(120);

const priceField = (help?: ReturnType<typeof msg>) =>
  field(ticketPrice, {
    kind: "number",
    label: msg("field.ticket.price.label", "Price"),
    ...(help ? { help } : {}),
    min: 0,
    max: TICKET_PRICE_MAX,
  });

const ticketTypeIdField = () =>
  field(uuid, {
    kind: "relation",
    ref: "ticketType",
    label: msg("field.ticket.ticketTypeId.label", "Ticket type"),
  });

const saleFromField = () =>
  field(utcInstant.optional(), {
    kind: "datetime",
    label: msg("field.ticket.saleFrom.label", "On sale from"),
  });

const saleUntilField = () =>
  field(utcInstant.optional(), {
    kind: "datetime",
    label: msg("field.ticket.saleUntil.label", "On sale until"),
  });

const unique = (ids: readonly string[] | undefined) =>
  new Set(ids ?? []).size === (ids?.length ?? 0);

const windowOk = (from: string | undefined, until: string | undefined) =>
  from === undefined || until === undefined || Date.parse(until) > Date.parse(from);

/** The span of a list of days, in days, the first and the last both counted. */
function daySpan(days: readonly string[]): number {
  const t = days.map((d) => Date.parse(`${d}T00:00:00Z`));
  return Math.round((Math.max(...t) - Math.min(...t)) / 86_400_000) + 1;
}

/**
 * What a pass or a pack books (A9): sessions sold with one of `ticketTypeIds` (session-scope types
 * of the edition, the first of them the session sells with stock left), free; at most `maxUses`
 * bookings at once (absent: as many as the holder likes); one per session; never two whose
 * sessions overlap unless `allowOverlap`; until `closesBefore` minutes before the session starts.
 */
export const bookingRulesSchema = named(
  "BookingRules",
  z.object({
    ticketTypeIds: field(z.array(uuid).min(1).max(TICKET_LIST_MAX), {
      kind: "relation",
      ref: "ticketType",
      label: msg("field.bookingRules.ticketTypeIds.label", "Books sessions sold as"),
      help: msg(
        "field.bookingRules.ticketTypeIds.help",
        "Session ticket types. A booking takes the first one the session sells that has seats left, free.",
      ),
    }),
    maxUses: field(z.int().min(1).max(PASS_USES_MAX).optional(), {
      kind: "number",
      label: msg("field.bookingRules.maxUses.label", "Bookings"),
      help: msg(
        "field.bookingRules.maxUses.help",
        "How many sessions it books, 5 for a five-film pack. Leave empty for a pass that books any number.",
      ),
      min: 1,
      max: PASS_USES_MAX,
    }),
    allowOverlap: field(z.boolean().optional(), {
      kind: "boolean",
      label: msg("field.bookingRules.allowOverlap.label", "Books sessions that overlap"),
    }),
    closesBefore: field(z.int().min(0).max(BOOKING_CLOSES_MAX).optional(), {
      kind: "number",
      label: msg("field.bookingRules.closesBefore.label", "Booking closes (minutes before)"),
      help: msg(
        "field.bookingRules.closesBefore.help",
        "Booking and cancelling a booking close this many minutes before the session starts. Leave empty for its start.",
      ),
      min: 0,
      max: BOOKING_CLOSES_MAX,
    }),
  }),
);
export type BookingRules = z.infer<typeof bookingRulesSchema>;

/**
 * What is sold and at what price. `price` is in minor units, tax included, at `taxRate` percent.
 * The sale window is `saleFrom` to `saleUntil`; a session-scope type sells for a session until the
 * session ends, a day ticket until its last day ends and a pass until the edition ends, unless an
 * earlier `saleUntil` says otherwise (`passSaleUntil`). A `hidden` type is never served and sells only to
 * a buyer with a code that unlocks it; a `requiresCode` type shows, and sells only with a code.
 * `personalized` asks a name per ticket. `checkInText` is what a scanner shows staff for it
 * ("check the student card"). `shortId` is the server's: the type's number in its edition.
 * `booking` makes an `edition` type a pass or a pack that books sessions (`bookingRules`).
 */
export const TicketType = defineEntity({
  name: "TicketType",
  schemaVersion: 1,
  shape: {
    id: uuid,
    name: field(translatable(text), {
      kind: "text",
      label: msg("field.common.name.label", "Name"),
      searchable: true,
    }),
    description: descriptionField(),
    kind: field(named("TicketKind", z.enum(TICKET_KINDS)), {
      kind: "enum",
      label: msg("field.ticketType.kind.label", "Kind"),
      options: [
        { value: "admission", label: msg("enum.TicketKind.admission", "Admission") },
        { value: "addon", label: msg("enum.TicketKind.addon", "Add-on") },
      ],
    }),
    scope: field(named("TicketScope", z.enum(TICKET_SCOPES)), {
      kind: "enum",
      label: msg("field.ticketType.scope.label", "Valid for"),
      options: [
        { value: "edition", label: msg("enum.TicketScope.edition", "The whole edition") },
        { value: "days", label: msg("enum.TicketScope.days", "Some days") },
        { value: "session", label: msg("enum.TicketScope.session", "One session") },
      ],
    }),
    days: field(z.array(isoDate).min(1).max(TICKET_DAYS_MAX).optional(), {
      kind: "list",
      itemKind: "date",
      label: msg("field.ticketType.days.label", "Days"),
      help: msg(
        "field.ticketType.days.help",
        "The festival days it is valid on, within 32 days of the first.",
      ),
    }),
    price: priceField(
      msg(
        "field.ticketType.price.help",
        "In cents, tax included. A price list sets the price of a session ticket per session.",
      ),
    ),
    taxRate: field(z.number().min(0).max(100).optional(), {
      kind: "number",
      label: msg("field.ticketType.taxRate.label", "Tax rate (%)"),
      help: msg("field.ticketType.taxRate.help", "The share of the price that is tax, in percent."),
      min: 0,
      max: 100,
    }),
    saleFrom: saleFromField(),
    saleUntil: saleUntilField(),
    minPerOrder: field(z.int().min(1).max(TICKETS_PER_ORDER_MAX).optional(), {
      kind: "number",
      label: msg("field.ticketType.minPerOrder.label", "Fewest per order"),
      min: 1,
      max: TICKETS_PER_ORDER_MAX,
    }),
    maxPerOrder: field(z.int().min(1).max(TICKETS_PER_ORDER_MAX).optional(), {
      kind: "number",
      label: msg("field.ticketType.maxPerOrder.label", "Most per order"),
      min: 1,
      max: TICKETS_PER_ORDER_MAX,
    }),
    personalized: field(z.boolean().optional(), {
      kind: "boolean",
      label: msg("field.ticketType.personalized.label", "Asks a name per ticket"),
    }),
    hidden: field(z.boolean().optional(), {
      kind: "boolean",
      label: msg("field.ticketType.hidden.label", "Hidden"),
      help: msg(
        "field.ticketType.hidden.help",
        "Shown only to buyers with a code that unlocks it.",
      ),
    }),
    requiresCode: field(z.boolean().optional(), {
      kind: "boolean",
      label: msg("field.ticketType.requiresCode.label", "Needs a code"),
    }),
    checkInText: field(translatable(text).optional(), {
      kind: "text",
      label: msg("field.ticketType.checkInText.label", "Note for check-in"),
      help: msg(
        "field.ticketType.checkInText.help",
        "Shown to staff when they scan it, e.g. Check the student card.",
      ),
    }),
    booking: field(bookingRulesSchema.optional(), {
      kind: "object",
      label: msg("field.ticketType.booking.label", "Books sessions"),
      help: msg(
        "field.ticketType.booking.help",
        "For a pass or a pack: the sessions its holder books with it.",
      ),
    }),
    position: positionField(),
    ...publication(),
    shortId: field(z.int().min(1).max(TICKET_TYPE_SHORT_ID_MAX).optional(), {
      kind: "number",
      readOnly: true,
      label: msg("field.ticketType.shortId.label", "Number"),
    }),
  },
  refine: [
    { path: "days", check: (t) => (t.scope === "days") === (t.days !== undefined) },
    { path: "days", check: (t) => unique(t.days) },
    { path: "days", check: (t) => !t.days || daySpan(t.days) <= TICKET_DAYS_MAX },
    { path: "saleUntil", check: (t) => windowOk(t.saleFrom, t.saleUntil) },
    { path: "booking", check: (t) => t.booking === undefined || t.scope === "edition" },
    { path: "booking", check: (t) => unique(t.booking?.ticketTypeIds) },
    {
      path: "maxPerOrder",
      check: (t) =>
        t.maxPerOrder === undefined ||
        t.minPerOrder === undefined ||
        t.maxPerOrder >= t.minPerOrder,
    },
  ],
  // Staff's: what a scanner shows, the server's number, the booking rules (a pass's page and the
  // apps read what it books from its bookable sessions). A hidden type is never served.
  itemOmit: ["checkInText", "shortId", "hidden", "booking"],
});
export type TicketType = z.infer<typeof TicketType.schema>;
/** A ticket type as the `ticket-types` feed serves it. */
export type TicketTypeItem = Omit<
  Flattened<TicketType, "name" | "description" | "checkInText">,
  "checkInText" | "shortId" | "hidden" | "booking"
>;

/**
 * A pool of stock. `sessionId` absent: a pool of the edition, which the types it lists draw from
 * wherever they are sold. With a session: a pool of that session, which its types draw from when
 * sold for it; `allTypes` makes it the session's own pool, which every type sold for the session
 * draws from (there is one, made with the session's `SessionTickets`). `size` absent is unlimited.
 * Lowering `size` below what is taken stops sales at once.
 */
export const Allocation = defineEntity({
  name: "Allocation",
  schemaVersion: 1,
  shape: {
    id: uuid,
    name: field(staffName.optional(), {
      kind: "text",
      label: msg("field.allocation.name.label", "Name"),
      help: msg("field.allocation.name.help", "For your team. Buyers do not see it."),
    }),
    sessionId: field(uuid.optional(), {
      kind: "relation",
      ref: "session",
      label: msg("field.allocation.sessionId.label", "Session"),
    }),
    size: field(z.int().min(0).max(PLACE_CAPACITY_MAX).optional(), {
      kind: "number",
      label: msg("field.allocation.size.label", "Size"),
      help: msg("field.allocation.size.help", "Leave empty for no limit."),
      min: 0,
      max: PLACE_CAPACITY_MAX,
    }),
    allTypes: field(z.boolean().optional(), {
      kind: "boolean",
      readOnly: true,
      label: msg("field.allocation.allTypes.label", "Every type of the session"),
    }),
    ticketTypeIds: field(z.array(uuid).max(TICKET_LIST_MAX).optional(), {
      kind: "relation",
      ref: "ticketType",
      label: msg("field.allocation.ticketTypeIds.label", "Ticket types"),
    }),
  },
  refine: [
    { path: "allTypes", check: (a) => !a.allTypes || a.sessionId !== undefined },
    { path: "ticketTypeIds", check: (a) => !a.allTypes || a.ticketTypeIds === undefined },
    { path: "ticketTypeIds", check: (a) => unique(a.ticketTypeIds) },
  ],
});
export type Allocation = z.infer<typeof Allocation.schema>;

export const priceListRowSchema = named(
  "PriceListRow",
  z.object({ ticketTypeId: ticketTypeIdField(), price: priceField() }),
);
export type PriceListRow = z.infer<typeof priceListRowSchema>;

/**
 * Named prices of session-scope types ("Adult 12, Student 8"), for the sessions that name the list.
 * Changing a price changes it for every one of them.
 */
export const PriceList = defineEntity({
  name: "PriceList",
  schemaVersion: 1,
  shape: {
    id: uuid,
    name: field(staffName, {
      kind: "text",
      label: msg("field.priceList.name.label", "Name"),
      help: msg("field.allocation.name.help", "For your team. Buyers do not see it."),
    }),
    prices: field(z.array(priceListRowSchema).max(TICKET_LIST_MAX), {
      kind: "list",
      itemKind: "object",
      label: msg("field.priceList.prices.label", "Prices"),
    }),
  },
  refine: [{ path: "prices", check: (l) => unique(l.prices.map((p) => p.ticketTypeId)) }],
});
export type PriceList = z.infer<typeof PriceList.schema>;

export const sessionTicketOverrideSchema = named(
  "SessionTicketOverride",
  z.object({
    ticketTypeId: ticketTypeIdField(),
    price: field(ticketPrice.optional(), {
      kind: "number",
      label: msg("field.ticket.price.label", "Price"),
      min: 0,
      max: TICKET_PRICE_MAX,
    }),
    disabled: field(z.boolean().optional(), {
      kind: "boolean",
      label: msg("field.sessionTicketOverride.disabled.label", "Not sold for this session"),
    }),
    saleFrom: saleFromField(),
    saleUntil: saleUntilField(),
  }),
);
export type SessionTicketOverride = z.infer<typeof sessionTicketOverrideSchema>;

/**
 * One session's sales. The session sells the session-scope types its price list holds, at the
 * list's prices, and those an override gives a price, less those an override disables. An
 * override's price and sale window win over the list's and the type's. `capacity` is the size of
 * the session's own pool (`allocationId`, made with these settings): on creation, the capacity of
 * the session's place when none is given; absent is unlimited.
 */
export const SessionTickets = defineEntity({
  name: "SessionTickets",
  schemaVersion: 1,
  shape: {
    id: uuid,
    sessionId: field(uuid, {
      kind: "relation",
      ref: "session",
      label: msg("field.sessionTickets.sessionId.label", "Session"),
    }),
    priceListId: field(uuid.optional(), {
      kind: "relation",
      ref: "priceList",
      label: msg("field.sessionTickets.priceListId.label", "Price list"),
    }),
    capacity: field(z.int().min(0).max(PLACE_CAPACITY_MAX).optional(), {
      kind: "number",
      label: msg("field.sessionTickets.capacity.label", "Capacity"),
      help: msg(
        "field.sessionTickets.capacity.help",
        "How many tickets it sells, every type together. Leave empty for no limit.",
      ),
      min: 0,
      max: PLACE_CAPACITY_MAX,
    }),
    allocationId: field(uuid.optional(), {
      kind: "id",
      readOnly: true,
      label: msg("field.sessionTickets.allocationId.label", "Capacity pool"),
    }),
    overrides: field(z.array(sessionTicketOverrideSchema).max(TICKET_LIST_MAX).optional(), {
      kind: "list",
      itemKind: "object",
      label: msg("field.sessionTickets.overrides.label", "Changes for this session"),
    }),
  },
  refine: [
    { path: "overrides", check: (s) => unique(s.overrides?.map((o) => o.ticketTypeId)) },
    {
      path: "overrides",
      check: (s) => (s.overrides ?? []).every((o) => windowOk(o.saleFrom, o.saleUntil)),
    },
  ],
});
export type SessionTickets = z.infer<typeof SessionTickets.schema>;

/**
 * An edition's ticket settings. `liveAccountId` names the live payment account its orders pay
 * into, `testAccountId` the test account its test orders use. `questions` are asked once per
 * order at checkout: form fields, with their types, `showIf` and rules (`form-rules.ts`). Sales open (`salesOpen`) only with a
 * live account whose credentials are set, and an install that sends mail. While they are open,
 * its sessions that have `SessionTickets` sell natively. `currency` is one of `TICKET_CURRENCIES`.
 */
export const TicketSettings = defineEntity({
  name: "TicketSettings",
  schemaVersion: 1,
  shape: {
    id: uuid,
    currency: field(z.enum(TICKET_CURRENCIES), {
      kind: "text",
      label: msg("field.session.currency.label", "Currency"),
      help: msg("field.ticketSettings.currency.help", "The currency every price is in."),
    }),
    terms: field(translatable(z.string()).optional(), {
      kind: "markdown",
      label: msg("field.ticketSettings.terms.label", "Terms of sale"),
      help: msg(
        "field.ticketSettings.terms.help",
        "Buyers accept them before they pay. Dated events carry no 14-day withdrawal right.",
      ),
    }),
    orderButtonLabel: field(translatable(text).optional(), {
      kind: "text",
      label: msg("field.ticketSettings.orderButtonLabel.label", "Order button"),
      help: msg("field.ticketSettings.orderButtonLabel.help", "E.g. Buy now. Leave empty for Pay."),
    }),
    liveAccountId: field(uuid.optional(), {
      kind: "relation",
      ref: "paymentAccount",
      label: msg("field.ticketSettings.liveAccountId.label", "Payment account"),
    }),
    testAccountId: field(uuid.optional(), {
      kind: "relation",
      ref: "paymentAccount",
      label: msg("field.ticketSettings.testAccountId.label", "Test payment account"),
    }),
    salesOpen: field(z.boolean().optional(), {
      kind: "boolean",
      label: msg("field.ticketSettings.salesOpen.label", "Sales open"),
    }),
    questions: field(formFieldsSchema.optional(), {
      kind: "formFields",
      label: msg("field.ticketSettings.questions.label", "Questions to buyers"),
      help: msg(
        "field.ticketSettings.questions.help",
        "Asked once per order at checkout, with the same field types and conditions as a form.",
      ),
    }),
  },
  refine: [
    {
      path: "testAccountId",
      check: (s) => s.testAccountId === undefined || s.testAccountId !== s.liveAccountId,
    },
  ],
});
export type TicketSettings = z.infer<typeof TicketSettings.schema>;

/**
 * A payment account of the organization: a Stripe account its events' orders pay into, with the
 * legal details its receipts carry. `mode` is `live` or `test`, and the account's restricted key
 * must be of that mode. `connected` is the server's: whether its credentials are set. The
 * credentials themselves are never part of it.
 */
export const PaymentAccount = defineEntity({
  name: "PaymentAccount",
  schemaVersion: 1,
  shape: {
    id: uuid,
    name: field(staffName, {
      kind: "text",
      label: msg("field.paymentAccount.name.label", "Name"),
      help: msg("field.allocation.name.help", "For your team. Buyers do not see it."),
    }),
    mode: field(named("PaymentAccountMode", z.enum(PAYMENT_ACCOUNT_MODES)), {
      kind: "enum",
      label: msg("field.paymentAccount.mode.label", "Mode"),
      options: [
        { value: "live", label: msg("enum.PaymentAccountMode.live", "Live") },
        { value: "test", label: msg("enum.PaymentAccountMode.test", "Test") },
      ],
    }),
    provider: field(named("PaymentProvider", z.enum(PAYMENT_PROVIDERS)), {
      kind: "enum",
      label: msg("field.paymentAccount.provider.label", "Provider"),
      options: [{ value: "stripe", label: msg("enum.PaymentProvider.stripe", "Stripe") }],
    }),
    legalName: field(z.string().trim().min(1).max(200), {
      kind: "text",
      label: msg("field.paymentAccount.legalName.label", "Legal name"),
      help: msg("field.paymentAccount.legalName.help", "As receipts name the seller."),
    }),
    streetAddress: field(z.string().trim().min(1).max(500), {
      kind: "text",
      label: msg("field.paymentAccount.streetAddress.label", "Street address"),
    }),
    taxId: field(z.string().trim().min(1).max(50).optional(), {
      kind: "text",
      label: msg("field.paymentAccount.taxId.label", "Tax or VAT number"),
    }),
    connected: field(z.boolean().optional(), {
      kind: "boolean",
      readOnly: true,
      label: msg("field.paymentAccount.connected.label", "Connected"),
    }),
  },
});
export type PaymentAccount = z.infer<typeof PaymentAccount.schema>;

// ---------------------------------------------------------------------------------------------
// Money

/** ISO 4217 currencies whose minor unit is not the hundredth. Every other has two decimals. */
const EXPONENTS: Readonly<Record<string, number>> = {
  BIF: 0,
  CLP: 0,
  DJF: 0,
  GNF: 0,
  ISK: 0,
  JPY: 0,
  KMF: 0,
  KRW: 0,
  PYG: 0,
  RWF: 0,
  UGX: 0,
  UYI: 0,
  VND: 0,
  VUV: 0,
  XAF: 0,
  XOF: 0,
  XPF: 0,
  BHD: 3,
  IQD: 3,
  JOD: 3,
  KWD: 3,
  LYD: 3,
  OMR: 3,
  TND: 3,
  CLF: 4,
  UYW: 4,
};

/** How many decimals the minor unit of `currency` (ISO 4217) has: 2 for EUR, 0 for JPY. */
export function currencyExponent(currency: string): number {
  return EXPONENTS[currency.toUpperCase()] ?? 2;
}

/** An amount in minor units as a decimal number of the currency: 1250 EUR cents is 12.5. */
export function minorToDecimal(amount: number, currency: string): number {
  const e = currencyExponent(currency);
  return Number((amount / 10 ** e).toFixed(e));
}

// ---------------------------------------------------------------------------------------------
// Availability

/** At or below this many tickets left (and at least `FEW_LEFT_MIN`), a pool has few left. */
export const FEW_LEFT_RATIO = 0.1;
export const FEW_LEFT_MIN = 5;
/** How far above the threshold a pool with few left must climb to be on sale again. */
export const FEW_LEFT_MARGIN_RATIO = 0.05;
export const FEW_LEFT_MARGIN_MIN = 2;

/** A pool's stock: its size (null: unlimited), what is taken, and what live holds keep of it. */
export interface StockPool {
  size: number | null;
  /** Tickets in paid and pending orders, in live holds, and stock that codes reserve. */
  taken: number;
  /** The part of `taken` that held orders keep, which may lapse. */
  held?: number;
}

/** The number of tickets left at or under which a pool of `size` has few left. */
export function fewLeftThreshold(size: number): number {
  return Math.max(FEW_LEFT_MIN, Math.ceil(size * FEW_LEFT_RATIO));
}

/** How far above the threshold a pool of `size` goes back to `onSale` from `fewLeft`. */
export function fewLeftMargin(size: number): number {
  return Math.max(FEW_LEFT_MARGIN_MIN, Math.ceil(size * FEW_LEFT_MARGIN_RATIO));
}

const STOCK_RANK: Record<StockState, number> = { onSale: 0, fewLeft: 1, inCheckout: 2, soldOut: 3 };

/** The rank of a state: what sells best first. `comingSoon` and `ended` come after the stock. */
const RANK: Record<SessionAvailability, number> = {
  onSale: 0,
  fewLeft: 1,
  inCheckout: 2,
  comingSoon: 3,
  soldOut: 4,
  ended: 5,
};

/**
 * One pool's state. Full (nothing left): `inCheckout` while live holds keep part of it and their
 * lapsing would free a ticket, else `soldOut`. `fewLeft` at or under the threshold, or, when
 * `previous` was not `onSale`, under the threshold plus the margin.
 */
export function poolState(pool: StockPool, previous?: SessionAvailability): StockState {
  if (pool.size === null) return "onSale";
  const left = pool.size - pool.taken;
  if (left <= 0) {
    const held = pool.held ?? 0;
    return held > 0 && left + held > 0 ? "inCheckout" : "soldOut";
  }
  const sticky = previous !== undefined && previous !== "onSale";
  const limit = fewLeftThreshold(pool.size) + (sticky ? fewLeftMargin(pool.size) : 0);
  return left <= limit ? "fewLeft" : "onSale";
}

/** The state of stock drawn from every pool of `pools` at once: the worst pool decides. */
export function stockState(
  pools: readonly StockPool[],
  previous?: SessionAvailability,
): StockState {
  let out: StockState = "onSale";
  for (const p of pools) {
    const s = poolState(p, previous);
    if (STOCK_RANK[s] > STOCK_RANK[out]) out = s;
  }
  return out;
}

/** The best of several states: what a buyer can do first. */
export function bestAvailability<T extends SessionAvailability>(
  states: readonly T[],
): T | undefined {
  let out: T | undefined;
  for (const s of states) if (out === undefined || RANK[s] < RANK[out]) out = s;
  return out;
}

/**
 * The state at `now` of something whose stock state is `stock` and whose sale runs from `onSaleAt`
 * to `saleUntil` (either absent: open on that side). `ended` from `saleUntil` on, `comingSoon`
 * before `onSaleAt`.
 */
export function availabilityAt(
  sale: { stock: StockState | "ended"; onSaleAt?: string; saleUntil?: string },
  now: number,
): SessionAvailability {
  if (sale.stock === "ended") return "ended";
  if (sale.saleUntil !== undefined && Date.parse(sale.saleUntil) <= now) return "ended";
  if (sale.onSaleAt !== undefined && Date.parse(sale.onSaleAt) > now) return "comingSoon";
  return sale.stock;
}

/** A ticket type as the derivation reads it: live, of the edition. */
export interface SaleType {
  id: string;
  scope: TicketScope;
  /** A `days` type's festival days. */
  days?: readonly string[];
  price: number;
  status: "draft" | "published";
  saleFrom?: string;
  saleUntil?: string;
  hidden?: boolean;
  requiresCode?: boolean;
}

/** A live pool of the edition: of the edition (no `sessionId`) or of one session. */
export interface SalePool extends StockPool {
  id: string;
  sessionId?: string;
  allTypes?: boolean;
  ticketTypeIds?: readonly string[];
}

/** The pools a ticket of `typeId` draws from, sold for `sessionId` (absent: not for a session). */
export function poolsOf<P extends SalePool>(
  pools: readonly P[],
  typeId: string,
  sessionId?: string,
): P[] {
  return pools.filter((p) =>
    p.sessionId === undefined
      ? (p.ticketTypeIds ?? []).includes(typeId)
      : p.sessionId === sessionId &&
        (p.allTypes === true || (p.ticketTypeIds ?? []).includes(typeId)),
  );
}

export interface SessionSaleInput {
  session: { id: string; startsAt?: string; endsAt?: string; cancelledAt?: string };
  /** The currency of the edition's ticket settings. */
  currency: string;
  /** The rows of the session's price list; absent without one. */
  prices?: readonly PriceListRow[];
  overrides?: readonly SessionTicketOverride[];
  /** The edition's live ticket types. */
  types: readonly SaleType[];
  /** The edition's live pools. */
  pools: readonly SalePool[];
  /** The availability last derived for the session, for the way back to `onSale`. */
  previous?: SessionAvailability;
}

/** A type sold for a session, with what applies to it there. */
export interface SessionSaleType {
  ticketTypeId: string;
  /** In minor units. */
  price: number;
  saleFrom?: string;
  saleUntil?: string;
  /** Shown to every buyer: not hidden and needing no code. */
  public: boolean;
  stock: StockState;
}

/**
 * What a session that sells natively shows, derived from its tickets. The prices are decimals of
 * the currency, as `Session.priceMin` has them; `currency` is left out of a free session (price 0
 * and no highest price). `availability` is the stock state, or `ended` once the session is
 * cancelled; clients compute `comingSoon` from `onSaleAt` and `ended` from `saleUntil`. Each is
 * absent when no public type is sold for the session.
 */
export interface SessionSale {
  types: SessionSaleType[];
  priceMin?: number;
  priceMax?: number;
  currency?: string;
  onSaleAt?: string;
  saleUntil?: string;
  availability?: StockState | "ended";
}

const earliest = (xs: readonly (string | undefined)[]) =>
  xs.some((x) => x === undefined)
    ? undefined
    : xs.reduce<string | undefined>(
        (a, b) => (a === undefined || Date.parse(b!) < Date.parse(a) ? b : a),
        undefined,
      );

const latest = (xs: readonly (string | undefined)[]) =>
  xs.some((x) => x === undefined)
    ? undefined
    : xs.reduce<string | undefined>(
        (a, b) => (a === undefined || Date.parse(b!) > Date.parse(a) ? b : a),
        undefined,
      );

/**
 * The sales of one session:
 *
 * - The types sold: published session-scope types its price list holds or an override gives a
 *   price, less those an override disables, in the order of `types`.
 * - A type's price: the override's, else the list's, else its own. Its sale window: the
 *   override's ends, else the type's; without an end, it sells until the session ends (its end,
 *   else its start), and without either for as long as it is open.
 * - A type's stock: the pools it draws from for this session (`poolsOf`), `previous` holding a
 *   pool with few left until it has the margin.
 * - The session's prices, `onSaleAt` (the earliest start of a public type's window, absent when
 *   one has none), `saleUntil` (the latest end, likewise) and stock (the best public type's) are
 *   over its public types only.
 */
export function sessionSales(input: SessionSaleInput): SessionSale {
  const { session } = input;
  const listed = new Map((input.prices ?? []).map((r) => [r.ticketTypeId, r.price]));
  const overrides = new Map((input.overrides ?? []).map((o) => [o.ticketTypeId, o]));
  const sessionEnd = session.endsAt ?? session.startsAt;
  const types: SessionSaleType[] = [];
  for (const t of input.types) {
    if (t.scope !== "session" || t.status !== "published") continue;
    const o = overrides.get(t.id);
    if (o?.disabled) continue;
    const price = o?.price ?? listed.get(t.id);
    if (price === undefined) continue;
    const saleFrom = o?.saleFrom ?? t.saleFrom;
    const saleUntil = o?.saleUntil ?? t.saleUntil ?? sessionEnd;
    types.push({
      ticketTypeId: t.id,
      price,
      ...(saleFrom ? { saleFrom } : {}),
      ...(saleUntil ? { saleUntil } : {}),
      public: !t.hidden && !t.requiresCode,
      stock: stockState(poolsOf(input.pools, t.id, session.id), input.previous),
    });
  }
  const shown = types.filter((t) => t.public);
  if (!shown.length) return { types };
  const min = Math.min(...shown.map((t) => t.price));
  const max = Math.max(...shown.map((t) => t.price));
  const free = max === 0;
  const onSaleAt = earliest(shown.map((t) => t.saleFrom));
  const saleUntil = latest(shown.map((t) => t.saleUntil));
  return {
    types,
    priceMin: minorToDecimal(min, input.currency),
    ...(max > min ? { priceMax: minorToDecimal(max, input.currency) } : {}),
    ...(free ? {} : { currency: input.currency }),
    ...(onSaleAt ? { onSaleAt } : {}),
    ...(saleUntil ? { saleUntil } : {}),
    availability: session.cancelledAt ? "ended" : bestAvailability(shown.map((t) => t.stock))!,
  };
}

/** What the end of a pass's or a day ticket's sale reads of its edition. */
export interface SaleEdition {
  /** The edition's last day; absent for a venue's edition, which has no dates. */
  endsOn?: string;
  timeZone: string;
  /** When its festival days start; absent: `DAY_STARTS_AT_DEFAULT`. */
  dayStartsAt?: string;
}

/**
 * When the sale of a type sold apart from sessions ends: its `saleUntil`, but never after the
 * ticket stops letting anyone in. A `days` type's sale ends when its last day ends, an `edition`
 * type's when the edition's last day ends (the start of the festival day after it, by the
 * edition's `timeZone` and `dayStartsAt`), and an earlier `saleUntil` ends it earlier. A day ticket
 * of several days stays on sale while one of its days is still to come or under way: it lets its
 * holder in on those. A `session` type's end is `sessionSales`'s; it is answered unchanged, as is
 * a pass of an edition without dates. Instants are RFC 3339 in UTC, to the second.
 */
export function passSaleUntil(
  type: Pick<SaleType, "scope" | "days" | "saleUntil">,
  edition: SaleEdition,
): string | undefined {
  const last =
    type.scope === "days" && type.days?.length
      ? type.days.reduce((a, b) => (b > a ? b : a))
      : type.scope === "edition"
        ? edition.endsOn
        : undefined;
  if (last === undefined) return type.saleUntil;
  const end = dayStart(
    nextDate(last),
    edition.timeZone,
    edition.dayStartsAt ?? DAY_STARTS_AT_DEFAULT,
  );
  if (type.saleUntil !== undefined && Date.parse(type.saleUntil) <= end) return type.saleUntil;
  return new Date(end).toISOString().replace(/\.000Z$/, "Z");
}

/**
 * The state at `now` of a type of the edition sold apart from sessions (`edition` and `days`
 * scopes): its window, ending by `passSaleUntil` in `edition`, and the pools of the edition that
 * list it.
 */
export function editionTypeAvailability(
  type: SaleType,
  edition: SaleEdition,
  pools: readonly SalePool[],
  now: number,
): SessionAvailability {
  const saleUntil = passSaleUntil(type, edition);
  return availabilityAt(
    {
      stock: stockState(poolsOf(pools, type.id)),
      ...(type.saleFrom ? { onSaleAt: type.saleFrom } : {}),
      ...(saleUntil ? { saleUntil } : {}),
    },
    now,
  );
}

/**
 * The state at `now` of each type sold for a session (its own window), and of the session: the
 * best of its public types', `ended` once it is cancelled.
 */
export function sessionAvailabilityAt(
  sale: SessionSale,
  cancelled: boolean,
  now: number,
): { availability?: SessionAvailability; types: Record<string, SessionAvailability> } {
  const types: Record<string, SessionAvailability> = {};
  const shown: SessionAvailability[] = [];
  for (const t of sale.types) {
    const state = cancelled
      ? "ended"
      : availabilityAt(
          {
            stock: t.stock,
            ...(t.saleFrom ? { onSaleAt: t.saleFrom } : {}),
            ...(t.saleUntil ? { saleUntil: t.saleUntil } : {}),
          },
          now,
        );
    types[t.ticketTypeId] = state;
    if (t.public) shown.push(state);
  }
  const availability = bestAvailability(shown);
  return { ...(availability ? { availability } : {}), types };
}
