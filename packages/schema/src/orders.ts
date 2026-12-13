/**
 * Orders and tickets: what a buyer holds, pays and receives, as the server stores and serves them.
 * Private: no feed, snapshot or MCP tool serves any of it. These are the shapes of the public
 * buyer endpoints (`/v1/events/{id}/orders...`, `/v1/events/{id}/tickets/...`), which the checkout,
 * order and ticket pages call.
 *
 * - An order holds the buyer and the money: `held` (stock taken, not paid), `pending` (a payment
 *   that confirms later is under way), `paid`, `expired` or `cancelled`. Whether it is paid in
 *   full, part-refunded or refunded is derived from its payments and refunds
 *   (`orderPaymentStatus`), never stored.
 * - An order's lines are what the buyer asked for: `quantity` tickets of one type, for one session
 *   when the type is sold per session. Tickets exist once it is paid: one per admission, each with
 *   its signed secret (the text of its QR code).
 * - Access: an order and each of its tickets hold a random secret and a version; their links carry
 *   a MAC of the id, the kind and the version under that secret (`ACCESS_TOKEN`). Raising the
 *   version revokes every link of the kind at once.
 */
import { z } from "zod";
import { currencyCode, utcInstant, uuid } from "./common.ts";

export const ORDER_STATES = ["held", "pending", "paid", "expired", "cancelled"] as const;
export type OrderState = (typeof ORDER_STATES)[number];

export const TICKET_STATES = ["valid", "cancelled", "blocked"] as const;
export type TicketState = (typeof TICKET_STATES)[number];

/**
 * Where an order was made: the website, an event's app (the checkout it opened), openodeon Go (the
 * test checkout of a draft it previews), or staff in the admin.
 */
export const ORDER_SOURCES = ["web", "app", "go", "staff"] as const;
export type OrderSource = (typeof ORDER_SOURCES)[number];

/**
 * Who took a payment: the provider (`stripe`), or staff, who recorded money they received
 * themselves (`manual`: marking an order paid, a staff order paid at once).
 */
export const PAYMENT_TAKERS = ["stripe", "manual"] as const;
export type PaymentTaker = (typeof PAYMENT_TAKERS)[number];

/** A payment: `pending` while a method that confirms later runs, then `confirmed` or `failed`. */
export const PAYMENT_STATES = ["pending", "confirmed", "failed"] as const;
export type PaymentState = (typeof PAYMENT_STATES)[number];

/** A refund as its provider reports it. */
export const REFUND_STATES = ["pending", "succeeded", "failed", "canceled"] as const;
export type RefundState = (typeof REFUND_STATES)[number];

/**
 * Who started a refund: the provider's dashboard (`provider`), the server for money that came
 * after the order expired with no stock left or that paid an order twice (`automatic`), or staff.
 */
export const REFUND_SOURCES = ["provider", "automatic", "staff"] as const;
export type RefundSource = (typeof REFUND_SOURCES)[number];

/**
 * A payment start: `creating` while the server asks the provider for a checkout, `open` once it
 * has one, `superseding` when a later start, staff marking the order paid or staff cancelling it
 * replaced it and its checkout is still to be expired at the provider, `completed` once paid,
 * `expired` when the provider let it lapse or expired it, `failed` when creating it failed.
 */
export const ATTEMPT_STATES = [
  "creating",
  "open",
  "superseding",
  "completed",
  "expired",
  "failed",
] as const;
export type AttemptState = (typeof ATTEMPT_STATES)[number];

/**
 * A ledger row (append-only; reports read only the ledger): a ticket `sold` (its price and tax), a
 * ticket `cancelled` (its price and tax negated: what the valid tickets are worth), or money
 * `refunded` (negated: for one ticket, its price and tax; with no ticket, the part of a refund the
 * provider reported that names none, without tax). What was sold less what was refunded is the
 * money kept; money that never paid for a ticket (a payment that came too late, a second payment)
 * is not in the ledger.
 */
export const LEDGER_KINDS = ["sold", "cancelled", "refunded"] as const;
export type LedgerKind = (typeof LEDGER_KINDS)[number];

/** Whether an order's payments cover it, derived from its payments and refunds. */
export const ORDER_PAYMENT_STATUSES = [
  "unpaid",
  "paid",
  "partlyPaid",
  "overpaid",
  "partlyRefunded",
  "refunded",
] as const;
export type OrderPaymentStatus = (typeof ORDER_PAYMENT_STATUSES)[number];

/**
 * An order's payment status: `unpaid` with nothing confirmed, `partlyPaid` under the total,
 * `paid` at it, `overpaid` above it; once something is refunded, `refunded` when nothing is left
 * of what was paid and `partlyRefunded` otherwise. A free order with nothing paid is `paid`.
 */
export function orderPaymentStatus(
  total: number,
  confirmed: number,
  refunded: number,
): OrderPaymentStatus {
  if (refunded > 0) return confirmed - refunded <= 0 ? "refunded" : "partlyRefunded";
  if (confirmed === 0) return total === 0 ? "paid" : "unpaid";
  if (confirmed < total) return "partlyPaid";
  return confirmed === total ? "paid" : "overpaid";
}

/**
 * An order's code: what a buyer reads out at the box office. Six characters of an alphabet
 * without look-alikes (no 0, O, 1, I or L), unique in the organization.
 */
export const ORDER_CODE_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
export const ORDER_CODE_LENGTH = 6;
export const orderCode = z
  .string()
  .regex(new RegExp(`^[${ORDER_CODE_ALPHABET}]{${ORDER_CODE_LENGTH}}$`));

/**
 * The access tokens of orders and tickets, as their links carry them:
 *
 * - `{orderId}.{mac}`: the order (its page, its tickets, its receipt);
 * - `{ticketId}.v.{mac}`: one ticket, to view;
 * - `{ticketId}.m.{mac}`: one ticket, to view and manage (its holder's name).
 *
 * `mac` is 22 base64url characters: the first 16 bytes of HMAC-SHA-256 under the row's own
 * random secret, of `{kind}:{id}:{tokenVersion}` (`o`, `v` or `m`). A token is matched in
 * constant time and never logged.
 */
