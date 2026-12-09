/**
 * The website's hits. Public, with no session, like the submit path of website forms:
 * the site's `POST /_/hit` forwards here with the visitor's address appended to
 * `X-Forwarded-For`, which the server trusts through `ODEON_TRUSTED_PROXIES`.
 *
 *   POST /v1/hits?event=     one page view, impression, click, ticket click or map open
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { HIT_BODY_MAX, hitSchema, ServiceError } from "@openodeon/core";
import { bodyLimit } from "hono/body-limit";
import { clientAddress } from "../client-address.ts";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors, fail } from "./errors.ts";

export function hitRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "hits">) {
  app.post(
    "/hits",
    bodyLimit({ maxSize: HIT_BODY_MAX, onError: (c) => fail(c, 413, "payload_too_large") }),
  );
  app.openapi(
    createRoute({
      method: "post",
      path: "/hits",
      operationId: "hits.record",
      tags: ["insights"],
      summary: "Count one hit of the website",
      description:
        "Public: the website forwards what its pages send to `/_/hit`, with `event` the event of the host the page came from. `m` is a metric of the web surface with its kind `k` and ref id `id` (none for `ticket_click` and `map_open`); a `page_view` may carry the entity a detail page shows (`view`) and its referrer (`ref`, a host or a `utm_source`). Answers 204 whether the hit was counted or dropped: a user agent that names a bot, and an event whose site is not published or does not measure, count nothing. The visitor's address is read from `X-Forwarded-For`; it and the user agent are hashed with a daily salt to count the day's visitors and never stored. At most 1 KB (413), and 600 hits per address in 10 minutes (429 `rate_limited`, with `Retry-After`). Never cached.",
      ...access.public,
      request: {
        query: z.object({ event: z.uuid().describe("The event whose site the hit came to.") }),
        body: { required: true, content: { "application/json": { schema: hitSchema } } },
      },
      responses: {
        204: { description: "Counted, or dropped" },
        ...errors(400, 404, 413, 429, 503),
      },
    }),
    async (c) => {
      c.header("cache-control", "no-store");
      try {
        await deps.hits.record(c.req.valid("query").event, c.req.valid("json"), {
          address: clientAddress(c),
          userAgent: c.req.header("user-agent") ?? null,
        });
      } catch (err) {
        if (err instanceof ServiceError && typeof err.details.retryAfter === "number") {
          c.header("retry-after", String(err.details.retryAfter));
        }
        throw err;
      }
      return c.body(null, 204);
    },
  );
}
