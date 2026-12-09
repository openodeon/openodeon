/**
 * Buyers' orders and tickets, and the providers' webhooks (`@openodeon/core`'s `OrderService`).
 *
 * Public, with no session, for the checkout, order and ticket pages of the website (on an event's
 * domain under `/_/api`, `APP_API_PATHS`) and the apps' web views. Every route names the event
 * the page is of, and answers 404 for an order or ticket of another event. Each answers
 * `Cache-Control: private, no-store`, `Referrer-Policy: no-referrer` and
 * `X-Robots-Tag: noindex`, and no log line holds a token (`redactTokens`).
 *
 *   GET    /v1/events/{id}/orders/challenge            a proof-of-work challenge for a hold
 *   POST   /v1/events/{id}/orders                      take stock and hold it
 *   POST   /v1/events/{id}/orders/lookup               "find my orders": mails the links
 *   GET    /v1/events/{id}/orders/{token}              the order page
 *   PATCH  /v1/events/{id}/orders/{token}              answers and holders' names
 *   DELETE /v1/events/{id}/orders/{token}              gives a hold up
 *   POST   /v1/events/{id}/orders/{token}/pay          the buyer's details, and payment starts
 *   POST   /v1/events/{id}/orders/{token}/confirm      the return page: settles the checkout
 *   GET    /v1/events/{id}/orders/{token}/calendar     one session as an .ics file
 *   GET    /v1/events/{id}/tickets/{token}             one ticket's page
 *   PATCH  /v1/events/{id}/tickets/{token}             its holder's name (manage token)
 *   GET    /v1/events/{id}/tickets/{token}/sessions    what a pass books (manage token)
 *   POST   /v1/events/{id}/tickets/{token}/bookings    book a session with a pass
 *   DELETE /v1/events/{id}/tickets/{token}/bookings/{bookingId}   cancel a booking
 *
 * The provider's, on the API host:
 *
 *   POST   /v1/webhooks/stripe/{accountId}             a payment account's Stripe events
 *   POST   /v1/webhooks/stripe-app                     the events of the install's Stripe App
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  formChallengeSchema,
  handleStripeAppWebhook,
  handleStripeWebhook,
  ServiceError,
} from "@openodeon/core";
import {
  heldOrderSchema,
  orderCreateSchema,
  orderLookupSchema,
  orderPayResultSchema,
  orderPaySchema,
  orderUpdateSchema,
  orderViewSchema,
  passBookSchema,
  passSessionsSchema,
  ticketPageSchema,
  ticketUpdateSchema,
} from "@openodeon/schema";
import type { Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { clientAddress } from "../client-address.ts";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors, fail } from "./errors.ts";

/** The largest body of a hold. */
export const ORDER_BODY_MAX = 32 * 1024;

const eventParam = z.object({ id: z.string().openapi({ description: "The event's id" }) });
const orderParams = z.object({
  id: z.string().openapi({ description: "The event's id" }),
  token: z.string().openapi({ description: "The order's access token, `{orderId}.{mac}`" }),
});
const ticketParams = z.object({
  id: z.string().openapi({ description: "The event's id" }),
  token: z.string().openapi({
    description: "A ticket's token: `{ticketId}.v.{mac}` (view) or `{ticketId}.m.{mac}` (manage)",
  }),
});
const localeQuery = z.object({
  locale: z.string().optional().describe("The locale of names; the order's when absent."),
});

const json = <T extends z.ZodType>(s: T, description: string) => ({
  description,
  content: { "application/json": { schema: s } },
});
const body = <T extends z.ZodType>(s: T) => ({
  required: true,
  content: { "application/json": { schema: s } },
});

const PRIVATE = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-robots-tag": "noindex",
};

/** `fn`'s answer; a refusal with `retryAfter` also sets `Retry-After`. */
async function retrying<T>(c: Context, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof ServiceError && typeof err.details.retryAfter === "number") {
      c.header("retry-after", String(err.details.retryAfter));
    }
    throw err;
  }
}

