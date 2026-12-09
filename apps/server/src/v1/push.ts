/**
 * Push notifications beyond their resource, for staff. Drafts are the generic
 * `push-notifications` resource (content.ts, `push:write`). Here:
 *
 *   POST   /v1/push-notifications/{id}/send        send a draft now            push:send
 *   POST   /v1/push-notifications/{id}/schedule    send a draft later          push:send
 *   POST   /v1/push-notifications/{id}/cancel      stop a scheduled or sending push:send
 *   POST   /v1/push-notifications/{id}/test        a draft to one install now  push:send
 *   GET    /v1/push-notifications/{id}/deliveries  results per install         content:read
 *   POST   /v1/push/audience?event=                how many an audience reaches content:read
 *   GET    /v1/push-credentials?event=             what is configured          settings:manage
 *   PUT    /v1/push-credentials/{platform}?event=  store a credential       credentials:manage
 *   DELETE /v1/push-credentials/{platform}?event=  remove it                credentials:manage
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  apnsCredentialInputSchema,
  fcmCredentialInputSchema,
  pushCredentialsSchema,
  pushOperations,
  pushScheduleSchema,
  pushSendSchema,
  pushTestResultSchema,
  pushTestSchema,
  resourceOperations,
} from "@openodeon/core";
import type { Context } from "hono";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";
import { callerOf } from "./org.ts";

const json = <T extends z.ZodType>(schema: T, description: string) => ({
  description,
  content: { "application/json": { schema } },
});
const body = <T extends z.ZodType>(schema: T) => ({
  required: true,
  content: { "application/json": { schema } },
});

export function pushRoutes(
  app: OpenAPIHono<V1Env>,
  deps: Pick<Container, "push" | "pushCredentials">,
) {
  const resource = resourceOperations()
    .find((r) => r.name === "push-notifications")!
    .operations.find((o) => o.name === "get")!.output!;
  const idParam = z.object({ id: z.string() });
  const transitions = [
    {
      name: "send",
      summary: "Send a draft now",
      description:
        "Needs `push:send`. The draft becomes `sending` and goes out at once to its audience as it is now. Fails with 409 `notification_not_draft` unless it is a draft, and 422 `push_text_missing` without a title in the event's default locale.",
      schema: pushSendSchema,
      run: (c: Context<V1Env>, id: string, input: never) => deps.push.send(callerOf(c), id, input),
    },
    {
      name: "schedule",
      summary: "Schedule a draft",
      description:
        "Needs `push:send`. The draft becomes `scheduled` for `sendAt` (UTC, in the future; default the draft's own `sendAt`) and goes out then to its audience as it is at that time. 409 `notification_not_draft`, 422 `push_text_missing` or `send_at_past`.",
      schema: pushScheduleSchema,
      run: (c: Context<V1Env>, id: string, input: never) =>
        deps.push.schedule(callerOf(c), id, input),
    },
    {
      name: "cancel",
      summary: "Cancel a scheduled or sending notification",
      description:
        "Needs `push:send`. It becomes `cancelled`, for good: installs not reached yet are not. 409 `notification_not_active` for any other state.",
      schema: pushSendSchema,
      run: (c: Context<V1Env>, id: string, input: never) =>
        deps.push.cancel(callerOf(c), id, input),
    },
  ] as const;
  for (const t of transitions) {
    app.openapi(
      createRoute({
        method: "post",
        path: `/push-notifications/{id}/${t.name}`,
        operationId: `pushNotifications.${t.name}`,
        tags: ["push-notifications"],
        summary: t.summary,
        description: `${t.description} Recorded in the audit log. Not open to MCP or API tokens: a person sends.`,
        ...access.member("push:send"),
        request: { params: idParam, body: { ...body(t.schema), required: false } },
        responses: {
          200: json(resource, "The notification"),
          ...errors(400, 401, 403, 404, 409, 412, 422),
        },
      }),
      (async (c: Context<V1Env>) => {
        // The body is optional: no body is `{}`.
        const raw = await c.req.text();
        let value: unknown = {};
        try {
          if (raw.trim()) value = JSON.parse(raw);
        } catch {
          return c.json({ error: { code: "invalid_body" } }, 400);
        }
        const parsed = t.schema.safeParse(value);
        if (!parsed.success) {
          const field = parsed.error.issues[0]?.path.map(String).join(".");
          return c.json({ error: { code: "invalid_body", ...(field ? { field } : {}) } }, 400);
        }
        return c.json(await t.run(c, c.req.param("id")!, parsed.data as never), 200);
      }) as never,
    );
  }

  app.openapi(
    createRoute({
      method: "post",
      path: "/push-notifications/{id}/test",
      operationId: "pushNotifications.test",
      tags: ["push-notifications"],
      summary: "Send a notification's text to one install now",
      description:
        "Needs `push:send`. Sends the notification as it is now, in any state, to one install of its event, marked `test` in the payload, and answers what APNs or FCM said. Changes nothing on the notification. 404 `device_not_found`, 422 `device_has_no_token` or `push_text_missing`. Recorded in the audit log.",
      ...access.member("push:send"),
      request: { params: idParam, body: body(pushTestSchema) },
      responses: {
        200: json(pushTestResultSchema, "What the transport said"),
        ...errors(400, 401, 403, 404, 422),
      },
    }),
    async (c) =>
      c.json(await deps.push.test(callerOf(c), c.req.valid("param").id, c.req.valid("json")), 200),
  );

  const [audienceOp, deliveriesOp] = pushOperations();
  app.openapi(
    createRoute({
      method: "get",
      path: "/push-notifications/{id}/deliveries",
      operationId: "pushNotifications.listDeliveries",
      tags: ["push-notifications"],
      summary: "A notification's results per install",
      description:
        "Needs `content:read`. One entry per install the notification went to, by install id: the platform, the locale of its text, `status` (`pending`, `in_flight`, `sent`, `failed`, `invalid` when the token was dead, `cancelled`), the error code and attempts. Returns `{ items, nextCursor }`.",
      ...access.member(deliveriesOp!.permission),
      request: {
        params: idParam,
        query: (deliveriesOp!.input as z.ZodObject).omit({ id: true }),
      },
      responses: {
        200: json(deliveriesOp!.output!, "A page of deliveries"),
        ...errors(400, 401, 403, 404),
      },
    }),
    async (c) =>
      c.json(
        (await deps.push.deliveries(callerOf(c), {
          ...c.req.valid("query"),
          id: c.req.valid("param").id,
        } as never)) as never,
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/push/audience",
      operationId: "push.getAudience",
      tags: ["push-notifications"],
      summary: "How many installs an audience reaches",
      description:
        "Needs `content:read`. Counts the event's installs with a push token and notifications allowed that the audience takes, by platform and by reported locale.",
      ...access.member(audienceOp!.permission),
      request: {
        query: z.object({ event: z.string().describe("The event (uuid).") }),
        body: body((audienceOp!.input as z.ZodObject).omit({ event: true })),
      },
      responses: {
        200: json(audienceOp!.output!, "The audience's size"),
        ...errors(400, 401, 403, 422),
      },
    }),
    async (c) =>
      c.json(
        (await deps.push.audience(callerOf(c), {
          ...(c.req.valid("json") as object),
          event: c.req.valid("query").event,
        })) as never,
        200,
      ),
  );

  const eventQuery = z.object({ event: z.string().describe("The event (uuid).") });
  const platformParam = z.object({ platform: z.enum(["ios", "android"]) });
  const credentialsText =
    "Not open to MCP or API tokens. Secrets are never returned, logged or recorded: answers carry the public parts only.";

  app.openapi(
    createRoute({
      method: "get",
      path: "/push-credentials",
      operationId: "pushCredentials.get",
      tags: ["push-credentials"],
      summary: "An event's push credentials, without their secrets",
      description: `Needs \`settings:manage\`. ${credentialsText} \`readable: false\` means it was stored under another secrets key and must be entered again.`,
      ...access.member("settings:manage"),
      request: { query: eventQuery },
      responses: {
        200: json(pushCredentialsSchema, "What is configured"),
        ...errors(401, 403, 404),
      },
    }),
    async (c) =>
      c.json(await deps.pushCredentials.get(callerOf(c), c.req.valid("query").event), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/push-credentials/{platform}",
      operationId: "pushCredentials.put",
      tags: ["push-credentials"],
      summary: "Store an event's APNs or FCM credential",
      description: `Needs \`credentials:manage\`. ${credentialsText} \`ios\` takes \`{ keyId, teamId, bundleId, p8 }\` (an EC P-256 key), \`android\` takes \`{ serviceAccount }\` (the service account JSON, as an object or text, with an RSA key). 422 \`invalid_credential\` with \`field\`. Replaces what was there.`,
      ...access.member("credentials:manage"),
      request: {
        params: platformParam,
        query: eventQuery,
        body: body(z.union([apnsCredentialInputSchema, fcmCredentialInputSchema])),
      },
      responses: {
        200: json(pushCredentialsSchema, "What is configured"),
        ...errors(400, 401, 403, 404, 422),
      },
    }),
    async (c) => {
      const p = c.req.valid("param");
      const q = c.req.valid("query");
      return c.json(
        await deps.pushCredentials.put(callerOf(c), q.event, p.platform, c.req.valid("json")),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/push-credentials/{platform}",
      operationId: "pushCredentials.delete",
      tags: ["push-credentials"],
      summary: "Remove an event's APNs or FCM credential",
      description: `Needs \`credentials:manage\`. ${credentialsText}`,
      ...access.member("credentials:manage"),
      request: { params: platformParam, query: eventQuery },
      responses: { 204: { description: "Removed" }, ...errors(401, 403, 404) },
    }),
    async (c) => {
      const p = c.req.valid("param");
      await deps.pushCredentials.remove(callerOf(c), c.req.valid("query").event, p.platform);
      return c.body(null, 204);
    },
  );
}
