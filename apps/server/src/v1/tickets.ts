/**
 * Ticketing beyond its resources (the catalog's resources are in content.ts).
 *
 * The operations of @openodeon/core's `ticketOperations`, registered by `operationRoutes`:
 *
 *   POST /v1/tickets/bulk-apply     a price list and a capacity on many sessions   tickets:write
 *   POST /v1/tickets/copy           an edition's catalog into another              tickets:write
 *
 * A payment account's credentials, which no MCP tool reaches:
 *
 *   GET    /v1/payment-accounts/{id}/credentials   what identifies them           tickets:write
 *   PUT    /v1/payment-accounts/{id}/credentials   sets them, sealed              credentials:manage
 *   DELETE /v1/payment-accounts/{id}/credentials                                  credentials:manage
 *   POST   /v1/payment-accounts/{id}/verify        checks them with Stripe        tickets:write
 *
 * An edition's test checkout, the address staff make test orders from:
 *
 *   GET  /v1/editions/{id}/test-checkout          its address and key        tickets:write
 *   POST /v1/editions/{id}/test-checkout/rotate   a new key, the old revoked tickets:write
 *
 * Codes beyond their resource (`/v1/codes`, private), registered before it so `generate`,
 * `export` and `report` are not taken for a code's id; no MCP tool reaches any of them:
 *
 *   POST /v1/codes/generate              many codes alike                    codes:write
 *   GET  /v1/codes/export?edition=&tag=  the codes as CSV                    codes:write
 *   GET  /v1/codes/report?edition=       uses, held and discount by tag      codes:write
 *
 * Public, with no session, for the checkout page, the website and the apps, on an event's own
 * domain under `/_/api` too (`APP_API_PATHS`):
 *
 *   GET  /v1/events/{id}/availability   where an edition's tickets stand now: states, never counts
 *   POST /v1/events/{id}/codes/check    what a code does now, rate-limited per sender
 *
 * Each server process answers availability from memory for `AVAILABILITY_TTL_MS` after it read it,
 * one read at a time per event and edition however many requests wait for it.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  CODE_CHECK_EVENT_LIMIT,
  eventAvailability,
  eventAvailabilitySchema,
  paymentConnectionSchema,
  paymentCredentialsInputSchema,
  paymentCredentialsSchema,
  stripeAppStartSchema,
  readTestCheckout,
  rotateTestKey,
  ServiceError,
  ticketOperations,
  type EventAvailability,
} from "@openodeon/core";
import {
  codeCheckInputSchema,
  codeCheckSchema,
  codeReportSchema,
  CODES_GENERATE_MAX,
  codesGenerateResultSchema,
  codesGenerateSchema,
  testCheckoutSchema,
} from "@openodeon/schema";
import { schema } from "@openodeon/db";
import { eq } from "drizzle-orm";
import type { Context } from "hono";
import { clientAddress } from "../client-address.ts";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";
import { limitBodies, operationRoutes } from "./operations.ts";
import { callerOf } from "./org.ts";

/** How long an availability answer is kept and may be cached. */
export const AVAILABILITY_TTL_MS = 20_000;

const accountParam = z.object({
  id: z.string().openapi({ description: "The payment account's id" }),
});

const json = <T extends z.ZodType>(s: T, description: string) => ({
  description,
  content: { "application/json": { schema: s } },
});

/**
 * An in-process cache of availability answers: one read per key at a time, kept `ttlMs` from the
 * moment the read started. A failed read is not kept.
 */
