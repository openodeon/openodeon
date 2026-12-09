/**
 * The checkout page's catalog (`@openodeon/core`'s `ticketCheckout`). Public, with no session: the
 * website reads it when it renders `/tickets`, as it reads feeds.
 *
 *   GET  /v1/events/{id}/checkout   the ticket settings a buyer sees, and the sessions' prices
 *
 * Each server process answers from memory for `CHECKOUT_TTL_MS` after it read, one read at a time
 * per event, edition and locale however many requests wait for it. A read with the edition's test
 * key (the test checkout's page) is never kept.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { ticketCheckout, ticketCheckoutSchema, type TicketCheckout } from "@openodeon/core";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";

/** How long an answer is kept and may be cached: the site keeps the page it is in as long. */
export const CHECKOUT_TTL_MS = 60_000;

/** One read per key at a time, kept `ttlMs` from when it started. A failed read is not kept. */
function checkoutCache(
  read: (key: { eventId: string; editionId?: string; locale?: string }) => Promise<TicketCheckout>,
  ttlMs = CHECKOUT_TTL_MS,
  now: () => number = Date.now,
) {
  const entries = new Map<string, { at: number; value: Promise<TicketCheckout> }>();
  return (q: { eventId: string; editionId?: string; locale?: string }) => {
    const key = `${q.eventId.toLowerCase()}:${q.editionId?.toLowerCase() ?? ""}:${q.locale ?? ""}`;
    const t = now();
    const hit = entries.get(key);
    if (hit && t - hit.at < ttlMs) return hit.value;
    if (entries.size > 10_000) {
      for (const [k, e] of entries) if (t - e.at >= ttlMs) entries.delete(k);
    }
    const value = read(q);
    entries.set(key, { at: t, value });
    value.catch(() => {
      if (entries.get(key)?.value === value) entries.delete(key);
    });
    return value;
  };
}

export function checkoutRoutes(
  app: OpenAPIHono<V1Env>,
  deps: Pick<Container, "db" | "core" | "testCheckout">,
) {
  const checkout = checkoutCache(({ eventId, editionId, locale }) =>
    ticketCheckout(deps.db, deps.core, eventId, {
      ...(editionId !== undefined ? { editionId } : {}),
      ...(locale !== undefined ? { locale } : {}),
    }),
  );
  app.openapi(
    createRoute({
      method: "get",
      path: "/events/{id}/checkout",
      operationId: "events.checkout",
      tags: ["tickets"],
      summary: "What the checkout page shows of an edition's catalog",
      description: `Public. The edition's currency, its terms of sale (markdown), the order button's label and the questions asked once per order, flattened to \`locale\` (else the event's default locale) as feeds are; and by session, for each session that sells natively and has not ended, the price of each public type sold for it. The types themselves, with the prices of the \`edition\` and \`days\` ones, are in the \`ticket-types\` feed, and the states of the moment at \`/availability\`. Never a hidden type, a type that needs a code, or a count. \`open\` is false, and nothing is listed, while the event lacks the \`tickets\` product or the edition's sales are closed. Of the edition \`edition\` names, else the event's current edition. Each server keeps an answer for ${CHECKOUT_TTL_MS / 1000} seconds. With \`testKey\`, the edition's test key (staff's: \`GET /v1/editions/{id}/test-checkout\`), it is the test checkout's catalog: \`test\` is true and it is open whether or not sales are, never kept (\`private, no-store\`); 403 \`test_key_invalid\`, 409 \`test_mode_unavailable\`. 404 \`event_not_found\`, \`edition_not_found\`; 503 \`organization_suspended\`.`,
      ...access.public,
      request: {
        params: z.object({ id: z.string().openapi({ description: "The event's id" }) }),
        query: z.object({
          edition: z
            .string()
            .optional()
            .describe("The edition (uuid); the current one when absent."),
          locale: z
            .string()
            .optional()
            .describe("An enabled locale of the event; its default locale when absent."),
          testKey: z
            .string()
            .max(64)
            .optional()
            .describe("The edition's test key: the test checkout's catalog."),
        }),
      },
      responses: {
        200: {
          description: "The catalog",
          content: { "application/json": { schema: ticketCheckoutSchema } },
        },
        ...errors(400, 403, 404, 409, 503),
      },
    }),
    async (c) => {
      const q = c.req.valid("query");
      if (q.testKey !== undefined) {
        const out = await ticketCheckout(deps.db, deps.core, c.req.valid("param").id, {
          ...(q.edition !== undefined ? { editionId: q.edition } : {}),
          ...(q.locale !== undefined ? { locale: q.locale } : {}),
          test: { key: q.testKey, secret: deps.testCheckout.secret },
        });
        c.header("cache-control", "private, no-store");
        return c.json(out, 200);
      }
      const out = await checkout({
        eventId: c.req.valid("param").id,
        ...(q.edition !== undefined ? { editionId: q.edition } : {}),
        ...(q.locale !== undefined ? { locale: q.locale } : {}),
      });
      c.header("cache-control", `public, max-age=${CHECKOUT_TTL_MS / 1000}`);
      return c.json(out, 200);
    },
  );
}
