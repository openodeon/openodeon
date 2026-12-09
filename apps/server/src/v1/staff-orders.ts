/**
 * Staff's orders (`@openodeon/core`'s `StaffOrderService` and `ReportService`): routes written by
 * hand, which no MCP tool reaches (K5). Every answer is `Cache-Control: private, no-store`.
 * The fixed paths are registered before `/orders/{id}`, so `export` is never taken for an id.
 *
 *   GET    /v1/orders                               the list, filtered and searched    orders:read
 *   POST   /v1/orders                               an order staff make (D7)           orders:issue
 *   GET    /v1/orders/export?edition=               the orders as CSV                  orders:read
 *   GET    /v1/orders/door-list?session=|edition=&day=&format=csv|html
 *                                                   the valid tickets, for the door    orders:read
 *   GET    /v1/orders/report?edition=               sales from the ledger              orders:read
 *   POST   /v1/orders/erase                         an address's buyers' data erased   orders:write
 *   POST   /v1/orders/remove-test                   an edition's test orders removed   orders:write
 *   GET    /v1/orders/{id}                          one order and all that hangs off   orders:read
 *   PATCH  /v1/orders/{id}                          the buyer's address                orders:write
 *   DELETE /v1/orders/{id}                          a test order, removed              orders:write
 *   POST   /v1/orders/{id}/resend                   the confirmation mail again        orders:write
 *   POST   /v1/orders/{id}/cancel                   cancel a pending or paid order     orders:write
 *   POST   /v1/orders/{id}/tickets/{ticketId}/cancel   cancel one ticket              orders:write
 *   POST   /v1/orders/{id}/mark-paid                money received outside             orders:issue
 *   POST   /v1/orders/{id}/unblock                  a dispute's tickets, once won      orders:write
 *   POST   /v1/orders/{id}/reviewed                 clears the review flag             orders:write
 *   POST   /v1/orders/{id}/refunds                  refund the order or tickets (I1)   orders:refund
 *   GET    /v1/sessions/{id}/mail-holders           how many addresses it would mail   orders:read
 *   POST   /v1/sessions/{id}/mail-holders           mail a session's buyers (G2)       orders:write
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  doorListHtml,
  listSchema,
  ORDERS_PAGE_DEFAULT,
  ORDERS_PAGE_MAX,
  ServiceError,
  SESSION_MAIL_LIMIT,
} from "@openodeon/core";
import { createI18n, msg } from "@openodeon/i18n";
import {
  ORDER_LIST_STATES,
  orderCancelSchema,
  orderDetailSchema,
  orderEmailUpdateSchema,
  orderEraseResultSchema,
  orderEraseSchema,
  orderRecordSchema,
  orderRefundRecordSchema,
  refundCreateSchema,
  salesReportSchema,
  sessionMailResultSchema,
  sessionMailSchema,
  staffOrderCreateSchema,
  testOrdersRemoveResultSchema,
  testOrdersRemoveSchema,
} from "@openodeon/schema";
import type { Context } from "hono";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";
import { limitBodies } from "./operations.ts";
import { callerOf } from "./org.ts";

const json = <T extends z.ZodType>(s: T, description: string) => ({
  description,
  content: { "application/json": { schema: s } },
});
const body = <T extends z.ZodType>(s: T) => ({
  required: true,
  content: { "application/json": { schema: s } },
});
const optionalBody = <T extends z.ZodType>(s: T) => ({
  required: false,
  content: { "application/json": { schema: s } },
});

const idParam = z.object({ id: z.string().openapi({ description: "The order's id" }) });
const editionQuery = z.object({ edition: z.string().describe("The edition (uuid).") });

const L = {
  holder: msg("admin.tickets.doorList.holder", "Name"),
  type: msg("admin.tickets.doorList.type", "Ticket"),
  order: msg("admin.tickets.doorList.order", "Order"),
  count: msg("admin.tickets.doorList.count", "{count, plural, one {# ticket} other {# tickets}}"),
};

/** Reads the JSON body of a route whose body is optional: `{}` when there is none. */
async function optionalJson(c: Context<V1Env>): Promise<unknown> {
  const text = await c.req.text();
  if (!text.trim()) return {};
  try {
    return JSON.parse(text);
  } catch {
    throw new ServiceError("invalid_body", 400);
  }
}

