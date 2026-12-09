/**
 * Sessions beyond their resource. Sessions are the generic `sessions` resource (content.ts). Here:
 *
 *   POST /v1/sessions/{id}/duplicate    a draft copy of a session in its edition   content:write
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { duplicateSession, sessionOperations } from "@openodeon/core";
import type { Context } from "hono";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";
import { callerOf } from "./org.ts";

export function sessionRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "db" | "services">) {
  const duplicate = sessionOperations().find((o) => o.name === "duplicate")!;
  app.openapi(
    createRoute({
      method: "post",
      path: duplicate.http.path,
      operationId: "sessions.duplicate",
      tags: ["sessions"],
      summary: "Duplicate a session (Session)",
      description:
        "Needs `content:write`. Creates a copy of the session at the end of its edition's sessions, as a draft that is neither cancelled nor postponed, with the same activities, participants, label, place, category, times, admission, tags and links. A block of films screened twice is the same list in two sessions: duplicate it, then change the copy's times.",
      ...access.member(duplicate.permission, ...duplicate.alsoAllowed),
      request: { params: z.object({ id: z.string() }) },
      responses: {
        201: {
          description: "The copy",
          content: { "application/json": { schema: duplicate.output! } },
        },
        ...errors(401, 403, 404, 422),
      },
    }),
    (async (c: Context<V1Env>) =>
      c.json(
        await duplicateSession(deps.db, deps.services, callerOf(c), { id: c.req.param("id") }),
        201,
      )) as never,
  );
}
