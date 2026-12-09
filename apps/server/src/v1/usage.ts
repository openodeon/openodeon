/**
 * `GET /v1/usage`: the active organization's limits, what counts against each, and its next
 * editions, as the operator API answers `GET /v1/instance/organizations/{id}/usage`.
 * Read-only, for callers with `content:read` (every role): only the operator changes limits.
 */
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import { organizationUsage, organizationUsageSchema } from "@openodeon/core";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";

export function usageRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "db" | "live">) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/usage",
      operationId: "usage.get",
      tags: ["usage"],
      summary: "The organization's limits and usage",
      description:
        "Needs `content:read` in the active organization. A limit is null when there is none. The operator of the install sets them; past one, the call that would add fails with `403 limit_reached` and `limit` naming it. `live_streams` counts the streams of the server process that answered.",
      ...access.member("content:read"),
      responses: {
        200: {
          description: "Limits, usage and next editions",
          content: { "application/json": { schema: organizationUsageSchema } },
        },
        ...errors(401, 403),
      },
    }),
    async (c) => {
      return c.json(
        await organizationUsage(deps.db, c.get("orgId"), {
          liveStreams: (org) => deps.live?.orgStreams(org) ?? 0,
        }),
        200,
      );
    },
  );
}