export function staffOrderRoutes(
  app: OpenAPIHono<V1Env>,
  deps: Pick<Container, "staffOrders" | "reports">,
) {
  limitBodies(app, "/orders");
  app.use("/orders", async (c, next) => {
    await next();
    c.res.headers.set("cache-control", "private, no-store");
  });
  app.use("/orders/*", async (c, next) => {
    await next();
    if (!c.res.headers.get("cache-control"))
      c.res.headers.set("cache-control", "private, no-store");
  });

  app.openapi(
    createRoute({
      method: "get",
      path: "/orders",
      operationId: "orders.list",
      tags: ["orders"],
      summary: "List orders",
      description: `Needs \`orders:read\`. Newest first, ${ORDERS_PAGE_DEFAULT} a page unless \`limit\` (at most ${ORDERS_PAGE_MAX}); \`nextCursor\` continues. Filters: \`event\`, \`edition\`, \`session\` and \`type\` (orders with a line for it), \`state\` (one or several, comma-separated, of ${ORDER_LIST_STATES.map((s) => `\`${s}\``).join(", ")}: a stored state, or \`refunded\` and \`partlyRefunded\` derived from the money, \`disputed\` for an order with a dispute, \`needsReview\` for one flagged), \`from\` and \`to\` (when it was made, instants, \`to\` excluded), \`test\` (\`true\` or \`false\`; both when absent), \`email\` (exactly that address, whatever its case) and \`q\` (the order code exactly, or text in the buyer's address, the buyer's name or a holder's name, at most 100 characters). 400 \`invalid_query\` with \`field\`.`,
      ...access.member("orders:read"),
      request: {
        query: z.object({
          event: z.string().optional(),
          edition: z.string().optional(),
          session: z.string().optional(),
          type: z.string().optional(),
          state: z.string().optional(),
          from: z.string().optional(),
          to: z.string().optional(),
          test: z.string().optional(),
          email: z.string().optional(),
          q: z.string().optional(),
          limit: z.string().optional(),
          cursor: z.string().optional(),
        }),
      },
      responses: {
        200: json(listSchema(orderRecordSchema, "OrderList"), "A page of orders"),
        ...errors(400, 401, 403),
      },
    }),
    async (c) => c.json(await deps.staffOrders.list(callerOf(c), c.req.valid("query")), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/orders",
      operationId: "orders.create",
      tags: ["orders"],
      summary: "Make an order for staff",
      description:
        "Needs `orders:issue`. An order `source: staff` (D7): comps, guests, the box office. Any type of the edition, hidden, needing a code or a draft one too, with no sale window, at the catalog's price or at `price` per line (0 included). Stock is taken as for a buyer (`409 sold_out` with `allocationId`; a test order takes none), and a `code` keeps its limits (`422 code_invalid`, `409 code_limit`). A zero total, or `paid` (the default), makes it paid at once: a `manual` payment recorded for its total, tickets issued, a receipt number for a total above zero, and the confirmation mailed unless `sendMail` is false. `paid: false` leaves it `pending`, its stock taken, until marked paid or cancelled. A repeated `requestKey` answers the order the first request made. Audited (`order.create`). 403 `product_disabled`; 404 `edition_not_found`; 409 `ticket_settings_missing`, `test_mode_unavailable`, `session_cancelled` (`index`); 422 `ticket_type_unavailable` (`index`).",
      ...access.member("orders:issue"),
      request: { body: body(staffOrderCreateSchema) },
      responses: {
        201: json(orderDetailSchema, "The order"),
        ...errors(400, 401, 403, 404, 409, 422),
      },
    }),
    async (c) => c.json(await deps.staffOrders.create(callerOf(c), c.req.valid("json")), 201),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/orders/export",
      operationId: "orders.export",
      tags: ["orders"],
      summary: "An edition's orders as CSV",
      description:
        "Needs `orders:read`. The pending, paid and cancelled orders of the edition, test orders left out, oldest first, with the columns `code`, `createdAt`, `state`, `paymentStatus`, `source`, `email`, `name`, `locale`, `currency`, `total`, `paid`, `refunded`, `tickets` (valid), `receiptNumber`, `paidAt`; amounts in minor units. A cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`. Audited (`order.export`, with the count). 404 `edition_not_found`.",
      ...access.member("orders:read"),
      request: { query: editionQuery },
      responses: {
        200: { description: "The file", content: { "text/csv": { schema: z.string() } } },
        ...errors(401, 403, 404),
      },
    }),
    (async (c: Context<V1Env>) => {
      const csv = await deps.reports.ordersCsv(callerOf(c), c.req.query("edition"));
      return c.body(csv, 200, {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="orders.csv"',
        "cache-control": "private, no-store",
      });
    }) as never,
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/orders/door-list",
      operationId: "orders.doorList",
      tags: ["orders"],
      summary: "The valid tickets of a session or a day, for the door",
      description:
        "Needs `orders:read`. The door's list when scanning fails (K7): the valid tickets of paid orders, test orders left out, by holder's name (else the buyer's), with the type and the order code. Of `session`, or of the festival day `day` (`YYYY-MM-DD`) of `edition`: the `days` tickets that list it and the passes (`edition` tickets); a session's tickets are on the session's list, as at check-in. `format=csv` (the default) is a file with the columns `holder`, `buyer`, `type`, `order`, `checked` (empty), formula-safe as the other exports, audited (`order.door_list`); `format=html` is a page to print, with a box to tick per ticket, in `locale` (else the event's default locale), served with a policy that runs nothing (`Content-Security-Policy: default-src 'none'; style-src 'unsafe-inline'`). The admin opens it in a new tab with the member's session. 400 `invalid_query` (`session`, `day`); 404 `not_found`, `edition_not_found`.",
      ...access.member("orders:read"),
      request: {
        query: z.object({
          session: z.string().optional(),
          edition: z.string().optional(),
          day: z.string().optional(),
          format: z.enum(["csv", "html"]).optional(),
          locale: z.string().max(35).optional(),
        }),
      },
      responses: {
        200: {
          description: "The list",
          content: {
            "text/csv": { schema: z.string() },
            "text/html": { schema: z.string() },
          },
        },
        ...errors(400, 401, 403, 404),
      },
    }),
    (async (c: Context<V1Env>) => {
      const q = {
        session: c.req.query("session"),
        edition: c.req.query("edition"),
        day: c.req.query("day"),
      };
      if (c.req.query("format") === "html") {
        const list = await deps.reports.doorList(callerOf(c), q);
        const locale = c.req.query("locale") || "en";
        const { t } = createI18n("admin", locale);
        const html = doorListHtml(list, locale, {
          holder: t(L.holder),
          type: t(L.type),
          order: t(L.order),
          count: t(L.count, { count: list.rows.length }),
        });
        return c.body(html, 200, {
          "content-type": "text/html; charset=utf-8",
          "content-security-policy":
            "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
          "x-content-type-options": "nosniff",
          "referrer-policy": "no-referrer",
          "cache-control": "private, no-store",
        });
      }
      const csv = await deps.reports.doorListCsv(callerOf(c), q);
      return c.body(csv, 200, {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="door-list.csv"',
        "cache-control": "private, no-store",
      });
    }) as never,
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/orders/report",
      operationId: "orders.report",
      tags: ["orders"],
      summary: "An edition's sales, from the ledger",
      description:
        "Needs `orders:read`. Read from the ledger alone (C4), test orders left out: in total, by ticket type, by session, by day (the day a row was booked, in the edition's time zone) and by tax rate, the tickets `sold`, `cancelled` and `valid`, what they were paid (`gross`), what was `refunded`, `revenue` (gross less refunded) and the `tax` in it. Amounts in minor units of `currency`, tax included. A refund the provider reported that names no ticket (a part refund made in its dashboard) is in the groups `ticketTypeId`, `sessionId` and `taxRate` null, without tax. 404 `edition_not_found`.",
      ...access.member("orders:read"),
      request: { query: editionQuery },
      responses: { 200: json(salesReportSchema, "The report"), ...errors(401, 403, 404) },
    }),
    async (c) => c.json(await deps.reports.sales(callerOf(c), c.req.valid("query").edition), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/orders/erase",
      operationId: "orders.erase",
      tags: ["orders"],
      summary: "Erase an address's buyers' data",
      description:
        "Needs `orders:write`. Anonymizes now every order of the organization whose buyer's address is `email` (whatever its case): the buyer's address, name, answers and consent, and its holders' names and addresses, are removed; codes, amounts, tickets, payments, refunds and the ledger stay. The address then finds no order (\"find my orders\"). One audit entry `order.erase` per order, without the address. 400 `invalid_body` (`email`).",
      ...access.member("orders:write"),
      request: { body: body(orderEraseSchema) },
      responses: {
        200: json(orderEraseResultSchema, "How many orders"),
        ...errors(400, 401, 403),
      },
    }),
    async (c) => c.json(await deps.staffOrders.erase(callerOf(c), c.req.valid("json")), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/orders/remove-test",
      operationId: "orders.removeTest",
      tags: ["orders"],
      summary: "Remove an edition's test orders",
      description:
        "Needs `orders:write`. Removes every test order of the edition for good (C10), with its lines, tickets, payments, refunds, attempts, disputes and ledger rows; real orders and their ledger are never touched. Test orders took no stock and no code's uses, so nothing goes back. Audited (`order.remove_test`, with the count).",
      ...access.member("orders:write"),
      request: { body: body(testOrdersRemoveSchema) },
      responses: {
        200: json(testOrdersRemoveResultSchema, "How many were removed"),
        ...errors(400, 401, 403),
      },
    }),
    async (c) => c.json(await deps.staffOrders.removeTest(callerOf(c), c.req.valid("json")), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/orders/{id}",
      operationId: "orders.get",
      tags: ["orders"],
      summary: "One order with everything that hangs off it",
      description:
        "Needs `orders:read`. The order (with its `paymentStatus`, what was paid, refunded and is left to refund, its latest dispute's status), its lines, its tickets, the sessions they are for, its payments, refunds, payment attempts, disputes, its ledger rows and its audit trail (the actions on it, oldest first, with who did them). 404 `not_found`.",
      ...access.member("orders:read"),
      request: { params: idParam },
      responses: { 200: json(orderDetailSchema, "The order"), ...errors(401, 403, 404) },
    }),
    async (c) => c.json(await deps.staffOrders.read(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/orders/{id}",
      operationId: "orders.updateEmail",
      tags: ["orders"],
      summary: "Change the buyer's address, or revoke the order's links",
      description:
        "Needs `orders:write`. Any of `email`, `revokeLinks` and `resend` alone, at least one (else `400 invalid_body`, `email`). A new `email`: \"Find my orders\" then mails the order's links to it, and the old address no longer finds it. The links mailed before keep working unless `revokeLinks`, which raises the order's and its tickets' `tokenVersion`: the order page and every ticket's view and manage link given before answer 404. `resend` mails the confirmation, with the links as they are now, to the new address, else the order's (a paid order only, else `409 order_not_paid`; `409 order_no_email` without either; `409 mail_not_configured` on an install that sends no mail). Audited, without the addresses: `order.update_email` with a new address, else `order.revoke_links`, else `order.resend`. 400 `invalid_body` (`email`); 404 `not_found`; 409 `order_anonymized`.",
      ...access.member("orders:write"),
      request: { params: idParam, body: body(orderEmailUpdateSchema) },
      responses: { 200: json(orderDetailSchema, "The order"), ...errors(400, 401, 403, 404, 409) },
    }),
    async (c) =>
      c.json(
        await deps.staffOrders.updateEmail(
          callerOf(c),
          c.req.valid("param").id,
          c.req.valid("json"),
        ),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/orders/{id}",
      operationId: "orders.removeTestOrder",
      tags: ["orders"],
      summary: "Remove a test order",
      description:
        "Needs `orders:write`. A test order only, removed for good with all that hangs off it (C10). Audited (`order.remove_test`). 404 `not_found`; 409 `not_test_order`.",
      ...access.member("orders:write"),
      request: { params: idParam },
      responses: { 204: { description: "Removed" }, ...errors(401, 403, 404, 409) },
    }),
    async (c) => {
      await deps.staffOrders.removeTestOrder(callerOf(c), c.req.valid("param").id);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/orders/{id}/resend",
      operationId: "orders.resend",
      tags: ["orders"],
      summary: "Send the confirmation mail again",
      description:
        "Needs `orders:write`. To the order's address, with its tickets and links as they are now. Audited (`order.resend`). 404 `not_found`; 409 `order_not_paid`, `order_no_email`, `mail_not_configured` on an install that sends no mail.",
      ...access.member("orders:write"),
      request: { params: idParam },
      responses: { 204: { description: "Enqueued" }, ...errors(401, 403, 404, 409) },
    }),
    async (c) => {
      await deps.staffOrders.resend(callerOf(c), c.req.valid("param").id);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/orders/{id}/cancel",
      operationId: "orders.cancel",
      tags: ["orders"],
      summary: "Cancel an order",
      description:
        "Needs `orders:write`. A pending or paid order becomes `cancelled`: a pending one gives its stock and its codes' uses back; a paid one cancels each ticket (its secret revoked, a `cancelled` ledger row) and gives their stock and uses back unless `releaseStock` is false. Money is not refunded: that is a refund of its own. A checkout still open can no longer pay it (paid there, the money is refunded automatically). Audited (`order.cancel`). 404 `not_found`; 409 `order_not_cancellable`.",
      ...access.member("orders:write"),
      request: { params: idParam, body: optionalBody(orderCancelSchema) },
      responses: { 200: json(orderDetailSchema, "The order"), ...errors(400, 401, 403, 404, 409) },
    }),
    (async (c: Context<V1Env>) =>
      c.json(
        await deps.staffOrders.cancel(callerOf(c), c.req.param("id")!, await optionalJson(c)),
        200,
      )) as never,
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/orders/{id}/tickets/{ticketId}/cancel",
      operationId: "orders.cancelTicket",
      tags: ["orders"],
      summary: "Cancel one ticket",
      description:
        "Needs `orders:write`. The ticket becomes `cancelled`: its secret revoked (scanners refuse it from their next sync), a `cancelled` ledger row, and its stock and its code's use given back unless `releaseStock` is false. Money is not refunded: refund the ticket instead to do both. Audited (`ticket.cancel`, on the order). 404 `not_found`; 409 `ticket_cancelled`.",
      ...access.member("orders:write"),
      request: {
        params: idParam.extend({
          ticketId: z.string().openapi({ description: "The ticket's id" }),
        }),
        body: optionalBody(orderCancelSchema),
      },
      responses: { 200: json(orderDetailSchema, "The order"), ...errors(400, 401, 403, 404, 409) },
    }),
    (async (c: Context<V1Env>) =>
      c.json(
        await deps.staffOrders.cancelTicket(
          callerOf(c),
          c.req.param("id")!,
          c.req.param("ticketId")!,
          await optionalJson(c),
        ),
        200,
      )) as never,
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/orders/{id}/mark-paid",
      operationId: "orders.markPaid",
      tags: ["orders"],
      summary: "Mark an order paid",
      description:
        "Needs `orders:issue`. For money staff received outside the provider: a held, pending or expired order (whose stock is taken again, `409 sold_out` when there is none) becomes paid, with a `manual` payment for what is unpaid, its tickets issued, a receipt number for a total above zero, and the confirmation mailed. A checkout still open can no longer pay it. Audited (`order.mark_paid`). 404 `not_found`; 409 `order_paid`, `order_cancelled`, `sold_out`.",
      ...access.member("orders:issue"),
      request: { params: idParam },
      responses: { 200: json(orderDetailSchema, "The order"), ...errors(401, 403, 404, 409) },
    }),
    async (c) => c.json(await deps.staffOrders.markPaid(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/orders/{id}/unblock",
      operationId: "orders.unblock",
      tags: ["orders"],
      summary: "Unblock the tickets of a dispute won",
      description:
        "Needs `orders:write`. The order's blocked tickets are valid again and their revocations lifted, so every scanner admits them after its next sync (D10). Only once the order's latest dispute is closed and `won` (else `409 dispute_not_won` with its `status`). Audited (`order.unblock`). 404 `not_found`.",
      ...access.member("orders:write"),
      request: { params: idParam },
      responses: { 200: json(orderDetailSchema, "The order"), ...errors(401, 403, 404, 409) },
    }),
    async (c) => c.json(await deps.staffOrders.unblock(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/orders/{id}/reviewed",
      operationId: "orders.reviewed",
      tags: ["orders"],
      summary: "Clear an order's review flag",
      description:
        "Needs `orders:write`. Staff looked at what flagged it (a part refund made in the provider's dashboard, a dispute). Audited (`order.review`). 404 `not_found`.",
      ...access.member("orders:write"),
      request: { params: idParam },
      responses: { 200: json(orderDetailSchema, "The order"), ...errors(401, 403, 404) },
    }),
    async (c) => c.json(await deps.staffOrders.reviewed(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/orders/{id}/refunds",
      operationId: "orders.refund",
      tags: ["orders"],
      summary: "Refund an order or some of its tickets",
      description:
        "Needs `orders:refund`, which no token holds (I1). Of a paid or cancelled order: `ticketIds`, or every ticket whose money was not refunded yet. A ticket's money is refunded once (`409 ticket_refunded` with `ticketId`). The amount is the tickets' prices, never more than is left to refund (`409 nothing_to_refund` when that is nothing: cancel a free ticket instead). In one transaction the refund is recorded and its tickets cancelled (secrets revoked; stock and codes' uses given back unless `releaseStock` is false). Then, unless `manual`, the provider refunds the order's payment, with the refund's id as the idempotency key (`409 provider_refund_unavailable` with `available` when the order has no provider payment with room for it: record it by hand); a refusal fails the refund, leaves its tickets cancelled and free to refund again, and answers `502 refund_refused` with `refundId` and the provider's `providerCode`; no answer leaves it `pending` and a job asks again. A refund that went through takes a receipt number when the order has one, is booked in the ledger (each ticket's price and tax negated), and is mailed to the buyer. A `manual` refund (money returned in cash, by transfer, or in the provider's dashboard) goes through at once. A repeated `requestKey` answers the refund the first request made. Audited (`order.refund`). 404 `not_found`; 409 `order_not_refundable`.",
      ...access.member("orders:refund"),
      request: { params: idParam, body: body(refundCreateSchema) },
      responses: {
        201: json(orderRefundRecordSchema, "The refund"),
        ...errors(400, 401, 403, 404, 409, 502),
      },
    }),
    async (c) =>
      c.json(
        await deps.staffOrders.refund(callerOf(c), c.req.valid("param").id, c.req.valid("json")),
        201,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/sessions/{id}/mail-holders",
      operationId: "sessions.mailHoldersCount",
      tags: ["orders"],
      summary: "How many addresses a mail to a session's buyers goes to",
      description:
        "Needs `orders:read`. The addresses `POST` would mail now, once each whatever the case: of paid orders (not test ones) holding a valid ticket for the session. 404 `not_found`.",
      ...access.member("orders:read"),
      request: {
        params: z.object({ id: z.string().openapi({ description: "The session's id" }) }),
      },
      responses: {
        200: json(sessionMailResultSchema, "The number of addresses"),
        ...errors(401, 403, 404),
      },
    }),
    async (c) =>
      c.json(await deps.staffOrders.holderRecipients(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/sessions/{id}/mail-holders",
      operationId: "sessions.mailHolders",
      tags: ["orders"],
      summary: "Mail the buyers of a session's tickets",
      description: `Needs \`orders:write\`. For a move or a cancellation (G2): \`subject\` and \`body\` (plain text) as staff write them, under the organization's mail identity, to each address of a paid order (not a test one) holding a valid ticket for the session, once per address, followed by the links of that address's orders. Sent by jobs, one per address. ${SESSION_MAIL_LIMIT} mails per session in 24 hours (429 \`rate_limited\`). Audited (\`session.mail_holders\`, with the count and the subject). 404 \`not_found\`; 409 \`mail_not_configured\` on an install that sends no mail; 422 \`too_many_recipients\`.`,
      ...access.member("orders:write"),
      request: {
        params: z.object({ id: z.string().openapi({ description: "The session's id" }) }),
        body: body(sessionMailSchema),
      },
      responses: {
        202: json(sessionMailResultSchema, "Enqueued"),
        ...errors(400, 401, 403, 404, 409, 422, 429),
      },
    }),
    async (c) => {
      try {
        return c.json(
          await deps.staffOrders.mailHolders(
            callerOf(c),
            c.req.valid("param").id,
            c.req.valid("json"),
          ),
          202,
        );
      } catch (err) {
        if (err instanceof ServiceError && typeof err.details.retryAfter === "number") {
          c.header("retry-after", String(err.details.retryAfter));
        }
        throw err;
      }
    },
  );
}