const HOLD_DOC = `Public. Takes stock and holds it for 10 minutes. Checked in this order: the event (404 \`event_not_found\`, 503 \`organization_suspended\`); a repeated \`basketId\` answers the order the first request made, taking nothing again (201); the body is at most 32 KB (413); the sender's rate limit, 60 holds per event and address prefix (/24, /48) in 10 minutes (429 \`rate_limited\`, \`Retry-After\`); the proof of work (422 \`challenge_invalid\`); then, bounded by admission control (429 \`sales_busy\`, \`Retry-After\`: try again), the catalog: 403 \`product_disabled\`; 409 \`sales_closed\`; a test order (\`test: true\`) needs the edition's test key as \`testKey\` (403 \`test_key_required\`, \`test_key_invalid\`) and a test payment account (409 \`test_mode_unavailable\`); \`code\` must take effect now (422 \`code_invalid\` on \`code\`, whatever the reason); per line (\`index\`): 422 \`ticket_type_unavailable\`, \`quantity_below_minimum\` (\`min\`), \`quantity_above_maximum\` (\`max\`), 409 \`not_on_sale\`, \`sale_ended\`, \`session_cancelled\`; 400 \`invalid_body\` for a session missing or given where the scope says otherwise, or a type and session twice; 422 \`code_required\` for a hidden type, or one that needs a code, without a code that covers it; 429 \`too_many_held\` when the sender's address prefix would hold more than 40 unpaid tickets of the event; then stock. A line with none left is left out of the order and listed in \`missing\` (\`available: 0\`). A line with fewer left than asked is never cut short: the request is refused with 409 \`stock_short\` and \`lines: [{ index, available }]\` for every line, and the buyer asks again with what they choose. Nothing left of any line: 409 \`sold_out\` with \`lines\`. Then the code, under its lock: the tickets of hidden and code-only types take it first and must all fit (409 \`code_limit\` with \`index\` and \`available\`: the lower of its \`maxPerOrder\` and its uses left), then the tickets it covers and makes cheaper, in line order, while that limit lasts; a line some of whose tickets took it answers as two lines. No use left at all: 422 \`code_invalid\`. 422 \`total_below_minimum\` for a total above zero under the provider's smallest charge. \`replaceOrderToken\` (the buyer's own held order) gives that order's stock and its code's uses back in the same transaction, so holding again with \`replaceOrderToken\` is how a buyer adds, changes or removes the code of a held order, a single-use code carrying over; a token that opens no held order of the event is ignored. A test order takes no stock and no use of a code, and pays with the edition's test payment account.`;