export const ACCESS_TOKEN =
  /^([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})(?:\.(v|m))?\.([A-Za-z0-9_-]{22})$/;

export type AccessKind = "order" | "view" | "manage";

/** What an access token names, or null for anything else. */
export function parseAccessToken(
  token: string,
): { id: string; kind: AccessKind; mac: string } | null {
  const m = ACCESS_TOKEN.exec(token);
  if (!m) return null;
  return { id: m[1]!, kind: m[2] === "v" ? "view" : m[2] === "m" ? "manage" : "order", mac: m[3]! };
}

/**
 * An app's claim code: 43 base64url characters, 32 random bytes the app makes, keeps sealed and
 * opens its checkout with, one at a time. The checkout sends it with the order; the server keeps only its SHA-256.
 * Once the order is paid, the app claims it with the code (`POST /v1/devices/{id}/claims`).
 */
export const CLAIM_CODE = /^[A-Za-z0-9_-]{43}$/;
export const claimCode = z.string().regex(CLAIM_CODE);

/** A client's basket: 22 to 64 characters it generates at random, at least 128 bits. */
export const basketId = z.string().regex(/^[A-Za-z0-9_-]{22,64}$/);

/** The most lines of one order, and the most tickets. */
export const ORDER_LINES_MAX = 50;
export const ORDER_TICKETS_MAX = 100;
/** The longest a holder's name is. */
export const HOLDER_NAME_MAX = 200;
/** The longest a buyer's name is. */
export const BUYER_NAME_MAX = 200;

const answers = z
  .record(z.string(), z.unknown())
  .describe(
    "Answers to the edition's buyer questions (`TicketSettings.questions`), by key, as a form takes them: a string, or a list of strings for a `multiselect`; `yes` for a ticked checkbox.",
  );

const quantity = z.int().min(1).max(ORDER_TICKETS_MAX);

export const orderLineInputSchema = z
  .object({
    ticketTypeId: uuid,
    sessionId: uuid
      .optional()
      .describe("The session a `session`-scope type is bought for; absent for the other scopes."),
    quantity,
  })
  .meta({ id: "OrderLineInput" });
export type OrderLineInput = z.infer<typeof orderLineInputSchema>;

/** `POST /v1/events/{id}/orders`: take stock and hold it. */
export const orderCreateSchema = z
  .object({
    basketId: basketId.describe(
      "The client's basket id, random: a repeat with the same id answers the order the first request made, without taking stock again. Keep it secret: it opens the order.",
    ),
    lines: z.array(orderLineInputSchema).min(1).max(ORDER_LINES_MAX),
    pow: z
      .string()
      .describe("The solved challenge, `{challenge}:{n}` (`GET .../orders/challenge`)."),
    replaceOrderToken: z
      .string()
      .optional()
      .describe(
        "The token of the buyer's own held order this one replaces: its stock is released and this order's taken in one transaction.",
      ),
    locale: z.string().max(35).optional(),
    source: z
      .enum(["web", "app", "go"])
      .describe(
        "Where the checkout runs: the website, the browser an event's app opened, or the one openodeon Go opened.",
      ),
    code: z
      .string()
      .max(60)
      .optional()
      .describe(
        "A code of the edition, as the buyer typed it: it unlocks hidden types and lowers the price of the tickets it covers. To add or change the code of a held order, hold again with `replaceOrderToken`.",
      ),
    claimCode: claimCode
      .optional()
      .describe(
        "With `source` `app` or `go`: the claim code the app opened the checkout with, which the app claims the paid order with (`POST /v1/devices/{id}/claims`). Kept as its hash; ignored for `web`. Without one, a replaced order's carries over.",
      ),
    test: z
      .boolean()
      .optional()
      .describe(
        "A test order: paid with the edition's test payment account, never taking real stock, its tickets flagged `test`. Needs `testKey`.",
      ),
    testKey: z
      .string()
      .max(64)
      .optional()
      .describe(
        "The edition's test key, from the test checkout address staff open (`?test=<key>`): a test order needs it.",
      ),
  })
  .meta({ id: "OrderCreate" });
export type OrderCreate = z.infer<typeof orderCreateSchema>;

/** Why a line of an order could not be held. */
export const lineShortageSchema = z
  .object({
    index: z.int().describe("The line's index in the request."),
    available: z
      .int()
      .describe("How many of it are left: 0 when none is, fewer than asked otherwise."),
  })
  .meta({ id: "LineShortage" });

/** One line of an order, as the buyer's pages read it. */
export const orderLineSchema = z
  .object({
    id: uuid,
    ticketTypeId: uuid,
    sessionId: uuid.optional(),
    name: z.string().describe("The type's name in the order's locale."),
    scope: z.enum(["edition", "days", "session"]),
    quantity: z.int(),
    listPrice: z.int().describe("Per ticket, before any discount, tax included."),
    discount: z.int().describe("Per ticket: what a code took off. 0 without one."),
    discountCode: z
      .string()
      .optional()
      .describe(
        "The code its tickets took. A request line whose tickets did not all take it is two lines.",
      ),
    price: z.int().describe("Per ticket, tax included."),
    tax: z.int().describe("Per ticket: the part of `price` that is tax."),
    taxRate: z.number(),
    total: z.int(),
    personalized: z.boolean().describe("Whether each ticket asks its holder's name."),
    holders: z
      .array(z.string().nullable())
      .describe("The holders' names given so far, one per ticket of the line; null for none."),
  })
  .meta({ id: "OrderLine" });
export type OrderLine = z.infer<typeof orderLineSchema>;

/** A held order, as `POST /v1/events/{id}/orders` answers it. */
export const heldOrderSchema = z
  .object({
    id: uuid,
    token: z
      .string()
      .describe("The order's access token, `{orderId}.{mac}`: keep it with the basket."),
    code: orderCode,
    state: z.enum(ORDER_STATES),
    test: z.boolean(),
    currency: currencyCode,
    total: z.int(),
    discountCode: z
      .string()
      .optional()
      .describe("The code some of its tickets took; absent when none did."),
    heldUntil: utcInstant.optional().describe("When the hold lapses unless payment starts."),
    lines: z.array(orderLineSchema),
    missing: z
      .array(lineShortageSchema)
      .describe(
        "Lines of the request that have none left (`available: 0`) and were left out of the order.",
      ),
  })
  .meta({ id: "HeldOrder" });
