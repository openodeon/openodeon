/**
 * `GET /v1/insights?event=&section=&from=&to=&edition=`: one section of an event's usage counters
 * over a range of local days, in the time zone of `edition` or of the current edition. Needs
 * `insights:read` (owners, admins and editors, and tokens with the scope).
 */
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { insightsQuerySchema, insightsSchema, readInsights } from "@openodeon/core";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";
import { callerOf } from "./org.ts";

export function insightsRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "db">) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/insights",
      operationId: "insights.get",
      tags: ["insights"],
      summary: "One section of an event's usage counters",
      description:
        "Needs `insights:read`. `overview`: installs and their splits, active installs, sessions and their length, the hourly curve. `content`: views and favorites per session, participant, place and article, views per screen and page. `partners`: impressions, reach, views, clicks and click rate per partner, by day and by surface, with the promos naming it on their own lines (`partner` narrows to one). `promos`: impressions, clicks and click rate per promo, by surface, by slot and by day; with `edition`, the promos with an entry in it (`promo` narrows to one). `push`: recipients and opens per notification, and the share of installs with notifications on. `website`: page views, daily visitors, referrers, ticket clicks. Counters are kept by UTC hour and read in local days and hours of the time zone of `edition`, else of the current edition; `from` and `to` are included, at most 366 days. Counters naming nothing live of the event are left out.",
      ...access.member("insights:read"),
      request: { query: insightsQuerySchema },
      responses: {
        200: {
          description: "The section",
          content: { "application/json": { schema: insightsSchema } },
        },
        ...errors(400, 401, 403, 404),
      },
    }),
    async (c) => c.json(await readInsights(deps.db, callerOf(c), c.req.valid("query")), 200),
  );
}
