/**
 * My tickets in the event's app (G3): what an install claimed with a buyer's links, and the
 * bookings of a claimed pass (`@openodeon/core`'s `DeviceTicketService`). Authenticated as every
 * install's call (`devices.ts`). Every answer is `Cache-Control: private, no-store` and
 * `Referrer-Policy: no-referrer`; a token is in a body only, and nothing logs one.
 *
 *   POST   /v1/devices/{id}/claims                                   claim an order with a checkout's claim code
 *   POST   /v1/devices/{id}/orders                                   claim an order with its link
 *   DELETE /v1/devices/{id}/orders/{orderId}                         drop an order's claim
 *   POST   /v1/devices/{id}/tickets                                  claim a ticket with its link
 *   GET    /v1/devices/{id}/tickets                                  every ticket claimed
 *   DELETE /v1/devices/{id}/tickets/{ticketId}                       remove a ticket
 *   GET    /v1/devices/{id}/tickets/{ticketId}/sessions              what a claimed pass books
 *   POST   /v1/devices/{id}/tickets/{ticketId}/bookings              book with a claimed pass
 *   DELETE /v1/devices/{id}/tickets/{ticketId}/bookings/{bookingId}  cancel its booking
 *   GET    /v1/devices/{id}/email                                    the install's verified address
 *   POST   /v1/devices/{id}/email                                    mail a code to an address
 *   POST   /v1/devices/{id}/email/verify                             link the address with its code
 *   DELETE /v1/devices/{id}/email                                    remove the address
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { ServiceError, type DeviceAuth } from "@openodeon/core";
import {
  deviceClaimResultSchema,
  deviceClaimSchema,
  deviceCodeClaimResultSchema,
  deviceCodeClaimSchema,
  deviceEmailRequestSchema,
  deviceEmailSchema,
  deviceEmailVerifySchema,
  deviceTicketsSchema,
  passBookSchema,
  passSessionsSchema,
} from "@openodeon/schema";
import type { Context } from "hono";
import { clientAddress } from "../client-address.ts";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";

const idParam = z.object({ id: z.string() });
const ticketParam = idParam.extend({
  ticketId: z.string().openapi({ description: "A ticket the install shows (uuid)" }),
});
const localeQuery = z.object({
  locale: z
    .string()
    .optional()
    .describe(
      "The locale of names and sessions; the install's (`PATCH …/devices/{id}`) when absent.",
    ),
});
const json = <T extends z.ZodType>(schema: T, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const body = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

const AUTH =
  "Authenticated with the install's secret (`Authorization: Bearer <secret>`, 401 `device_unauthorized`), 120 calls per install in 10 minutes (429 `rate_limited`, `Retry-After`); 503 `organization_suspended`. Works while the event lacks the `tickets` product.";

const CLAIMED =
  "A claim keeps the version of the link it was made with: once staff revoke the order's or the ticket's links, the install is sent none of its tickets until it claims a new link. Tickets show once their order is paid; cancelled and blocked ones are served with their state and no QR code. Several installs may claim the same link.";

const BOOKING = `Through the install's live claim of the pass with \`manage\` (an order link or the pass's manage link): 404 \`claim_not_found\` when the install shows no such pass (a booking is not one), 403 \`manage_token_required\` for a view claim. Then as the pass's manage link books (\`POST /v1/events/{id}/tickets/{token}/bookings\`), with the same refusals and limits: 30 bookings and cancellations per pass and 120 per event and address prefix in 10 minutes (429 \`rate_limited\`), admission control (429 \`sales_busy\`).`;

const EMAIL = `An install may verify one address: a 6-digit code mailed to it, typed back in the app, links the address to the install, which then shows, at every read of its tickets, each ticket of the paid orders of its event made with that address (trimmed and lowercased; \`a+b@x\` is another address than \`a@x\`), not test orders, with \`manage\` and \`byEmail\`, beside what its links claimed. It follows the orders' current address: an order staff move to another address leaves, a later order with it comes, an anonymized or erased one leaves; revoking an order's links does not cut it off. It gives what "find my orders" gives: whoever reads the inbox.`;

const PRIVATE = { "cache-control": "private, no-store", "referrer-policy": "no-referrer" };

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

export function deviceTicketRoutes(
  app: OpenAPIHono<V1Env>,
  deps: Pick<Container, "deviceTickets" | "deviceEmail">,
) {
  const authed = (c: Context<V1Env>): DeviceAuth => c.get("device")!;
  // Every answer is private, an error's too.
  for (const path of [
    "/devices/:id/claims",
    "/devices/:id/orders",
    "/devices/:id/orders/*",
    "/devices/:id/tickets",
    "/devices/:id/tickets/*",
    "/devices/:id/email",
    "/devices/:id/email/*",
  ]) {
    app.use(path, async (c, next) => {
      await next();
      for (const [k, v] of Object.entries(PRIVATE)) c.res.headers.set(k, v);
    });
  }

  app.openapi(
    createRoute({
      method: "post",
      path: "/devices/{id}/orders",
      operationId: "devices.claimOrder",
      tags: ["devices"],
      summary: "Claim an order with its link",
      description: `The order's token (\`{orderId}.{mac}\`, from \`/app/order/{token}\` or the "Save to app" button) claims every ticket of the order for this install, with \`manage\`: a pass of it books sessions through the install. Claiming again changes nothing, or renews a claim whose link was revoked. 404 \`order_not_found\` for a token that opens no order of the install's event; 409 \`order_anonymized\` for an order whose buyer's data were erased. Answers the install's tickets and, in \`claimed\`, those of the order (none while it is not paid). ${CLAIMED} ${AUTH}`,
      ...access.device,
      request: { params: idParam, query: localeQuery, body: body(deviceClaimSchema) },
      responses: {
        200: json(deviceClaimResultSchema, "The install's tickets"),
        ...errors(400, 401, 404, 409, 429, 503),
      },
    }),
    async (c) =>
      c.json(
        await retrying(c, () =>
          deps.deviceTickets.claimOrder(
            authed(c),
            c.req.valid("json"),
            c.req.valid("query").locale,
          ),
        ),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/devices/{id}/claims",
      operationId: "devices.claimCode",
      tags: ["devices"],
      summary: "Claim the order of a checkout the app opened",
      description: `The claim code the app opened the checkout with (\`{ticketsUrl}?source=app#claim={code}\`, 43 base64url characters it made at random and keeps sealed), which the checkout sends with the order (\`claimCode\`). The app asks while the checkout is open and for a while after: \`waiting\` until a paid order of the install's event holds the code (none made yet, or held, or paying: nothing about the order shows before it is paid); then \`claimed\`: the order is claimed for this install exactly as with its link (\`POST /v1/devices/{id}/orders\`, every ticket with \`manage\`), with the install's \`tickets\` and the order's in \`claimed\`. A code claims once: the first install to claim it gets the order, any other \`ended\`; that install asking again is answered the tickets its claim shows now, the claim not renewed (links staff revoked stay revoked). \`ended\` also for an order that expired or was cancelled, whose buyer's data were erased, or made more than six hours ago and not claimed: stop asking. Counted apart from the install's other calls: 240 per install in 10 minutes (429 \`rate_limited\`, \`Retry-After\`). Authenticated with the install's secret (401 \`device_unauthorized\`); 503 \`organization_suspended\`. Works while the event lacks the \`tickets\` product.`,
      ...access.device,
      request: { params: idParam, query: localeQuery, body: body(deviceCodeClaimSchema) },
      responses: {
        200: json(deviceCodeClaimResultSchema, "Where the checkout stands"),
        ...errors(400, 401, 429, 503),
      },
    }),
    async (c) =>
      c.json(
        await retrying(c, () =>
          deps.deviceTickets.claimCode(authed(c), c.req.valid("json"), c.req.valid("query").locale),
        ),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/devices/{id}/orders/{orderId}",
      operationId: "devices.dropOrder",
      tags: ["devices"],
      summary: "Remove an order from the install",
      description: `Drops the install's claim of the order and of each of its tickets. 404 \`claim_not_found\` when it has none; 409 \`order_from_email\` for an order the install's verified address brings (removing the address removes it). ${AUTH}`,
      ...access.device,
      request: {
        params: idParam.extend({
          orderId: z.string().openapi({ description: "The order (uuid)" }),
        }),
      },
      responses: { 204: { description: "Removed" }, ...errors(401, 404, 409, 429, 503) },
    }),
    async (c) =>
      retrying(c, async () => {
        await deps.deviceTickets.dropOrder(authed(c), c.req.valid("param").orderId);
        return c.body(null, 204);
      }),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/devices/{id}/tickets",
      operationId: "devices.claimTicket",
      tags: ["devices"],
      summary: "Claim a ticket with its link",
      description: `A ticket's token (\`{ticketId}.v.{mac}\` or \`{ticketId}.m.{mac}\`, from \`/app/ticket/{token}\` or the "Save to app" button) claims that ticket for this install, with \`view\` or \`manage\` as the token's kind; a pass's bookings come with it. A manage link upgrades a view claim; a view link never lowers a manage claim whose link is still good. 404 \`order_not_found\` for a token that opens no ticket of the install's event; 409 \`order_anonymized\`. Answers the install's tickets and, in \`claimed\`, the ticket and its bookings. ${CLAIMED} ${AUTH}`,
      ...access.device,
      request: { params: idParam, query: localeQuery, body: body(deviceClaimSchema) },
      responses: {
        200: json(deviceClaimResultSchema, "The install's tickets"),
        ...errors(400, 401, 404, 409, 429, 503),
      },
    }),
    async (c) =>
      c.json(
        await retrying(c, () =>
          deps.deviceTickets.claimTicket(
            authed(c),
            c.req.valid("json"),
            c.req.valid("query").locale,
          ),
        ),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/devices/{id}/tickets",
      operationId: "devices.tickets",
      tags: ["devices"],
      summary: "Every ticket the install claimed",
      description: `Every ticket the install's claims show now, each as its buyer's pages show it, with its order's code, the claim's capability, its session and its share address; a pass's bookings are items of their own (\`bookedWith\`). The whole set: an app replaces what it keeps with it, and restores its tickets from it after losing its store. ${CLAIMED} ${AUTH}`,
      ...access.device,
      request: { params: idParam, query: localeQuery },
      responses: { 200: json(deviceTicketsSchema, "The tickets"), ...errors(401, 429, 503) },
    }),
    async (c) =>
      c.json(
        await retrying(c, () => deps.deviceTickets.list(authed(c), c.req.valid("query").locale)),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/devices/{id}/tickets/{ticketId}",
      operationId: "devices.dropTicket",
      tags: ["devices"],
      summary: "Remove a ticket from the install",
      description: `Drops the install's claim of the ticket. A ticket of a claimed order is removed alone: the order's claim becomes a \`manage\` claim of each of its other tickets. A pass goes with its bookings. 404 \`claim_not_found\` when the install shows no such ticket; 409 \`booking_of_pass\` for a booking, which shows while its pass does; 409 \`order_from_email\` for a ticket whose order the install's verified address brings. ${AUTH}`,
      ...access.device,
      request: { params: ticketParam },
      responses: { 204: { description: "Removed" }, ...errors(401, 404, 409, 429, 503) },
    }),
    async (c) =>
      retrying(c, async () => {
        await deps.deviceTickets.dropTicket(authed(c), c.req.valid("param").ticketId);
        return c.body(null, 204);
      }),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/devices/{id}/tickets/{ticketId}/sessions",
      operationId: "devices.passSessions",
      tags: ["devices"],
      summary: "What a claimed pass books",
      description: `As \`GET /v1/events/{id}/tickets/{token}/sessions\` answers for the pass's manage link: its uses and the sessions it books, each with its \`state\`. 404 \`claim_not_found\`; 403 \`manage_token_required\`; 409 \`not_a_pass\`, \`ticket_cancelled\`, \`ticket_blocked\`. ${AUTH}`,
      ...access.device,
      request: { params: ticketParam, query: localeQuery },
      responses: {
        200: json(passSessionsSchema, "What the pass books"),
        ...errors(401, 403, 404, 409, 429, 503),
      },
    }),
    async (c) => {
      const p = c.req.valid("param");
      return c.json(
        await retrying(c, () =>
          deps.deviceTickets.passSessions(authed(c), p.ticketId, c.req.valid("query").locale),
        ),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/devices/{id}/tickets/{ticketId}/bookings",
      operationId: "devices.bookSession",
      tags: ["devices"],
      summary: "Book a session with a claimed pass",
      description: `${BOOKING} Refusals: 409 \`not_a_pass\`, \`ticket_cancelled\`, \`ticket_blocked\`, \`order_not_paid\`; 403 \`product_disabled\` while the event lacks \`tickets\`; 422 \`session_not_bookable\`; 409 \`session_cancelled\`, \`already_booked\` (\`bookingId\`), \`booking_closed\` (\`closesAt\`), \`booking_not_open\` (\`opensAt\`), \`no_uses_left\`, \`booking_overlap\` (\`conflict\`), \`sold_out\`. Answers the install's tickets, the booking among them. ${AUTH}`,
      ...access.device,
      request: { params: ticketParam, query: localeQuery, body: body(passBookSchema) },
      responses: {
        201: json(deviceTicketsSchema, "The install's tickets"),
        ...errors(400, 401, 403, 404, 409, 422, 429, 503),
      },
    }),
    async (c) => {
      const p = c.req.valid("param");
      return c.json(
        await retrying(c, () =>
          deps.deviceTickets.book(
            authed(c),
            p.ticketId,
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
      path: "/devices/{id}/tickets/{ticketId}/bookings/{bookingId}",
      operationId: "devices.cancelBooking",
      tags: ["devices"],
      summary: "Cancel a booking of a claimed pass",
      description: `${BOOKING} The booking is cancelled (its QR code revoked) and its seat and the pass's use go back. Works while the event lacks \`tickets\`. 404 \`booking_not_found\`; 409 \`ticket_cancelled\`, \`ticket_blocked\`, \`booking_checked_in\`, \`booking_closed\` (\`closesAt\`). Answers the install's tickets. ${AUTH}`,
      ...access.device,
      request: {
        params: ticketParam.extend({
          bookingId: z.string().openapi({ description: "The booking's ticket id" }),
        }),
        query: localeQuery,
      },
      responses: {
        200: json(deviceTicketsSchema, "The install's tickets"),
        ...errors(401, 403, 404, 409, 429, 503),
      },
    }),
    async (c) => {
      const p = c.req.valid("param");
      return c.json(
        await retrying(c, () =>
          deps.deviceTickets.cancelBooking(
            authed(c),
            p.ticketId,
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
      method: "get",
      path: "/devices/{id}/email",
      operationId: "devices.email",
      tags: ["devices"],
      summary: "The install's verified address",
      description: `${EMAIL} Answers whether the install sends mail (\`available\`: hide the feature when false), the address it verified and when, and the buyer's name of the latest paid order of the event made with it, for the checkout to fill in (\`email\` and \`name\` in the checkout address's fragment). ${AUTH}`,
      ...access.device,
      request: { params: idParam },
      responses: { 200: json(deviceEmailSchema, "The address"), ...errors(401, 429, 503) },
    }),
    async (c) => c.json(await retrying(c, () => deps.deviceEmail.status(authed(c))), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/devices/{id}/email",
      operationId: "devices.requestEmailCode",
      tags: ["devices"],
      summary: "Mail a code to verify an address",
      description: `${EMAIL} Mails a 6-digit code to the address, in \`locale\` (else the install's), under the organization's mail identity; it is good for ten minutes, once, and 5 wrong tries end it. Always 202 with nothing in the body, whether or not the address holds an order. Asking again replaces the install's last code. 400 \`invalid_body\` (\`email\`) for something that is not an address; 409 \`mail_not_configured\` on an install that sends no mail; 429 \`rate_limited\` with \`Retry-After\`, shared by every server: 5 codes per install and 5 per address in an hour, 10 per address in a day, 20 per address prefix (/24, /48) in an hour; 502 \`mail_unavailable\` when the mail could not be sent (ask again). ${AUTH}`,
      ...access.device,
      request: { params: idParam, body: body(deviceEmailRequestSchema) },
      responses: { 202: { description: "Mailed" }, ...errors(400, 401, 409, 429, 502, 503) },
    }),
    async (c) =>
      retrying(c, async () => {
        await deps.deviceEmail.request(authed(c), c.req.valid("json"), {
          address: clientAddress(c),
        });
        return c.body(null, 202);
      }),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/devices/{id}/email/verify",
      operationId: "devices.verifyEmail",
      tags: ["devices"],
      summary: "Link an address to the install with its code",
      description: `${EMAIL} The code mailed to the address for this install links the address, replacing any other it had, and answers the install's tickets, the address's orders among them. 422 \`code_invalid\` for every refusal alike: a wrong code (it counts; the fifth wrong try ends the code), an expired or used one, one asked for another address or by another install, none asked; then ask for a new code. 10 wrong codes per address in a day, whatever the install (429 \`rate_limited\`, \`Retry-After\`). 400 \`invalid_body\` for an address or a code (6 digits) that is none. ${AUTH}`,
      ...access.device,
      request: { params: idParam, query: localeQuery, body: body(deviceEmailVerifySchema) },
      responses: {
        200: json(deviceTicketsSchema, "The install's tickets"),
        ...errors(400, 401, 422, 429, 503),
      },
    }),
    async (c) =>
      c.json(
        await retrying(c, () =>
          deps.deviceEmail.verify(authed(c), c.req.valid("json"), c.req.valid("query").locale),
        ),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/devices/{id}/email",
      operationId: "devices.removeEmail",
      tags: ["devices"],
      summary: "Remove the install's verified address",
      description: `Removes the address and any code waiting: the orders it brought leave the install at its next read of its tickets; what its links claimed stays. 204 whether or not it had one. ${AUTH}`,
      ...access.device,
      request: { params: idParam },
      responses: { 204: { description: "Removed" }, ...errors(401, 429, 503) },
    }),
    async (c) =>
      retrying(c, async () => {
        await deps.deviceEmail.unlink(authed(c));
        return c.body(null, 204);
      }),
  );
}