export type HeldOrder = z.infer<typeof heldOrderSchema>;

/** `POST /v1/events/{id}/orders/{token}/pay`: the buyer's details, and payment starts. */
export const orderPaySchema = z
  .object({
    email: z.string().max(254),
    name: z.string().trim().min(1).max(BUYER_NAME_MAX),
    answers: answers.optional(),
    holders: z
      .array(
        z.object({
          lineId: uuid,
          names: z.array(z.string().max(HOLDER_NAME_MAX)),
        }),
      )
      .optional()
      .describe("Each personalized line's holders' names, one per ticket, in order."),
    acceptTerms: z.literal(true).describe("The buyer accepted the terms of sale."),
    consent: z.boolean().optional().describe("The answer to the consent box, when there is one."),
    locale: z.string().max(35).optional(),
    claimCode: claimCode
      .optional()
      .describe(
        "For an order of `source` `app` or `go`: the claim code of the app's checkout paying it, which takes the place of the one it was held with (a hold made in an earlier visit). Ignored for a `web` order.",
      ),
  })
  .meta({ id: "OrderPay" });
export type OrderPay = z.infer<typeof orderPaySchema>;

export const orderPayResultSchema = z
  .object({
    state: z.enum(ORDER_STATES),
    url: z
      .string()
      .optional()
      .describe(
        "The provider's checkout page to send the buyer to; absent for a free order, which is paid at once.",
      ),
  })
  .meta({ id: "OrderPayResult" });
export type OrderPayResult = z.infer<typeof orderPayResultSchema>;

/** `PATCH /v1/events/{id}/orders/{token}`: what the buyer edits after paying. */
export const orderUpdateSchema = z
  .object({
    answers: answers.optional(),
    holders: z
      .array(z.object({ ticketId: uuid, name: z.string().max(HOLDER_NAME_MAX).nullable() }))
      .max(ORDER_TICKETS_MAX)
      .optional(),
  })
  .meta({ id: "OrderUpdate" });
export type OrderUpdate = z.infer<typeof orderUpdateSchema>;

/** `PATCH /v1/events/{id}/tickets/{token}`, with a manage token. */
export const ticketUpdateSchema = z
  .object({ holderName: z.string().max(HOLDER_NAME_MAX).nullable() })
  .meta({ id: "TicketUpdate" });

/** `POST /v1/events/{id}/orders/lookup`: "find my orders". */
export const orderLookupSchema = z
  .object({ email: z.string().max(254), locale: z.string().max(35).optional() })
  .meta({ id: "OrderLookup" });

/** How much of a pass is used: a ticket whose type books sessions (`TicketType.booking`). */
export const passUsesSchema = z
  .object({
    uses: z.int().describe("Its bookings that are not cancelled."),
    maxUses: z.int().optional().describe("How many it books at once; absent: any number."),
    usesLeft: z.int().optional().describe("`maxUses` less `uses`; absent without `maxUses`."),
  })
  .meta({ id: "PassUses" });
export type PassUses = z.infer<typeof passUsesSchema>;

/** A ticket as the order and ticket pages show it. */
export const ticketViewSchema = z
  .object({
    id: uuid,
    lineId: uuid.optional().describe("The order's line it was sold with; absent for a booking."),
    ticketTypeId: uuid,
    sessionId: uuid.optional(),
    name: z.string().describe("The type's name in the locale."),
    bookedWith: uuid
      .optional()
      .describe("A booking: the pass ticket that booked it. It is a ticket of its session."),
    pass: passUsesSchema
      .optional()
      .describe("A pass that books sessions: its bookings are the tickets `bookedWith` it."),
    holderName: z.string().optional(),
    state: z.enum(TICKET_STATES),
    test: z.boolean(),
    price: z.int(),
    secret: z
      .string()
      .optional()
      .describe(
        "The QR code's text (Base45, alphanumeric mode, version 5 at level L): absent unless the ticket is valid and its order paid.",
      ),
    viewToken: z.string().optional().describe("`{ticketId}.v.{mac}`; on the order page only."),
    manageToken: z
      .string()
      .optional()
      .describe(
        "`{ticketId}.m.{mac}`, for a personalized ticket or a pass; on the order page, or with a manage token.",
      ),
    shareToken: z
      .string()
      .optional()
      .describe(
        "What the Share button carries: the manage token when the ticket has one, else the view token.",
      ),
  })
  .meta({ id: "TicketView" });
export type TicketView = z.infer<typeof ticketViewSchema>;

/** A session an order's tickets are for. */
export const orderSessionSchema = z
  .object({
    id: uuid,
    label: z.string().optional(),
    title: z
      .string()
      .optional()
      .describe(
        "The title every client derives: its first activity's, else its headliners' names, else its label; in the order's locale.",
      ),
    startsAt: utcInstant.optional(),
    endsAt: utcInstant.optional(),
    placeId: uuid.optional(),
    placeName: z.string().optional().describe("The place's name in the order's locale."),
    cancelled: z.boolean(),
  })
  .meta({ id: "OrderSession" });
export type OrderSession = z.infer<typeof orderSessionSchema>;

/** A receipt (E4): what the order page and the confirmation mail show. */
export const receiptSchema = z
  .object({
    number: z
      .int()
      .optional()
      .describe("From the payment account's gapless sequence; absent for a zero total."),
    issuedAt: utcInstant,
    seller: z.object({
      legalName: z.string(),
      streetAddress: z.string(),
      taxId: z.string().optional(),
    }),
    lines: z.array(
      z.object({
        description: z.string(),
        session: z.string().optional().describe("The session's title, for a ticket of a session."),
        quantity: z.int(),
        price: z.int(),
        total: z.int(),
        taxRate: z.number(),
      }),
    ),
    taxes: z.array(z.object({ rate: z.number(), gross: z.int(), tax: z.int(), net: z.int() })),
    total: z.int(),
    tax: z.int(),
    currency: currencyCode,
  })
  .meta({ id: "Receipt" });