export function orderRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "orders">) {
  // Every answer of a buyer's route is private and unindexed, an error's too.
  for (const path of ["/events/:id/orders", "/events/:id/orders/*", "/events/:id/tickets/*"]) {
    app.use(path, async (c, next) => {
      await next();
      for (const [k, v] of Object.entries(PRIVATE)) c.res.headers.set(k, v);
    });
  }
  app.post(
    "/events/:id/orders",
    bodyLimit({ maxSize: ORDER_BODY_MAX, onError: (c) => fail(c, 413, "payload_too_large") }),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/events/{id}/orders/challenge",
      operationId: "events.orderChallenge",
      tags: ["orders"],
      summary: "A proof-of-work challenge for holding tickets",
      description:
        "Public. Find `n` such that sha256(`{challenge}:{n}`) starts with `bits` zero bits, and send `{challenge}:{n}` as `pow` with the hold. A challenge is good for 20 minutes and makes one order. `bits` is 16 on an install's default, more while the event has many live holds and few of its recent holds were paid. 404 `event_not_found`; 503 `organization_suspended`.",
      ...access.public,
      request: { params: eventParam },
      responses: { 200: json(formChallengeSchema, "The challenge"), ...errors(404, 503) },
    }),
    async (c) => c.json(await deps.orders.challenge(c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/events/{id}/orders/lookup",
      operationId: "events.lookupOrders",
      tags: ["orders"],
      summary: "Find my orders: mail an address the links of its orders",
      description:
        "Public. Always 202 with nothing in the body, whether or not the address holds an order of the event: when it does, a mail lists the links of its paid and pending orders (at most 20). 3 per event and address and 20 per address prefix (/24, /48) in an hour, shared by every server (429 `rate_limited`, `Retry-After`). 400 `invalid_body` (`email`) for something that is not an address.",
      ...access.public,
      request: { params: eventParam, body: body(orderLookupSchema) },
      responses: {
        202: { description: "Accepted, whatever the address" },
        ...errors(400, 404, 429, 503),
      },
    }),
    async (c) => {
      await retrying(c, () =>
        deps.orders.lookup(c.req.valid("param").id, c.req.valid("json"), {
          address: clientAddress(c),
        }),
      );
      return c.body(null, 202);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/events/{id}/orders",
      operationId: "events.createOrder",
      tags: ["orders"],
      summary: "Hold tickets: take stock and make a held order",
      description: HOLD_DOC,
      ...access.public,
      request: { params: eventParam, body: body(orderCreateSchema) },
      responses: {
        201: json(heldOrderSchema, "The held order"),
        ...errors(400, 403, 404, 409, 413, 422, 429, 503),
      },
    }),
    async (c) =>
      c.json(
        await retrying(c, () =>
          deps.orders.create(c.req.valid("param").id, c.req.valid("json"), {
            address: clientAddress(c),
          }),
        ),
        201,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/events/{id}/orders/{token}",
      operationId: "events.getOrder",
      tags: ["orders"],
      summary: "An order's page",
      description:
        "Public, with the order's token. The order, its lines, and once paid its tickets (each with its QR code's text, `secret`, while valid, and its view, manage and share tokens) and its receipt; the sessions its tickets are for. 404 `order_not_found` for a token that opens no order of the event; 503 `organization_suspended`.",
      ...access.public,
      request: { params: orderParams, query: localeQuery },
      responses: { 200: json(orderViewSchema, "The order"), ...errors(404, 503) },
    }),
    async (c) => {
      const p = c.req.valid("param");
      return c.json(await deps.orders.read(p.id, p.token, c.req.valid("query").locale), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/events/{id}/orders/{token}",
      operationId: "events.updateOrder",
      tags: ["orders"],
      summary: "Edit an order's answers and its tickets' holders",
      description:
        "Public, with the order's token, while it is held, pending or paid (else 409 `order_not_editable`). `answers` replaces the answers to the edition's questions (422 `invalid_details` with `fields`); `holders` names tickets of the order (400 `invalid_body` for one that is not, or is cancelled). Answers the order.",
      ...access.public,
      request: { params: orderParams, body: body(orderUpdateSchema) },
      responses: { 200: json(orderViewSchema, "The order"), ...errors(400, 404, 409, 422, 503) },
    }),
    async (c) => {
      const p = c.req.valid("param");
      return c.json(await deps.orders.update(p.id, p.token, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/events/{id}/orders/{token}",
      operationId: "events.releaseOrder",
      tags: ["orders"],
      summary: "Give a hold up",
      description:
        "Public, with the order's token. A held order expires at once and its stock goes back; any other is left as it is. 409 `payment_started` once a payment started: the hold then lapses with its checkout.",
      ...access.public,
      request: { params: orderParams },
      responses: { 204: { description: "Released" }, ...errors(404, 409, 429, 503) },
    }),
    async (c) => {
      const p = c.req.valid("param");
      await retrying(c, () => deps.orders.release(p.id, p.token));
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/events/{id}/orders/{token}/pay",
      operationId: "events.payOrder",
      tags: ["orders"],
      summary: "Give the buyer's details and start paying",
      description:
        "Public, with the order's token. Saves the email, name, answers (422 `invalid_details` with `fields`, `code` as a form's), holders' names (each ticket of a personalized line: `required` on the line's id) and the acceptance of the terms, then: a free order is paid at once (`state: paid`, no `url`); otherwise the hold is extended 30 minutes and `url` is the provider's checkout page to send the buyer to, which returns to the order page (`?source=app` for an app's order) or, cancelled, to the checkout page. A checkout of the order still open is expired first, so going back never pays twice. 409 `order_not_held`, `hold_expired`, `session_cancelled` (a session of the order was cancelled since the hold), `payment_attempts_exhausted` (3 starts), `payment_starting` (another start runs), `payment_account_not_connected`, `order_pages_unavailable` (the install has no address for the website); 502 `payment_provider_unavailable`. An order paid or pending already answers its state.",
      ...access.public,
      request: { params: orderParams, body: body(orderPaySchema) },
      responses: {
        200: json(orderPayResultSchema, "Where payment stands"),
        ...errors(400, 404, 409, 422, 429, 502, 503),
      },
    }),
    async (c) => {
      const p = c.req.valid("param");
      return c.json(
        await retrying(c, () => deps.orders.pay(p.id, p.token, c.req.valid("json"))),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/events/{id}/orders/{token}/confirm",
      operationId: "events.confirmOrder",
      tags: ["orders"],
      summary: "Settle the order's checkout on return from the provider",
      description:
        "Public, with the order's token: what the order page calls when the buyer comes back from the provider. Settles the order's own latest checkout as the webhook would, fetching it from the provider (never a session a request names), then answers the order. While `settling` is true the page polls this again briefly.",
      ...access.public,
      request: { params: orderParams, query: localeQuery },
      responses: { 200: json(orderViewSchema, "The order"), ...errors(404, 429, 503) },
    }),
    async (c) => {
      const p = c.req.valid("param");
      return c.json(
        await retrying(c, () => deps.orders.confirm(p.id, p.token, c.req.valid("query").locale)),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/events/{id}/orders/{token}/calendar",
      operationId: "events.orderCalendar",
      tags: ["orders"],
      summary: "A session of the order as an .ics file",
      description:
        "Public, with the order's token. `session` must be a session one of the order's lines is for (else 404 `order_not_found`).",
      ...access.public,
      request: {
        params: orderParams,
        query: z.object({ session: z.string().describe("The session (uuid).") }),
      },
      responses: {
        200: { description: "The file", content: { "text/calendar": { schema: z.string() } } },
        ...errors(404, 503),
      },
    }),
    (async (c: Context<V1Env>) => {
      const file = await deps.orders.calendar(
        c.req.param("id")!,
        c.req.param("token")!,
        c.req.query("session") ?? "",
      );
      return c.body(file.ics, 200, {
        "content-type": "text/calendar; charset=utf-8",
        "content-disposition": `attachment; filename="${file.name}"`,
      });
    }) as never,
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/events/{id}/tickets/{token}",
      operationId: "events.getTicket",
      tags: ["orders"],
      summary: "One ticket's page",
      description:
        "Public, with a ticket's view or manage token. The ticket alone, with its QR code's text while its order is paid and it is valid; never the receipt or the order's other tickets. A manage token also answers `manageToken`. A pass that books sessions also answers `pass`: its uses and its bookings, each a ticket of its session with its QR code. 404 `order_not_found` for a token that opens no ticket of the event.",
      ...access.public,
      request: { params: ticketParams, query: localeQuery },
      responses: { 200: json(ticketPageSchema, "The ticket"), ...errors(404, 503) },
    }),
    async (c) => {
      const p = c.req.valid("param");
      return c.json(await deps.orders.readTicket(p.id, p.token, c.req.valid("query").locale), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/events/{id}/tickets/{token}",
      operationId: "events.updateTicket",
      tags: ["orders"],
      summary: "Name a ticket's holder",
      description:
        "Public, with a ticket's manage token (403 `manage_token_required` with a view token). A personalized ticket needs a name (422 `invalid_details`). 409 `ticket_cancelled`.",
      ...access.public,
      request: { params: ticketParams, body: body(ticketUpdateSchema) },
      responses: {
        200: json(ticketPageSchema, "The ticket"),
        ...errors(400, 403, 404, 409, 422, 503),
      },
    }),
    async (c) => {
      const p = c.req.valid("param");
      return c.json(await deps.orders.updateTicket(p.id, p.token, c.req.valid("json")), 200);
    },
  );

  const BOOKING_DOC =
    "With the pass's manage token (403 `manage_token_required` with a view token), through the pass's event (404 `order_not_found` otherwise). 30 bookings and cancellations per pass and 120 per event and address prefix (/24, /48) in 10 minutes, in each process's memory (429 `rate_limited`, `Retry-After`); admission control as for a hold (429 `sales_busy`, `Retry-After`).";

  app.openapi(
    createRoute({
      method: "get",
      path: "/events/{id}/tickets/{token}/sessions",
      operationId: "events.passSessions",
      tags: ["orders"],
      summary: "What a pass books",
      description: `Public, with a pass's manage token: the pass's uses, and each published session of its edition that sells one of the types it books and has not ended, by start, with \`state\`: \`bookable\` (and the \`ticketTypeId\` a booking takes), \`booked\` (\`bookingId\`), \`cancelled\`, \`closed\` (booking closed at \`closesAt\`), \`notOpen\` (opens \`opensAt\`), \`noUsesLeft\`, \`overlaps\` (\`conflict\`: the booking whose session it overlaps) or \`soldOut\`. 409 \`not_a_pass\` for a ticket whose type books nothing, \`ticket_cancelled\`, \`ticket_blocked\`. 403 \`manage_token_required\`; 404 \`order_not_found\`; 503 \`organization_suspended\`.`,
      ...access.public,
      request: { params: ticketParams, query: localeQuery },
      responses: {
        200: json(passSessionsSchema, "What the pass books"),
        ...errors(403, 404, 409, 503),
      },
    }),
    async (c) => {
      const p = c.req.valid("param");
      return c.json(
        await deps.orders.passSessions(p.id, p.token, c.req.valid("query").locale),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/events/{id}/tickets/{token}/bookings",
      operationId: "events.bookSession",
      tags: ["orders"],
      summary: "Book a session with a pass",
      description: `Public. ${BOOKING_DOC} The booking is a ticket of the session, of the pass's order, free, with its own QR code and no receipt number; it takes stock from every pool its type draws from for the session, the first of the types the pass books that the session sells with room. Answers the pass's page with the booking among \`pass.bookings\`. Refusals: 409 \`not_a_pass\`, \`ticket_cancelled\`, \`ticket_blocked\`, \`order_not_paid\`; 403 \`product_disabled\` while the event lacks \`tickets\`; 422 \`session_not_bookable\` (the session sells none of the types it books); 409 \`session_cancelled\`, \`already_booked\` (\`bookingId\`), \`booking_closed\` (\`closesAt\`), \`booking_not_open\` (\`opensAt\`), \`no_uses_left\`, \`booking_overlap\` (\`conflict\`: \`{ bookingId, sessionId, title?, startsAt?, endsAt? }\`), \`sold_out\`. 503 \`organization_suspended\`.`,
      ...access.public,
      request: { params: ticketParams, query: localeQuery, body: body(passBookSchema) },
      responses: {
        201: json(ticketPageSchema, "The pass, with its bookings"),
        ...errors(400, 403, 404, 409, 422, 429, 503),
      },
    }),
    async (c) => {
      const p = c.req.valid("param");
      return c.json(
        await retrying(c, () =>
          deps.orders.book(
            p.id,
            p.token,
            c.req.valid("json"),
            { address: clientAddress(c) },
            c.req.valid("query").locale,
          ),
        ),
        201,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/events/{id}/tickets/{token}/bookings/{bookingId}",
      operationId: "events.cancelBooking",
      tags: ["orders"],
      summary: "Cancel a booking of a pass",
      description: `Public. ${BOOKING_DOC} The booking is cancelled (its QR code revoked) and its seat and the pass's use go back, once. It works while the event lacks \`tickets\`. Answers the pass's page. 404 \`booking_not_found\` for no booking of this pass; 409 \`ticket_cancelled\`, \`ticket_blocked\`, \`booking_checked_in\`, \`booking_closed\` (\`closesAt\`). 503 \`organization_suspended\`.`,
      ...access.public,
      request: {
        params: ticketParams.extend({
          bookingId: z.string().openapi({ description: "The booking's ticket id" }),
        }),
        query: localeQuery,
      },
      responses: {
        200: json(ticketPageSchema, "The pass, with its bookings"),
        ...errors(403, 404, 409, 429, 503),
      },
    }),
    async (c) => {
      const p = c.req.valid("param");
      return c.json(
        await retrying(c, () =>
          deps.orders.cancelBooking(
            p.id,
            p.token,
            p.bookingId,
            { address: clientAddress(c) },
            c.req.valid("query").locale,
          ),
        ),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/webhooks/stripe/{accountId}",
      operationId: "webhooks.stripe",
      tags: ["payment-accounts"],
      summary: "Receive a payment account's Stripe events",
      description:
        "Stripe's, signed with the account's webhook signing secret (`Stripe-Signature`, within five minutes). The body is a trigger: what it names is fetched from Stripe before anything changes, and an event that names no order of this account is answered 200 without a call to Stripe. Handled event ids are kept, so a repeat is answered at once. Works while the organization is suspended. 400 `invalid_signature`; 404 `not_found` for no such account.",
      ...access.public,
      request: {
        params: z.object({
          accountId: z.string().openapi({ description: "The payment account's id" }),
        }),
      },
      responses: {
        200: json(z.object({ received: z.literal(true) }), "Handled"),
        ...errors(400, 404),
      },
    }),
    async (c) => {
      const raw = await c.req.text();
      const answer = await handleStripeWebhook(
        deps.orders.payments,
        c.req.valid("param").accountId,
        raw,
        c.req.raw.headers,
      );
      if (answer.status !== 200) {
        throw new ServiceError(answer.code ?? "invalid_signature", answer.status);
      }
      return c.json({ received: true as const }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/webhooks/stripe-app",
      operationId: "webhooks.stripeApp",
      tags: ["payment-accounts"],
      summary: "Receive the events of the install's Stripe App",
      description:
        "Stripe's, from the operator's webhook endpoint that listens to the accounts the install's Stripe App is installed on, signed with that endpoint's signing secret of either mode (`Stripe-Signature`, within five minutes). An event goes to each payment account of its mode connected to the Stripe account it names, and is handled there as an account's own webhook handles it. `account.application.deauthorized` and `apps.install.deleted` (the organizer uninstalled the app) remove those accounts' credentials: they are no longer connected. An event of a Stripe account no payment account is connected to is answered 200. Works while the organization is suspended. 400 `invalid_signature`; 404 `not_found` when the install has no Stripe App.",
      ...access.public,
      responses: {
        200: json(z.object({ received: z.literal(true) }), "Handled"),
        ...errors(400, 404),
      },
    }),
    async (c) => {
      const answer = await handleStripeAppWebhook(
        deps.orders.payments,
        await c.req.text(),
        c.req.raw.headers,
      );
      if (answer.status !== 200) {
        throw new ServiceError(answer.code ?? "invalid_signature", answer.status);
      }
      return c.json({ received: true as const }, 200);
    },
  );
}