export function availabilityCache(
  read: (eventId: string, editionId: string | undefined) => Promise<EventAvailability>,
  ttlMs = AVAILABILITY_TTL_MS,
  now: () => number = Date.now,
) {
  const entries = new Map<string, { at: number; value: Promise<EventAvailability> }>();
  return (eventId: string, editionId: string | undefined): Promise<EventAvailability> => {
    const key = `${eventId.toLowerCase()}:${editionId?.toLowerCase() ?? ""}`;
    const t = now();
    const hit = entries.get(key);
    if (hit && t - hit.at < ttlMs) return hit.value;
    // Expired entries go when the map grows, so it holds what was asked within one period.
    if (entries.size > 10_000) {
      for (const [k, e] of entries) if (t - e.at >= ttlMs) entries.delete(k);
    }
    const value = read(eventId, editionId);
    entries.set(key, { at: t, value });
    value.catch(() => {
      if (entries.get(key)?.value === value) entries.delete(key);
    });
    return value;
  };
}

export function ticketRoutes(
  app: OpenAPIHono<V1Env>,
  deps: Pick<
    Container,
    "db" | "services" | "paymentAccounts" | "orders" | "codes" | "testCheckout" | "config"
  >,
) {
  limitBodies(app, "/tickets");
  operationRoutes(app, ticketOperations(), deps);
  codeRoutes(app, deps);

  const availability = availabilityCache((eventId, editionId) =>
    eventAvailability(deps.db, eventId, editionId === undefined ? {} : { editionId }),
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/events/{id}/availability",
      operationId: "events.availability",
      tags: ["tickets"],
      summary: "Where an edition's tickets stand now",
      description: `Public. The state of each session that sells natively and has not ended, and of each type sold for it, and of each public ticket type of the \`edition\` and \`days\` scopes: \`onSale\`, \`comingSoon\`, \`fewLeft\`, \`inCheckout\` (the tickets left are held by buyers who have not paid yet: try again in a few minutes), \`soldOut\` or \`ended\`. Never a count. Of the edition \`edition\` names, else the event's current edition. \`open\` is false, and nothing is listed, while the event lacks the \`tickets\` product or the edition's sales are closed. Hidden types are never listed. Each server keeps an answer for ${AVAILABILITY_TTL_MS / 1000} seconds. 404 \`event_not_found\`, \`edition_not_found\`.`,
      ...access.public,
      request: {
        params: z.object({ id: z.string().openapi({ description: "The event's id" }) }),
        query: z.object({
          edition: z
            .string()
            .optional()
            .describe("The edition (uuid); the current one when absent."),
        }),
      },
      responses: {
        200: json(eventAvailabilitySchema, "The states"),
        ...errors(400, 404, 503),
      },
    }),
    async (c) => {
      const out = await availability(c.req.valid("param").id, c.req.valid("query").edition);
      c.header("cache-control", `public, max-age=${AVAILABILITY_TTL_MS / 1000}`);
      return c.json(out, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/payment-accounts/{id}/credentials",
      operationId: "paymentAccounts.credentials",
      tags: ["payment-accounts"],
      summary: "What identifies a payment account's credentials",
      description:
        "Needs `tickets:write`. Never a secret: whether the account is connected (its key and its webhook's signing secret both set), whether the key is set, its last four characters and mode, how the webhook was made (`none`, `automatic` with the Stripe endpoint's id, `manual`), when they were set, the last check since, the address the account's webhook endpoint must send to in Stripe and the events it must send.",
      ...access.member("tickets:write"),
      request: { params: accountParam },
      responses: {
        200: json(paymentCredentialsSchema, "The credentials"),
        ...errors(401, 403, 404),
      },
    }),
    async (c) =>
      c.json(await deps.paymentAccounts.getCredentials(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/payment-accounts/{id}/credentials",
      operationId: "paymentAccounts.putCredentials",
      tags: ["payment-accounts"],
      summary: "Set a payment account's key or its manual webhook's secret",
      description:
        "Needs `credentials:manage`. Either part or both: a Stripe restricted key of the account's mode (`rk_live_...` for a live account, `rk_test_...` for a test one), and the signing secret (`whsec_...`) of a webhook endpoint the organizer made in Stripe's dashboard, which makes the webhook `manual`. A part given replaces the one set before; the other is kept, so a new key keeps the webhook. Sealed at rest, never returned, never logged. 400 `invalid_body` with neither; 422 `restricted_key_required` for any other key (a secret key `sk_...`), `key_mode_mismatch` for a key of the other mode, `invalid_webhook_secret`; 409 `restricted_key_missing` for a secret without a key, `webhook_automatic` for a secret while the server's own endpoint is set up (remove that webhook first), `credentials_unreadable` for a secret when the key set before no longer opens.",
      ...access.member("credentials:manage"),
      request: {
        params: accountParam,
        body: {
          required: true,
          content: { "application/json": { schema: paymentCredentialsInputSchema } },
        },
      },
      responses: {
        200: json(paymentCredentialsSchema, "The credentials"),
        ...errors(400, 401, 403, 404, 422),
      },
    }),
    async (c) =>
      c.json(
        await deps.paymentAccounts.putCredentials(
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
      path: "/payment-accounts/{id}/credentials",
      operationId: "paymentAccounts.deleteCredentials",
      tags: ["payment-accounts"],
      summary: "Remove a payment account's credentials",
      description: "Needs `credentials:manage`. 404 when none are set.",
      ...access.member("credentials:manage"),
      request: { params: accountParam },
      responses: { 204: { description: "Removed" }, ...errors(401, 403, 404) },
    }),
    async (c) => {
      await deps.paymentAccounts.removeCredentials(callerOf(c), c.req.valid("param").id);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/payment-accounts/{id}/stripe-app",
      operationId: "paymentAccounts.startStripeApp",
      tags: ["payment-accounts"],
      summary: "Start connecting a payment account through the install's Stripe App",
      description:
        "Needs `credentials:manage`. Answers the address where the organizer installs the install's Stripe App on their Stripe account, in the account's mode. Stripe then sends their browser to `GET /v1/stripe-app/callback`, which connects the account: no key and no webhook endpoint of the account's own. The address holds for 15 minutes and for the caller only. 409 `stripe_app_unavailable` when the install has no Stripe App for the account's mode (`stripeApp` of the credentials).",
      ...access.member("credentials:manage"),
      request: { params: accountParam },
      responses: {
        200: json(stripeAppStartSchema, "Where to install the app"),
        ...errors(401, 403, 404, 409),
      },
    }),
    async (c) =>
      c.json(await deps.paymentAccounts.startStripeApp(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/stripe-app/callback",
      operationId: "stripeApp.callback",
      tags: ["payment-accounts"],
      summary: "Where Stripe sends the organizer back after they installed the Stripe App",
      description:
        "Opened by the organizer's browser, with their session; needs `credentials:manage`. Exchanges `code` for the Stripe App's access to their Stripe account and connects the payment account `state` names, in place of a key when it had one (the webhook endpoint the server made for it is deleted in Stripe, best effort). Always answers a redirect to the account's screen in the admin, with `?stripe=connected`, or `?stripe=` and why not: `cancelled` when Stripe names an error (the organizer declined), `invalid_state` for a `state` that is not the caller's or lapsed, `stripe_app_refused` when Stripe refuses the code, `stripe_app_mode_mismatch` when the app was installed in the other mode than the account's, `payment_provider_unavailable`. Without a `state` that names an account of the caller's, the redirect is to the admin.",
      ...access.member("credentials:manage"),
      request: {
        query: z.object({
          code: z.string().max(500).optional().describe("Stripe's authorization code."),
          state: z.string().max(2000).optional().describe("What the start answered, unchanged."),
          error: z.string().max(200).optional().describe("Stripe's, when nothing was installed."),
        }),
      },
      responses: { 302: { description: "To the admin" }, ...errors(401, 403) },
    }),
    async (c) => {
      const q = c.req.valid("query");
      const ctx = callerOf(c);
      const accountId = q.state ? deps.paymentAccounts.stripeAppStateAccount(ctx, q.state) : null;
      let outcome = "connected";
      if (!accountId || !q.state) outcome = "invalid_state";
      else if (q.error || !q.code) outcome = "cancelled";
      else {
        try {
          await deps.paymentAccounts.finishStripeApp(ctx, { code: q.code, state: q.state });
        } catch (err) {
          if (!(err instanceof ServiceError)) throw err;
          outcome = err.code;
        }
      }
      const [org] = accountId
        ? await deps.db
            .select({ slug: schema.organizations.slug })
            .from(schema.organizations)
            .where(eq(schema.organizations.id, ctx.orgId))
            .limit(1)
        : [];
      const slug = org?.slug;
      const path =
        accountId && slug ? `/o/${slug}/payment-accounts/${accountId}?stripe=${outcome}` : "";
      return c.redirect(`${deps.config.baseUrl.replace(/\/+$/, "")}/admin${path}`, 302);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/payment-accounts/{id}/webhook",
      operationId: "paymentAccounts.setupWebhook",
      tags: ["payment-accounts"],
      summary: "Create a payment account's webhook endpoint in Stripe",
      description:
        "Needs `credentials:manage`. With the account's key, which the organizer chose to give `Webhook Endpoints: Write`: creates in Stripe an endpoint sending exactly the required events to the account's address, at the Stripe account's default API version, and keeps the signing secret Stripe answers, sealed, and the endpoint's id. The webhook becomes `automatic` and the account connected. Run again, it deletes the endpoint it made before (wherever that sends now) and makes a new one. Answers the credentials, as `GET` does. 409 `restricted_key_missing` without a key, `credentials_unreadable`, `webhook_exists` (with `endpointId`) when another endpoint already sends to the address, whose secret Stripe never answers: delete it in Stripe, or paste its secret (`PUT .../credentials`) instead, `credentials_changed` when they changed meanwhile (the new endpoint is deleted again); 422 `webhook_permission_missing` (with `permission`) when the key may not list or write webhook endpoints, `key_invalid` when Stripe refuses the key, `webhook_refused` with Stripe's `providerCode` and `providerMessage` when Stripe refuses the address (one it cannot reach, `http` in live mode); 502 `payment_provider_unavailable`.",
      ...access.member("credentials:manage"),
      request: { params: accountParam },
      responses: {
        200: json(paymentCredentialsSchema, "The credentials"),
        ...errors(401, 403, 404, 409, 422, 502),
      },
    }),
    async (c) =>
      c.json(await deps.paymentAccounts.setupWebhook(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/payment-accounts/{id}/webhook",
      operationId: "paymentAccounts.deleteWebhook",
      tags: ["payment-accounts"],
      summary: "Remove a payment account's webhook",
      description:
        "Needs `credentials:manage`. Forgets the webhook's signing secret, keeping the key, so the account is no longer connected; an `automatic` webhook's endpoint is deleted in Stripe once that is saved, best effort. Answers the credentials. 404 when no webhook is set; 409 `credentials_unreadable`.",
      ...access.member("credentials:manage"),
      request: { params: accountParam },
      responses: {
        200: json(paymentCredentialsSchema, "The credentials"),
        ...errors(401, 403, 404, 409),
      },
    }),
    async (c) =>
      c.json(await deps.paymentAccounts.removeWebhook(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/payment-accounts/{id}/verify",
      operationId: "paymentAccounts.verify",
      tags: ["payment-accounts"],
      summary: "Check a payment account's connection to Stripe",
      description:
        "Needs `tickets:write`. Reads, with the account's key: whether Stripe takes the key and its mode is the account's; the webhook endpoint, or the event destination, that sends to the account's address, whether it is enabled and which of the required events it does not send (a destination sending thin events is refused), and whether the endpoint the server made sends elsewhere now (`webhook_url_changed`: the install's address changed); and which permissions the key lacks, and whether it may write webhook endpoints (`permissions.webhookWrite`), which the automatic webhook needs and a manual one does not (noted as `webhook_write_unneeded`, not a problem). With a key and no webhook yet it answers `webhook_not_set_up` among the problems. Problems are codes of `problems`, notes of `notes`. Records when it ran and whether it passed (`lastCheck` of the credentials). It does not wait for a signed delivery, so it does not prove the webhook secret: that is not built. 409 `payment_account_not_connected` without a key, `credentials_unreadable` when it was sealed with a key the install no longer has.",
      ...access.member("tickets:write"),
      request: { params: accountParam },
      responses: {
        200: json(paymentConnectionSchema, "What the check found"),
        ...errors(401, 403, 404, 409),
      },
    }),
    async (c) =>
      c.json(await deps.paymentAccounts.verify(callerOf(c), c.req.valid("param").id), 200),
  );
}