export type Receipt = z.infer<typeof receiptSchema>;

/**
 * A refund that went through, as its buyer reads it (E4): its own number from the payment
 * account's sequence, the receipt it refunds, the tickets whose money it returned and their tax
 * reversed per rate. Amounts are positive: what went back.
 */
export const refundReceiptSchema = z
  .object({
    id: uuid,
    number: z
      .int()
      .optional()
      .describe("From the payment account's gapless sequence; absent when the order has none."),
    refunds: z.int().optional().describe("The number of the order's receipt it refunds."),
    issuedAt: utcInstant.describe("When it went through."),
    lines: z
      .array(
        z.object({
          description: z.string(),
          session: z
            .string()
            .optional()
            .describe("The session's title, for a ticket of a session."),
          quantity: z.int(),
          price: z.int(),
          total: z.int(),
          taxRate: z.number(),
        }),
      )
      .describe(
        "The tickets whose money it returned; none for a part refund made in the provider's dashboard.",
      ),
    taxes: z
      .array(z.object({ rate: z.number(), gross: z.int(), tax: z.int(), net: z.int() }))
      .describe("The tax of its tickets reversed, per rate."),
    amount: z.int().describe("What went back, in minor units."),
    tax: z.int(),
    currency: currencyCode,
  })
  .meta({ id: "RefundReceipt" });
export type RefundReceipt = z.infer<typeof refundReceiptSchema>;

/**
 * The "Save to app" button of an order or ticket page (G3): what opens the event's installed app on
 * the page's link, per platform. Absent when the event's app has no URL scheme.
 */
export const saveToAppSchema = z
  .object({
    ios: z
      .string()
      .optional()
      .describe(
        "`{scheme}://order/{token}` or `{scheme}://ticket/{token}`: the app's custom URL scheme. Present when the app has an iOS bundle id.",
      ),
    android: z
      .string()
      .optional()
      .describe(
        "An `intent://` address pinned to the app's package, so no other app that registers the scheme receives the token; Chrome goes to the app's Play listing (no referrer) or back to this page when it is not installed. Present when the app has an Android application id.",
      ),
  })
  .meta({ id: "SaveToApp" });
export type SaveToApp = z.infer<typeof saveToAppSchema>;

/** `GET /v1/events/{id}/orders/{token}`: the order page. */
export const orderViewSchema = z
  .object({
    id: uuid,
    eventId: uuid,
    code: orderCode,
    state: z.enum(ORDER_STATES),
    paymentStatus: z.enum(ORDER_PAYMENT_STATUSES),
    test: z.boolean(),
    email: z.string().optional(),
    name: z.string().optional(),
    locale: z.string().optional(),
    answers: z.record(z.string(), z.unknown()),
    currency: currencyCode,
    total: z.int(),
    discountCode: z
      .string()
      .optional()
      .describe("The code some of its tickets took; absent when none did."),
    heldUntil: utcInstant.optional(),
    createdAt: utcInstant,
    paidAt: utcInstant.optional(),
    canPay: z.boolean().describe("Held, not lapsed, and fewer than 3 payment starts used."),
    settling: z
      .boolean()
      .describe(
        "A checkout of the order is open or completing: the return page polls while it is.",
      ),
    lines: z.array(orderLineSchema),
    tickets: z.array(ticketViewSchema).describe("Empty until the order is paid."),
    sessions: z.array(orderSessionSchema),
    receipt: receiptSchema
      .optional()
      .describe("Once paid; kept by an order cancelled after it was paid."),
    refunds: z
      .array(refundReceiptSchema)
      .optional()
      .describe(
        "The refunds of its money that went through, oldest first, each with its own receipt; absent when there is none. Money refunded automatically (a payment that came too late or twice) is not among them.",
      ),
    saveToApp: saveToAppSchema.optional(),
    savedInApp: z
      .boolean()
      .optional()
      .describe(
        "On the order's page: an app install holds the order (the install whose checkout made it, or one that claimed its link), so its tickets are in that app once it is paid.",
      ),
  })
  .meta({ id: "OrderView" });
export type OrderView = z.infer<typeof orderViewSchema>;

/** A pass's bookings, on its ticket page. */
export const passBookingsSchema = passUsesSchema
  .extend({
    allowOverlap: z.boolean().describe("Whether its bookings may overlap."),
    closesBefore: z
      .int()
      .describe("Minutes before a session starts at which booking and cancelling it close."),
    bookings: z
      .array(ticketViewSchema)
      .describe(
        "Its bookings, cancelled ones too, by their sessions' start: each a ticket of its session with its own QR code.",
      ),
    sessions: z.array(orderSessionSchema).describe("The sessions of `bookings`."),
  })
  .meta({ id: "PassBookings" });
export type PassBookings = z.infer<typeof passBookingsSchema>;

/** `GET /v1/events/{id}/tickets/{token}`: one ticket's page. */
export const ticketPageSchema = z
  .object({
    eventId: uuid,
    capability: z.enum(["view", "manage"]),
    ticket: ticketViewSchema,
    personalized: z.boolean(),
    session: orderSessionSchema.optional(),
    pass: passBookingsSchema.optional().describe("A pass that books sessions: its bookings."),
    saveToApp: saveToAppSchema.optional(),
  })
  .meta({ id: "TicketPage" });
export type TicketPage = z.infer<typeof ticketPageSchema>;

/**
 * Whether a pass books a session now: `bookable`; `booked` (by this pass: `bookingId`);
 * `cancelled` (the session is); `closed` (booking closed `closesAt`); `notOpen` (it opens
 * `opensAt`); `noUsesLeft`; `overlaps` (another booking's session, `conflict`); `soldOut`.
 */
export const PASS_SESSION_STATES = [
  "bookable",
  "booked",
  "cancelled",
  "closed",
  "notOpen",
  "noUsesLeft",
  "overlaps",
  "soldOut",
] as const;
export type PassSessionState = (typeof PASS_SESSION_STATES)[number];

