/**
 * What the operator of the install decides about builds, for instance admins signed in
 * (a session, never a token):
 *
 *   GET  /v1/instance/build-agents                    the agents
 *   POST /v1/instance/build-agents                    issues one; its token is shown once
 *   POST /v1/instance/build-agents/{id}/revoke
 *   PUT  /v1/instance/app-identity/ring?event=        the rollout ring of an event's apps
 *   GET  /v1/instance/build-rollouts
 *   POST /v1/instance/build-rollouts                  builds a shell version for every app of a ring
 *   POST /v1/instance/build-rollouts/{id}/stop        the manual stop
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  buildAgentInputSchema,
  buildAgentSchema,
  eventOrg,
  listSchema,
  operatorCaller,
  rolloutInputSchema,
  rolloutResultSchema,
  rolloutSchema,
  setAppRing,
} from "@openodeon/core";
import { APP_RINGS } from "@openodeon/schema";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";

const json = <T extends z.ZodType>(s: T, description: string) => ({
  description,
  content: { "application/json": { schema: s } },
});
const body = <T extends z.ZodType>(s: T) => ({
  required: true,
  content: { "application/json": { schema: s } },
});
const needs = "An instance admin, signed in.";
const idParam = z.object({ id: z.string() });

export function instanceBuildRoutes(
  app: OpenAPIHono<V1Env>,
  deps: Pick<Container, "db" | "builds">,
) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/build-agents",
      operationId: "instance.listBuildAgents",
      tags: ["instance"],
      summary: "The install's build agents",
      description: needs,
      ...access.instanceAdmin,
      responses: {
        200: json(listSchema(buildAgentSchema, "BuildAgentList"), "Agents"),
        ...errors(401, 403),
      },
    }),
    async (c) => c.json({ items: await deps.builds.agents.listAgents(), nextCursor: null }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/instance/build-agents",
      operationId: "instance.createBuildAgent",
      tags: ["instance"],
      summary: "Issue a build agent's token",
      description: `${needs} The token is in this answer only; the server keeps its hash. An agent builds for every organization of the install.`,
      ...access.instanceAdmin,
      request: { body: body(buildAgentInputSchema) },
      responses: {
        201: json(
          z.object({ agent: buildAgentSchema, token: z.string() }).openapi("BuildAgentIssued"),
          "The agent and its token",
        ),
        ...errors(400, 401, 403),
      },
    }),
    async (c) => {
      const out = await deps.builds.agents.createAgent(c.get("userId"), c.req.valid("json"));
      c.header("cache-control", "no-store");
      return c.json(out, 201);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/instance/build-agents/{id}/revoke",
      operationId: "instance.revokeBuildAgent",
      tags: ["instance"],
      summary: "Revoke a build agent",
      description: `${needs} Its token stops at once; a build it holds goes back to the queue when its lease runs out.`,
      ...access.instanceAdmin,
      request: { params: idParam },
      responses: { 200: json(buildAgentSchema, "The agent"), ...errors(401, 403, 404) },
    }),
    async (c) => c.json(await deps.builds.agents.revokeAgent(c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/instance/app-identity/ring",
      operationId: "instance.setAppRing",
      tags: ["instance"],
      summary: "Put an event's apps in a rollout ring",
      description: `${needs} \`internal\`, \`canary\` or \`general\`. Recorded in the event's organization's audit log.`,
      ...access.instanceAdmin,
      request: {
        query: z.object({ event: z.string().describe("The event whose apps these are.") }),
        body: body(z.object({ ring: z.enum(APP_RINGS) })),
      },
      responses: {
        200: json(z.object({ ring: z.enum(APP_RINGS) }).openapi("AppRing"), "The ring"),
        ...errors(400, 401, 403, 404),
      },
    }),
    async (c) => {
      const { event: eventId } = c.req.valid("query");
      const { ring } = c.req.valid("json");
      const orgId = await eventOrg(deps.db, eventId);
      await setAppRing(
        deps.db,
        operatorCaller(orgId, c.get("userId"), c.get("requestId")),
        eventId,
        ring,
      );
      return c.json({ ring }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/build-rollouts",
      operationId: "instance.listBuildRollouts",
      tags: ["instance"],
      summary: "Rollouts of app shells, newest first",
      description: needs,
      ...access.instanceAdmin,
      responses: {
        200: json(listSchema(rolloutSchema, "BuildRolloutList"), "Rollouts"),
        ...errors(401, 403),
      },
    }),
    async (c) => c.json({ items: await deps.builds.rollouts.list(), nextCursor: null }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/instance/build-rollouts",
      operationId: "instance.createBuildRollout",
      tags: ["instance"],
      summary: "Roll a shell version out to the apps of a ring",
      description: `${needs} Starts a build of \`shellVersion\` for every app of \`ring\` on each platform, in each app's organization with you as the actor. Apps a build cannot start for are listed in \`skipped\` with why.`,
      ...access.instanceAdmin,
      request: { body: body(rolloutInputSchema) },
      responses: { 201: json(rolloutResultSchema, "The rollout"), ...errors(400, 401, 403) },
    }),
    async (c) =>
      c.json(
        await deps.builds.rollouts.create(c.get("userId"), c.req.valid("json"), c.get("requestId")),
        201,
      ),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/instance/build-rollouts/{id}/stop",
      operationId: "instance.stopBuildRollout",
      tags: ["instance"],
      summary: "Stop a rollout",
      description: `${needs} Its builds no agent has claimed are cancelled and none is claimed after. Builds in progress finish.`,
      ...access.instanceAdmin,
      request: { params: idParam },
      responses: { 200: json(rolloutSchema, "The rollout"), ...errors(401, 403, 404) },
    }),
    async (c) =>
      c.json(
        await deps.builds.rollouts.stop(
          c.get("userId"),
          c.req.valid("param").id,
          c.get("requestId"),
        ),
        200,
      ),
  );
}
