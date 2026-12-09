/**
 * `GET /v1/audit`: the active organization's audit log, newest first. Read-only and
 * needs `audit:read` (owners and admins). Filters by entity, actor, source, action and time; the
 * same cursor pagination as every list. Entries name the actor and the entity as they are now.
 */
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import {
  auditLogPageSchema,
  auditLogQuerySchema,
  LIST_LIMIT_DEFAULT,
  listAuditLog,
} from "@openodeon/core";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";
import { withLimitDefault } from "./openapi.ts";
import { callerOf } from "./org.ts";

export function auditRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "db">) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/audit",
      operationId: "audit.list",
      tags: ["audit"],
      summary: "The organization's audit log, newest first",
      description:
        "Needs `audit:read`. Every write through the admin, the API, MCP, jobs and the `odeon` CLI, sign-ins, membership and organization changes, and refused permission checks (`access.denied`).",
      ...access.member("audit:read"),
      request: { query: withLimitDefault(auditLogQuerySchema, LIST_LIMIT_DEFAULT) },
      responses: {
        200: {
          description: "A page of entries",
          content: { "application/json": { schema: auditLogPageSchema } },
        },
        ...errors(400, 401, 403),
      },
    }),
    async (c) => c.json(await listAuditLog(deps.db, callerOf(c), c.req.valid("query")), 200),
  );
}