/** A booking a new one would overlap. */
export const bookingConflictSchema = z
  .object({
    bookingId: uuid,
    sessionId: uuid,
    title: z.string().optional().describe("The session's title, in the locale."),
    startsAt: utcInstant.optional(),
    endsAt: utcInstant.optional(),
  })
  .meta({ id: "BookingConflict" });
export type BookingConflict = z.infer<typeof bookingConflictSchema>;

/** A session a pass books, with whether it books it now. */
export const passSessionSchema = z
  .object({
    session: orderSessionSchema,
    state: z.enum(PASS_SESSION_STATES),
    ticketTypeId: uuid
      .optional()
      .describe("The type a booking would take: the first of the rules' the session sells."),
    bookingId: uuid.optional().describe("`booked`: the booking."),
    conflict: bookingConflictSchema.optional().describe("`overlaps`: the booking in the way."),
    opensAt: utcInstant.optional().describe("When booking opens, when it has not yet."),
    closesAt: utcInstant
      .optional()
      .describe("When booking closes; absent for a session without a start."),
  })
  .meta({ id: "PassSession" });
export type PassSession = z.infer<typeof passSessionSchema>;

/** `GET /v1/events/{id}/tickets/{token}/sessions`: what a pass books. */
export const passSessionsSchema = z
  .object({
    ticketId: uuid,
    uses: passUsesSchema,
    sessions: z
      .array(passSessionSchema)
      .describe(
        "The published sessions of the edition that sell one of the types it books and have not ended, by start.",
      ),
  })
  .meta({ id: "PassSessions" });
export type PassSessions = z.infer<typeof passSessionsSchema>;

/** `POST /v1/events/{id}/tickets/{token}/bookings`: book a session with a pass. */
export const passBookSchema = z
  .object({ sessionId: uuid.describe("The session to book.") })
  .meta({ id: "PassBook" });
export type PassBook = z.infer<typeof passBookSchema>;

/**
 * The test checkout of an edition (`GET /v1/editions/{id}/test-checkout`): the checkout page that
 * makes test orders, for staff. `key` is a MAC of the edition under the server's secret and the
 * version its ticket settings hold, so raising that version (`.../rotate`) revokes every address
 * given before.
 */
export const testCheckoutSchema = z
  .object({
    key: z.string().describe("What a test order sends as `testKey`."),
    url: z
      .string()
      .nullable()
      .describe(
        "The checkout page with `?test={key}`: `https://{host}/tickets?test=...` on the event's hostname, `{site}/tickets/{eventId}?test=...` on an install without hostnames; null when the install has no address for the website.",
      ),
  })
  .meta({ id: "TestCheckout" });
export type TestCheckout = z.infer<typeof testCheckoutSchema>;

// ---------------------------------------------------------------------------------------------
// Staff: an order and what hangs off it, as stored, and what staff change. Read with
// `orders:read`; the buyer endpoints answer the views above. None of it is in a feed, a snapshot or
// an MCP tool.

/** What the orders list's `state` filter takes: a stored state, or one derived from the money. */
export const ORDER_LIST_STATES = [
  ...ORDER_STATES,
  "refunded",
  "partlyRefunded",
  "disputed",
  "needsReview",
] as const;
export type OrderListState = (typeof ORDER_LIST_STATES)[number];

export const orderRecordSchema = z
  .object({
    id: uuid,
    eventId: uuid,
    editionId: uuid,
    code: orderCode,
    state: z.enum(ORDER_STATES),
    paymentStatus: z.enum(ORDER_PAYMENT_STATUSES),
    source: z.enum(ORDER_SOURCES),
    test: z.boolean(),
    email: z.string().optional().describe("Absent once anonymized, or never given."),
    name: z.string().optional(),
    locale: z.string().optional(),
    answers: z.record(z.string(), z.unknown()),
    consent: z.boolean().optional(),
    currency: currencyCode,
    total: z.int(),
    paid: z.int().describe("Confirmed payments, in minor units."),
    refunded: z.int().describe("Refunds that went through, in minor units."),
    refundable: z
      .int()
      .describe(
        "What can still be refunded: confirmed payments less refunds that went through or are under way.",
      ),
    heldUntil: utcInstant.optional(),
    paymentAccountId: uuid.optional(),
    receiptNumber: z.int().optional(),
    tokenVersion: z.int(),
    needsReview: z
      .boolean()
      .describe(
        "A part refund made in the provider's dashboard, or a dispute: staff look at it, then clear it.",
      ),
    dispute: z
      .string()
      .optional()
      .describe("The status of the order's latest dispute, as the provider names it."),
    tickets: z.int().describe("Its tickets that are valid."),
    createdAt: utcInstant,
    paidAt: utcInstant.optional(),
    anonymizedAt: utcInstant.optional().describe("When the buyer's and holders' data were erased."),
  })
  .meta({ id: "Order" });
export type OrderRecord = z.infer<typeof orderRecordSchema>;

export const ticketRecordSchema = z
  .object({
    id: uuid,
    orderId: uuid,
    lineId: uuid.optional().describe("The order's line it was sold with; absent for a booking."),
    editionId: uuid,
    ticketTypeId: uuid,
    name: z.string().describe("The type's name in the event's default locale."),
    sessionId: uuid.optional(),
    listPrice: z.int(),
    discount: z.int(),
    price: z.int(),
    tax: z.int(),
    taxRate: z.number(),
    codeId: uuid.optional().describe("The code it took."),
    bookedWith: uuid
      .optional()
      .describe("A booking: the pass ticket of the same order that booked it."),
    pass: passUsesSchema
      .optional()
      .describe("A pass that books sessions: its bookings are the tickets `bookedWith` it."),
    holderName: z.string().optional(),
    holderEmail: z.string().optional(),
    state: z.enum(TICKET_STATES),
    stockReleased: z.boolean(),
    refundId: uuid.optional().describe("The refund that returned its money, once one did."),
    test: z.boolean(),
    tokenVersion: z.int(),
    createdAt: utcInstant,
    cancelledAt: utcInstant.optional(),
  })
  .meta({ id: "Ticket" });
export type TicketRecord = z.infer<typeof ticketRecordSchema>;