const editionParam = z.object({ id: z.string().openapi({ description: "The edition's id" }) });
const editionQuery = z.object({ edition: z.string().describe("The edition (uuid).") });

function codeRoutes(
  app: OpenAPIHono<V1Env>,
  deps: Pick<Container, "orders" | "codes" | "testCheckout">,
) {
  // A check's answer is the buyer's, an error's too.
  app.use("/events/:id/codes/*", async (c, next) => {
    await next();
    c.res.headers.set("cache-control", "private, no-store");
    c.res.headers.set("referrer-policy", "no-referrer");
  });

  app.openapi(
    createRoute({
      method: "get",
      path: "/editions/{id}/test-checkout",
      operationId: "editions.testCheckout",
      tags: ["tickets"],
      summary: "The address staff make test orders from",
      description:
        "Needs `tickets:write`. The edition's checkout page with its test key, `?test={key}`: the page sends the key as `testKey` with `test: true`, and the order pays with the edition's test payment account, takes no stock and uses no code's real uses. Share it only with people who may make test orders: test tickets are mailed from the organizer's address. `url` is null when the install has no address for the website. 404 `not_found`; 409 `test_mode_unavailable` when the edition's ticket settings name no test account.",
      ...access.member("tickets:write"),
      request: { params: editionParam },
      responses: {
        200: json(testCheckoutSchema, "The test checkout"),
        ...errors(401, 403, 404, 409),
      },
    }),
    async (c) =>
      c.json(await readTestCheckout(deps.testCheckout, callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/editions/{id}/test-checkout/rotate",
      operationId: "editions.rotateTestCheckout",
      tags: ["tickets"],
      summary: "Give the edition a new test key",
      description:
        "Needs `tickets:write` and the event's `tickets` product. Every test checkout address given before stops making test orders (`403 test_key_invalid`); answers the new one. Audited (`tickets.test_key_rotate`). 404 `not_found`; 409 `test_mode_unavailable`.",
      ...access.member("tickets:write"),
      request: { params: editionParam },
      responses: {
        200: json(testCheckoutSchema, "The new test checkout"),
        ...errors(401, 403, 404, 409),
      },
    }),
    async (c) =>
      c.json(await rotateTestKey(deps.testCheckout, callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/codes/generate",
      operationId: "codes.generate",
      tags: ["codes"],
      summary: "Make many codes alike",
      description: `Needs \`codes:write\`. Makes \`count\` (at most ${CODES_GENERATE_MAX}) codes of the edition with the same terms, each \`{PREFIX}-{random}\` (or the random part alone): 10 characters of \`23456789ABCDEFGHJKMNPQRSTUVWXYZ\` (no 0, O, 1, I or L), about 49 bits, so guessing one does not pay. \`maxUses\` is 1 unless given. The first is checked and written as \`POST /v1/codes\` writes one (\`400 invalid_body\`, \`422 reference_not_found\`, \`403 product_disabled\`), the others copy it; one audit entry \`code.generate\` besides the first's. Answers the codes made.`,
      ...access.member("codes:write"),
      request: {
        body: { required: true, content: { "application/json": { schema: codesGenerateSchema } } },
      },
      responses: {
        201: json(codesGenerateResultSchema, "The codes made"),
        ...errors(400, 401, 403, 404, 409, 422),
      },
    }),
    async (c) => c.json(await deps.codes.generate(callerOf(c), c.req.valid("json")), 201),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/codes/export",
      operationId: "codes.export",
      tags: ["codes"],
      summary: "An edition's codes as CSV",
      description:
        "Needs `codes:write`. The live codes of the edition, those of `tag` when given, ordered by tag then code, with the columns `code`, `effect`, `value`, `appliesTo`, `maxUses`, `maxPerOrder`, `used`, `validFrom`, `validUntil`, `tag`. A cell that starts with `=`, `+`, `-`, `@`, a tab or a carriage return gets a leading `'`. Writes one audit entry `code.export` with the count. 404 `edition_not_found`.",
      ...access.member("codes:write"),
      request: {
        query: editionQuery.extend({
          tag: z.string().optional().describe("Only the codes with this tag, exactly."),
        }),
      },
      responses: {
        200: { description: "The file", content: { "text/csv": { schema: z.string() } } },
        ...errors(401, 403, 404),
      },
    }),
    (async (c: Context<V1Env>) => {
      const csv = await deps.codes.exportCsv(
        callerOf(c),
        c.req.query("edition"),
        c.req.query("tag"),
      );
      return c.body(csv, 200, {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": 'attachment; filename="codes.csv"',
        "cache-control": "no-store",
      });
    }) as never,
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/codes/report",
      operationId: "codes.report",
      tags: ["codes"],
      summary: "How an edition's codes were used, by tag",
      description:
        "Needs `codes:write`. One line per tag of the edition's live codes (`tag: null` for those without one), ordered by tag: how many codes, their `used` counters summed (tickets held, pending and sold that hold one now), the tickets of held and pending orders that took one, and from the ledger the tickets sold with one and what they took off, less those cancelled. Test orders are left out. Amounts in minor units of `currency`. 404 `edition_not_found`.",
      ...access.member("codes:write"),
      request: { query: editionQuery },
      responses: { 200: json(codeReportSchema, "The report"), ...errors(401, 403, 404) },
    }),
    async (c) => c.json(await deps.codes.report(callerOf(c), c.req.valid("query").edition), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/events/{id}/codes/check",
      operationId: "events.checkCode",
      tags: ["codes"],
      summary: "What a code does now",
      description: `Public, for the checkout page. Looks up \`code\` (trimmed, any case) among the codes of \`editionId\`, else of the event's current edition. A code that does not take effect now answers \`{ valid: false, prices: [], unlocked: [] }\`, whatever the reason (no such code, outside its dates, no use left, another edition's), so a guesser learns nothing more. A valid one answers its effect and value, \`maxPerOrder\`, \`validUntil\`, the price with the code and the state of each type it unlocks or makes cheaper (\`prices\`; per session for a \`session\`-scope type), and the hidden types it unlocks as feed items (\`unlocked\`). A hold with \`code\` applies it again under the code's lock: it may then apply to fewer tickets, or none. ${CODE_CHECK_EVENT_LIMIT} checks per event and address prefix (/24, /48) and 100 per address prefix in 10 minutes, shared by every server (429 \`rate_limited\`, \`Retry-After\`). 403 \`product_disabled\`; 404 \`event_not_found\`, \`edition_not_found\`; 503 \`organization_suspended\`.`,
      ...access.public,
      request: {
        params: z.object({ id: z.string().openapi({ description: "The event's id" }) }),
        body: { required: true, content: { "application/json": { schema: codeCheckInputSchema } } },
      },
      responses: {
        200: json(codeCheckSchema, "What the code does"),
        ...errors(400, 403, 404, 429, 503),
      },
    }),
    async (c) => {
      try {
        const out = await deps.orders.checkCode(c.req.valid("param").id, c.req.valid("json"), {
          address: clientAddress(c),
        });
        return c.json(out, 200);
      } catch (err) {
        if (err instanceof ServiceError && typeof err.details.retryAfter === "number") {
          c.header("retry-after", String(err.details.retryAfter));
        }
        throw err;
      }
    },
  );
}
