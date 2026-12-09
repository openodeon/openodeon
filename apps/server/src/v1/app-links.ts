/**
 * App links: what an app asks on its first launch. Public, with no session, like
 * device registration. The page, the store tap and the association files are outside `/v1`
 * (`app-link-page.ts`).
 *
 *   POST /v1/app/link-claim?event=    the target of a link tapped before the install, or null
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { ServiceError } from "@openodeon/core";
import { clientAddress } from "../client-address.ts";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";

const claimQuery = z.object({
  event: z.uuid().openapi({ description: "The event the app shows" }),
});

const claimedSchema = z
  .object({
    link: z.string().nullable().openapi({
      description:
        "The target to open, as the scheme writes it after `<scheme>://` (`session/<id>`, `map/<id>?feature=<id>`); null to open the app's home",
    }),
  })
  .openapi("AppLinkClaim");

/** The first launch's claim of the link tapped before the install. Public. */
export function appLinkRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "appLinks">) {
  app.openapi(
    createRoute({
      method: "post",
      path: "/app/link-claim",
      operationId: "app.linkClaim",
      tags: ["app"],
      summary: "The link an app opens on its first launch",
      description:
        "Public. Called once, on an iOS app's first launch. When someone tapped the App Store button of one of the event's links within the last hour, from the same network address (an IPv6 address by its /64), and every such tap names the same target, answers that target and forgets the taps. Otherwise, or while the operator has matching off, answers `null`. The address is read from `X-Forwarded-For` and is never stored. 20 calls per address in 10 minutes (429 `rate_limited`, with `Retry-After`). `503 organization_suspended` while the event's organization is suspended. Never cached.",
      ...access.public,
      request: { query: claimQuery },
      responses: {
        200: {
          description: "The target, or null",
          content: { "application/json": { schema: claimedSchema } },
        },
        ...errors(400, 404, 429, 503),
      },
    }),
    async (c) => {
      c.header("cache-control", "no-store");
      try {
        const link = await deps.appLinks.claim(c.req.valid("query").event, clientAddress(c));
        return c.json({ link }, 200);
      } catch (err) {
        if (err instanceof ServiceError && typeof err.details.retryAfter === "number") {
          c.header("retry-after", String(err.details.retryAfter));
        }
        throw err;
      }
    },
  );
}