export const orderPaymentRecordSchema = z
  .object({
    id: uuid,
    orderId: uuid,
    provider: z.enum(PAYMENT_TAKERS),
    amount: z.int(),
    currency: currencyCode,
    state: z.enum(PAYMENT_STATES),
    checkoutSessionId: z.string().optional(),
    paymentIntentId: z.string().optional(),
    chargeId: z.string().optional(),
    createdAt: utcInstant,
    confirmedAt: utcInstant.optional(),
  })
  .meta({ id: "OrderPayment" });

export const orderRefundRecordSchema = z
  .object({
    id: uuid,
    orderId: uuid,
    paymentId: uuid.optional(),
    amount: z.int(),
    currency: currencyCode,
    state: z.enum(REFUND_STATES),
    source: z.enum(REFUND_SOURCES),
    manual: z
      .boolean()
      .describe("Staff returned the money themselves and recorded it; the provider was not asked."),
    reason: z.string().optional(),
    ticketIds: z.array(uuid).describe("The tickets whose money it returns; empty for none."),
    providerRefundId: z.string().optional(),
    receiptNumber: z
      .int()
      .optional()
      .describe("From the payment account's sequence, when the order has a receipt."),
    createdAt: utcInstant,
  })
  .meta({ id: "OrderRefund" });
export type OrderRefundRecord = z.infer<typeof orderRefundRecordSchema>;

export const paymentAttemptRecordSchema = z
  .object({
    id: uuid,
    orderId: uuid,
    number: z.int().min(1).max(3),
    state: z.enum(ATTEMPT_STATES),
    checkoutSessionId: z.string().optional(),
    failureCode: z
      .string()
      .optional()
      .describe(
        "A `failed` start: the provider's error code, when it answered one (absent when it did not answer).",
      ),
    failureMessage: z
      .string()
      .optional()
      .describe(
        "A `failed` start: the provider's message, when it answered (neither is there when it did not answer).",
      ),
    createdAt: utcInstant,
  })
  .meta({ id: "PaymentAttempt" });

export const orderDisputeRecordSchema = z
  .object({
    id: uuid,
    orderId: uuid,
    disputeId: z.string().describe("The provider's id."),
    chargeId: z.string().optional(),
    amount: z.int(),
    currency: currencyCode,
    status: z
      .string()
      .describe(
        "As the provider names it: `needs_response`, `under_review`, `won`, `lost` and so on.",
      ),
    reason: z.string().optional(),
    createdAt: utcInstant,
    closedAt: utcInstant.optional(),
  })
  .meta({ id: "OrderDispute" });

export const ledgerEntrySchema = z
  .object({
    id: uuid,
    orderId: uuid,
    ticketId: uuid.optional(),
    kind: z.enum(LEDGER_KINDS),
    ticketTypeId: uuid.optional(),
    sessionId: uuid.optional(),
    amount: z.int().describe("Signed, tax included."),
    tax: z.int().describe("Signed."),
    taxRate: z.number().optional(),
    codeId: uuid.optional().describe("The code the ticket took."),
    discount: z.int().describe("Signed: what the code took off."),
    refundId: uuid.optional().describe("The refund a `refunded` row books."),
    currency: currencyCode,
    test: z.boolean(),
    createdAt: utcInstant,
  })
  .meta({ id: "LedgerEntry" });

export const orderAuditEntrySchema = z
  .object({
    id: z.string(),
    action: z.string().describe("`order.update_email`, `order.refund`, `ticket.cancel`, ..."),
    at: utcInstant,
    source: z.string(),
    userId: z.string().optional(),
    userName: z.string().optional(),
    summary: z.record(z.string(), z.unknown()),
  })
  .meta({ id: "OrderAuditEntry" });

/** `GET /v1/orders/{id}`: an order with everything that hangs off it. */
export const orderDetailSchema = z
  .object({
    order: orderRecordSchema,
    lines: z.array(orderLineSchema),
    tickets: z.array(ticketRecordSchema),
    sessions: z.array(orderSessionSchema),
    payments: z.array(orderPaymentRecordSchema),
    refunds: z.array(orderRefundRecordSchema),
    attempts: z.array(paymentAttemptRecordSchema),
    disputes: z.array(orderDisputeRecordSchema),
    ledger: z.array(ledgerEntrySchema),
    audit: z
      .array(orderAuditEntrySchema)
      .describe("Staff's and the system's actions, oldest first."),
  })
  .meta({ id: "OrderDetail" });
export type OrderDetail = z.infer<typeof orderDetailSchema>;

const releaseStock = z
  .boolean()
  .optional()
  .describe("Give the tickets' stock (and their codes' uses) back; true when absent.");

/**
 * `PATCH /v1/orders/{id}`: the buyer's address, the links given before, the confirmation mail. Any
 * of the three alone, at least one.
 */
export const orderEmailUpdateSchema = z
  .object({
    email: z
      .string()
      .max(254)
      .optional()
      .describe("The buyer's new address. Absent: the address stays."),
    revokeLinks: z
      .boolean()
      .optional()
      .describe(
        "Also revoke every link of the order given before (its page and each ticket's view and manage links), so the old address keeps none that works. Send the confirmation again with `resend` so the new address has the new ones.",
      ),
    resend: z
      .boolean()
      .optional()
      .describe(
        "Send the confirmation mail again, to the new address (else the order's). Only for a paid order.",
      ),
  })
  .meta({ id: "OrderEmailUpdate" });

export const orderCancelSchema = z.object({ releaseStock }).meta({ id: "OrderCancel" });

/** One line of an order staff make. */
export const staffOrderLineSchema = z
  .object({
    ticketTypeId: uuid,
    sessionId: uuid.optional().describe("For a `session`-scope type."),
    quantity: z.int().min(1).max(ORDER_TICKETS_MAX),
    price: z
      .int()
      .min(0)
      .optional()
      .describe("Per ticket, tax included, at any amount, 0 included; the catalog's when absent."),
    holders: z
      .array(z.string().max(HOLDER_NAME_MAX))
      .optional()
      .describe("The holders' names, one per ticket."),
  })
  .meta({ id: "StaffOrderLine" });

