/**
 * `GET` and `PUT /v1/mail-identity`: the name and reply address of the mail sent on the active
 * organization's behalf: invitations and form notifications. Every member reads
 * it; owners and admins (`members:manage`) write it. The sender address stays the install's.
 */
import { createRoute, type OpenAPIHono } from "@hono/zod-openapi";
import {
  getMailIdentity,
  mailIdentityInputSchema,
  mailIdentitySchema,
  setMailIdentity,
} from "@openodeon/core";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";
import { callerOf } from "./org.ts";

export function mailIdentityRoutes(app: OpenAPIHono<V1Env>, deps: Pick<Container, "db">) {
  const answer = {
    description: "The organization's mail identity",
    content: { "application/json": { schema: mailIdentitySchema } },
  };

  app.openapi(
    createRoute({
      method: "get",
      path: "/mail-identity",
      operationId: "mailIdentity.get",
      tags: ["organization"],
      summary: "The name and reply address of the organization's mail",
      description:
        "What invitations and form notifications sent on the organization's behalf carry: `fromName` with the install's sender address, and `Reply-To`. A form's own reply address (the visitor's) goes first on its notifications. Sign-in codes keep the install's identity. Needs `content:read`, which every role holds.",
      ...access.member("content:read"),
      responses: { 200: answer, ...errors(401, 403) },
    }),
    async (c) => c.json(await getMailIdentity(deps.db, callerOf(c)), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/mail-identity",
      operationId: "mailIdentity.set",
      tags: ["organization"],
      summary: "Set the name and reply address of the organization's mail",
      description:
        "Needs `members:manage` (owners and admins). Both fields are given; null removes one. A name with a line break or another control character, or a reply address that is not one plain address, is `400 invalid_body`.",
      ...access.member("members:manage"),
      request: {
        body: {
          required: true,
          content: { "application/json": { schema: mailIdentityInputSchema } },
        },
      },
      responses: { 200: answer, ...errors(400, 401, 403) },
    }),
    async (c) => c.json(await setMailIdentity(deps.db, callerOf(c), c.req.valid("json")), 200),
  );
}