/** `POST /v1/orders`: an order staff make (D7): a comp, a guest, a sale at the box office. */
export const staffOrderCreateSchema = z
  .object({
    editionId: uuid,
    requestKey: basketId.describe(
      "Random, 22 to 64 characters: a repeat with the same key answers the order the first request made.",
    ),
    lines: z.array(staffOrderLineSchema).min(1).max(ORDER_LINES_MAX),
    email: z.string().max(254),
    name: z.string().trim().min(1).max(BUYER_NAME_MAX),
    locale: z.string().max(35).optional(),
    code: z.string().max(60).optional().describe("A code of the edition: its limits hold."),
    paid: z
      .boolean()
      .optional()
      .describe(
        "Whether the money is received (true when absent): the order is paid at once, its payment recorded as `manual`. False leaves an order above zero `pending`, its stock taken, until it is marked paid or cancelled. A zero total is paid at once.",
      ),
    test: z
      .boolean()
      .optional()
      .describe("A test order: the edition's test payment account, no stock, tickets flagged."),
    sendMail: z
      .boolean()
      .optional()
      .describe("Mail the confirmation once paid (true when absent)."),
  })
  .meta({ id: "StaffOrderCreate" });
export type StaffOrderCreate = z.infer<typeof staffOrderCreateSchema>;

/** `POST /v1/orders/{id}/refunds`: staff refund the whole order or chosen tickets (I1). */
export const refundCreateSchema = z
  .object({
    requestKey: z
      .string()
      .min(8)
      .max(100)
      .describe(
        "Random, generated once per refund the person means: a repeat with the same key answers the refund the first request made and refunds nothing again.",
      ),
    ticketIds: z
      .array(uuid)
      .min(1)
      .max(ORDER_TICKETS_MAX)
      .optional()
      .describe(
        "The tickets to refund; every ticket whose money was not refunded yet when absent.",
      ),
    manual: z
      .boolean()
      .optional()
      .describe(
        "The money was returned outside the provider (cash, a bank transfer, the provider's dashboard): record it, ask no one. False when absent: the provider refunds.",
      ),
    releaseStock,
    reason: z.string().trim().max(200).optional(),
  })
  .meta({ id: "RefundCreate" });
export type RefundCreate = z.infer<typeof refundCreateSchema>;

/** `POST /v1/orders/erase`: erase what an address's orders hold of their buyers and holders. */
export const orderEraseSchema = z.object({ email: z.string().max(254) }).meta({ id: "OrderErase" });

export const orderEraseResultSchema = z
  .object({ orders: z.int().describe("How many orders were anonymized.") })
  .meta({ id: "OrderEraseResult" });

/** `POST /v1/orders/remove-test`: the test orders of an edition, removed for good. */
export const testOrdersRemoveSchema = z
  .object({ editionId: uuid })
  .meta({ id: "TestOrdersRemove" });

export const testOrdersRemoveResultSchema = z
  .object({ removed: z.int() })
  .meta({ id: "TestOrdersRemoveResult" });

/** The longest subject and body of a mail to a session's holders. */
export const SESSION_MAIL_SUBJECT_MAX = 200;
export const SESSION_MAIL_BODY_MAX = 10_000;

/** `POST /v1/sessions/{id}/mail-holders`: staff mail the buyers of a session's tickets (G2). */
export const sessionMailSchema = z
  .object({
    subject: z.string().trim().min(1).max(SESSION_MAIL_SUBJECT_MAX),
    body: z.string().trim().min(1).max(SESSION_MAIL_BODY_MAX).describe("Plain text."),
  })
  .meta({ id: "SessionMail" });

export const sessionMailResultSchema = z
  .object({
    recipients: z.int().describe("How many addresses the mail goes to."),
  })
  .meta({ id: "SessionMailResult" });

/** One group of the sales report: tickets and money, from the ledger. */
export const salesRowSchema = z
  .object({
    sold: z.int().describe("Tickets sold."),
    cancelled: z.int().describe("Of them, cancelled."),
    valid: z.int().describe("`sold` less `cancelled`."),
    gross: z.int().describe("What the tickets sold were paid, tax included."),
    refunded: z.int().describe("What was refunded, tax included."),
    revenue: z.int().describe("`gross` less `refunded`."),
    tax: z.int().describe("The tax in `revenue`."),
  })
  .meta({ id: "SalesRow" });

export const salesReportSchema = z
  .object({
    editionId: uuid,
    currency: currencyCode.nullable(),
    timeZone: z.string().describe("The edition's: what `byDay`'s days are in."),
    total: salesRowSchema,
    byType: z.array(
      salesRowSchema.extend({
        ticketTypeId: uuid.nullable().describe("Null: refunds that name no ticket."),
        name: z.string().optional(),
      }),
    ),
    bySession: z.array(
      salesRowSchema.extend({
        sessionId: uuid.nullable().describe("Null: tickets of no session, and refunds of none."),
        label: z.string().optional(),
        startsAt: utcInstant.optional(),
      }),
    ),
    byDay: z.array(
      salesRowSchema.extend({ day: z.string().describe("`YYYY-MM-DD`: the day it was booked.") }),
    ),
    byTaxRate: z.array(
      salesRowSchema.extend({
        taxRate: z.number().nullable().describe("Null: refunds that name no ticket."),
      }),
    ),
  })
  .meta({ id: "SalesReport" });
export type SalesReport = z.infer<typeof salesReportSchema>;

/**
 * `POST /v1/devices/{id}/orders` (an order's token) and `POST /v1/devices/{id}/tickets` (a ticket's
 * view or manage token): a link an app install claims (G3).
 */
export const deviceClaimSchema = z
  .object({
    token: z
      .string()
      .max(128)
      .describe(
        "The link's token: `{orderId}.{mac}` for an order, `{ticketId}.v.{mac}` or `{ticketId}.m.{mac}` for a ticket.",
      ),
  })
  .meta({ id: "DeviceClaim" });
export type DeviceClaim = z.infer<typeof deviceClaimSchema>;

/** What a claim lets an install do with a ticket: show it, or also book sessions with a pass. */
export const DEVICE_CAPABILITIES = ["view", "manage"] as const;
export type DeviceCapability = (typeof DEVICE_CAPABILITIES)[number];

/**
 * A ticket an install claimed, as `GET /v1/devices/{id}/tickets` serves it: the ticket as its
 * buyer's pages show it (`TicketView`: `id`, `sessionId`, `state`, the QR code's `secret`, the
 * holder, a pass's uses), with what the app shows beside it. The app keeps each item whole, by
 * `id`.
 */
export const deviceTicketSchema = ticketViewSchema
  .extend({
    orderCode: orderCode.describe("The order's code, which the box office reads out."),
    capability: z
      .enum(DEVICE_CAPABILITIES)
      .describe(
        "`manage`: claimed with the order's link or the ticket's manage link; a pass books sessions through the install. `view`: claimed with a view link. A booking has its pass's.",
      ),
    personalized: z.boolean().describe("Whether the ticket's type names its holder."),
    session: orderSessionSchema
      .optional()
      .describe("The session the ticket is for: title, times and place in the locale asked for."),
    shareUrl: z
      .string()
      .optional()
      .describe(
        "The ticket's page on the website for its Share button: with the manage token when the claim manages a ticket that has something to manage, else the view token. Absent when the install knows no address for the website.",
      ),
    byEmail: z
      .literal(true)
      .optional()
      .describe(
        "Present when the install's verified address (`POST /v1/devices/{id}/email/verify`) brings the ticket's order: it shows while the order's buyer's address is that one, and the install cannot remove it alone (409 `order_from_email`); removing the address removes it.",
      ),
  })
  .meta({ id: "DeviceTicket" });
export type DeviceTicket = z.infer<typeof deviceTicketSchema>;

/** `GET /v1/devices/{id}/tickets`: every ticket the install may show now. */
export const deviceTicketsSchema = z
  .object({
    tickets: z
      .array(deviceTicketSchema)
      .describe(
        "By order, then the order's own order of tickets: a pass's bookings are items of their own, `bookedWith` the pass.",
      ),
  })
  .meta({ id: "DeviceTickets" });
export type DeviceTickets = z.infer<typeof deviceTicketsSchema>;

/** A claim's answer: the install's tickets, and which of them the claimed link opens. */
export const deviceClaimResultSchema = deviceTicketsSchema
  .extend({
    claimed: z
      .array(uuid)
      .describe(
        "The ids of the tickets the link opens that are served: the order's, or the ticket and a pass's bookings. Empty while the order is not paid: its tickets come once it is.",
      ),
  })
  .meta({ id: "DeviceClaimResult" });
export type DeviceClaimResult = z.infer<typeof deviceClaimResultSchema>;

/** `POST /v1/devices/{id}/claims`: the claim code of a checkout the app opened. */
export const deviceCodeClaimSchema = z
  .object({
    code: claimCode.describe(
      "The claim code the app opened the checkout with (`#claim=` of its address), 43 base64url characters.",
    ),
  })
  .meta({ id: "DeviceCodeClaim" });
export type DeviceCodeClaim = z.infer<typeof deviceCodeClaimSchema>;

/** `POST /v1/devices/{id}/email`: the address an install asks to verify. */
export const deviceEmailRequestSchema = z
  .object({
    email: z.string().max(254).describe("The address; compared trimmed and lowercased."),
    locale: z
      .string()
      .max(35)
      .optional()
      .describe("The language of the mail; the install's when absent."),
  })
  .meta({ id: "DeviceEmailRequest" });
export type DeviceEmailRequest = z.infer<typeof deviceEmailRequestSchema>;

/** A verification code mailed to an install's address: 6 digits. */
export const DEVICE_EMAIL_CODE = /^[0-9]{6}$/;

/** `POST /v1/devices/{id}/email/verify`: the code mailed to the address. */
export const deviceEmailVerifySchema = z
  .object({
    email: z.string().max(254).describe("The address the code was asked for."),
    code: z.string().regex(DEVICE_EMAIL_CODE).describe("The 6 digits of the mail."),
  })
  .meta({ id: "DeviceEmailVerify" });
export type DeviceEmailVerify = z.infer<typeof deviceEmailVerifySchema>;

/** `GET /v1/devices/{id}/email`: whether the install may verify an address, and the one it did. */
export const deviceEmailSchema = z
  .object({
    available: z
      .boolean()
      .describe(
        "Whether the install sends mail, so an address can be verified: hide the feature when false.",
      ),
    email: z
      .string()
      .nullable()
      .describe("The address the install verified, trimmed and lowercased; null when none."),
    verifiedAt: utcInstant.nullable().describe("When it was verified; null when none."),
    name: z
      .string()
      .nullable()
      .describe(
        "The buyer's name of the latest paid order of the event made with that address, for the checkout to fill in; null when none.",
      ),
  })
  .meta({ id: "DeviceEmail" });
export type DeviceEmail = z.infer<typeof deviceEmailSchema>;

/** Where a checkout opened with a claim code stands. */
export const CODE_CLAIM_STATES = ["waiting", "claimed", "ended"] as const;
export type CodeClaimState = (typeof CODE_CLAIM_STATES)[number];

/** A code's claim: `waiting` (ask again), `claimed` (with the tickets) or `ended` (stop asking). */
export const deviceCodeClaimResultSchema = z
  .object({
    state: z
      .enum(CODE_CLAIM_STATES)
      .describe(
        "`waiting`: no paid order holds the code yet (none made, held, or paying): ask again. `claimed`: its paid order is claimed for this install, as with the order's link; `tickets` and `claimed` are as `DeviceClaimResult`'s. `ended`: the order expired or was cancelled, the code was used by another install, or it is too old: stop asking.",
      ),
    tickets: z
      .array(deviceTicketSchema)
      .optional()
      .describe("With `claimed`: every ticket the install shows, as `DeviceTickets`."),
    claimed: z
      .array(uuid)
      .optional()
      .describe("With `claimed`: the ids of the order's tickets among them."),
  })
  .meta({ id: "DeviceCodeClaimResult" });
export type DeviceCodeClaimResult = z.infer<typeof deviceCodeClaimResultSchema>;
