/**
 * The operator API: what a console that runs several clients on this install calls, with
 * an operator token or as a signed-in instance admin (`requireOperator`).
 *
 *   GET  /v1/instance                                               the install at a glance
 *   GET  /v1/instance/organizations?cursor=&limit=&q=
 *   POST /v1/instance/organizations                                 creates one, invites its owner
 *   GET  /v1/instance/organizations/{id}
 *   POST /v1/instance/organizations/{id}/suspend                    dark everywhere
 *   POST /v1/instance/organizations/{id}/resume
 *   GET  /v1/instance/organizations/{id}/members
 *   POST /v1/instance/organizations/{id}/owners                     invites another owner
 *   POST /v1/instance/organizations/{id}/invitations/{invitationId}/resend
 *   GET  /v1/instance/organizations/{id}/usage                      limits, usage, next editions
 *   PUT  /v1/instance/organizations/{id}/limits                     overrides; null removes one
 *   GET  /v1/instance/organizations/{id}/events                     its events and their products
 *   PUT  /v1/instance/organizations/{id}/events/{eventId}/products  site, app; null removes one
 *   GET  /v1/instance/organizations/{id}/mcp                        its MCP switch and scopes
 *   PUT  /v1/instance/organizations/{id}/mcp                        sets them
 *   GET  /v1/instance/organizations/{id}/mail                       its mail name and reply address
 *   GET  /v1/instance/organizations/{id}/domains                    its websites' hostnames
 *   GET  /v1/instance/organizations/{id}/audit                   its audit log
 *   POST /v1/instance/organizations/{id}/exports                    starts an export
 *   GET  /v1/instance/organizations/{id}/exports/{exportId}         with a signed downloadUrl
 *   GET  /v1/instance/exports/{exportId}/archive?expires=&signature= the archive, no token
 *   DELETE /v1/instance/organizations/{id}                          { confirmSlug, exportId, movedTo? }
 *   GET  /v1/instance/organizations/{id}/deletion                   the record that outlives it
 *   PUT  /v1/instance/organizations/{id}/deletion/moved-to          where its apps go
 *   POST /v1/instance/organizations/{id}/support-access             a time-boxed membership
 *
 * Mutating calls take `Idempotency-Key`: a repeat by the same caller with the same key answers
 * what the first call answered (`Idempotent-Replayed: true`), for a day. Every change writes an
 * `operator` entry in the organization's audit log.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import {
  deleteInputSchema,
  movedToInputSchema,
  organizationDeletionSchema,
  organizationExportSchema,
  supportAccessSchema,
  supportInputSchema,
  type OrganizationExport,
  auditLogPageSchema,
  auditLogQuerySchema,
  LIST_LIMIT_DEFAULT,
  limitsInputSchema,
  eventProductsInputSchema,
  instanceProductsSchema,
  organizationEventProducts,
  organizationEventProductsPageSchema,
  organizationEventProductsSchema,
  readInstanceProducts,
  describeLicense,
  instanceLicenseSchema,
  organizationWhiteLabelInputSchema,
  organizationWhiteLabelSchema,
  setEventProducts,
  mailIdentitySchema,
  organizationMcpInputSchema,
  organizationMcpSchema,
  readInstanceMcp,
  listAuditLog,
  listSchema,
  organizationDomains,
  organizationUsage,
  organizationUsageSchema,
  setOrganizationLimits,
  organizationInputSchema,
  organizationListQuerySchema,
  organizationMembersSchema,
  organizationPageSchema,
  organizationSchema,
  ownerInputSchema,
  suspendInputSchema,
  type OperatorActor,
} from "@openodeon/core";
import { withOrg, type Db } from "@openodeon/db";
import { sql } from "drizzle-orm";
import type { Context, MiddlewareHandler } from "hono";
import { createMiddleware } from "hono/factory";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { Container } from "../container.ts";
import type { Config } from "../config.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors, fail } from "./errors.ts";
import { withLimitDefault } from "./openapi.ts";

/**
 * What the operator API reads of the container: export archives are read from `storage` for their
 * download, and `config` names the install's public origin and the auth secret, which signs export
 * download links.
 */
type InstanceDeps = Pick<
  Container,
  "db" | "organizations" | "release" | "live" | "siteOptions" | "storage" | "config" | "license"
>;

/** How long a download link of an export works, at most. */
const DOWNLOAD_LINK_SECONDS = 3600;

function downloadSignature(secret: string, exportId: string, expires: number): string {
  return createHmac("sha256", `odeon-export-download:${secret}`)
    .update(`${exportId}.${expires}`)
    .digest("base64url");
}

/** The export with a fresh signed link while its archive can be downloaded. */
function withDownloadUrl(e: OrganizationExport, config: Config): OrganizationExport {
  const until = Date.parse(e.expiresAt);
  if (e.status !== "done" || until <= Date.now()) return { ...e, downloadUrl: null };
  const expires = Math.min(
    Math.floor(Date.now() / 1000) + DOWNLOAD_LINK_SECONDS,
    Math.floor(until / 1000),
  );
  const base = config.baseUrl.replace(/\/+$/, "");
  const sig = downloadSignature(config.authSecret, e.id, expires);
  return {
    ...e,
    downloadUrl: `${base}/v1/instance/exports/${e.id}/archive?expires=${expires}&signature=${sig}`,
  };
}

const json = <T extends z.ZodType>(s: T, description: string) => ({
  description,
  content: { "application/json": { schema: s } },
});
const body = <T extends z.ZodType>(s: T, required = true) => ({
  required,
  content: { "application/json": { schema: s } },
});
const needs = "An operator token, or an instance admin signed in.";
const mutates = `${needs} Takes \`Idempotency-Key\`: a repeat with the same key answers what the first call answered.`;
const idParam = z.object({ id: z.string() });
const idempotencyHeader = z.object({
  "idempotency-key": z.string().optional().openapi({
    description:
      "Up to 200 letters, digits, `.`, `_`, `:` and `-` (a uuid): a repeat by the same caller with the same key within a day answers what the first call answered, with `Idempotent-Replayed: true`.",
  }),
});

export const organizationDomainsSchema = listSchema(
  z.object({
    hostname: z.string().describe("The full name of a custom row, the label of the platform row."),
    host: z
      .string()
      .nullable()
      .describe(
        "The name the site answers at: the label under the install's base domain for the platform row, null without one.",
      ),
    kind: z.enum(["platform", "custom"]),
    status: z.enum(["pending", "verified", "error"]),
    primary: z.boolean(),
    eventId: z.string(),
    eventSlug: z.string(),
  }),
  "OrganizationDomains",
);

export const instanceInfoSchema = z
  .object({
    release: z
      .string()
      .describe(
        "The server's release; the first 12 characters of its commit for a build of a commit that is not a release; `dev` for a development build.",
      ),
    migrationHead: z.int().describe("The newest database migration applied."),
    organizations: z.int(),
    live: z
      .object({
        streams: z.int().describe("Live streams this server process holds now."),
        cap: z.int().describe("The streams it takes at most; 0 without a live channel."),
      })
      .describe("Of the process that answered: each server process has its own."),
    storageBytes: z
      .number()
      .describe("Bytes of every organization's stored files, as their records count them."),
    mcp: z
      .object({
        enabled: z.boolean().describe("MCP and API clients on this install: the ceiling."),
        scopes: z
          .array(z.string())
          .nullable()
          .describe("The scopes every token is capped to; null for no cap."),
        orgDefault: z
          .boolean()
          .describe(
            "Whether an organization without a switch of its own has them while the install has (`odeon mcp enable --org-default on|off`).",
          ),
      })
      .describe("The install's MCP settings (`odeon mcp`); each organization's is its `mcp`."),
    products: instanceProductsSchema.describe(
      "The install's product settings (`odeon products`); each event's are at `GET .../organizations/{id}/events`.",
    ),
    license: instanceLicenseSchema
      .nullable()
      .describe(
        "The install's commercial license (`ODEON_LICENSE`); null without one. A valid one that gives `white_label` lets the operator take the openodeon attribution off an organization (`PUT .../organizations/{id}/white-label`).",
      ),
  })
  .openapi("InstanceInfo");

/** Who acts, as the audit log records it. */
export function operatorActor(c: Context<V1Env>): OperatorActor {
  const op = c.get("operator")!;
  return op.kind === "token"
    ? { userId: null, clientName: `operator-token:${op.name}`, requestId: c.get("requestId") }
    : { userId: op.userId, clientName: null, requestId: c.get("requestId") };
}

const IDEMPOTENCY_KEY = /^[A-Za-z0-9._:-]{1,200}$/;

/**
 * `Idempotency-Key` on the operator API's mutating calls. The first call with a key claims it
 * (`status` null), runs, and stores its answer unless the server failed (5xx), so a retry after a
 * failure runs again. A call with a key that is claimed and still running is `409
 * idempotency_key_in_use`; a key used on another route is `422 idempotency_key_reused`.
 */
export function idempotency(db: Db): MiddlewareHandler<V1Env> {
  return createMiddleware<V1Env>(async (c, next) => {
    const key = c.req.header("idempotency-key");
    if (c.req.method === "GET" || key === undefined) return next();
    if (!IDEMPOTENCY_KEY.test(key)) {
      return fail(c, 400, "invalid_idempotency_key", { field: "idempotency-key" });
    }
    const op = c.get("operator")!;
    const actor = op.kind === "token" ? `token:${op.tokenId}` : `user:${op.userId}`;
    const method = c.req.method;
    const path = c.req.path;
    await db.execute(sql`DELETE FROM operator_requests
      WHERE actor = ${actor} AND key = ${key} AND created_at < now() - interval '1 day'`);
    const claimed = await db.execute(sql`INSERT INTO operator_requests (actor, key, method, path)
      VALUES (${actor}, ${key}, ${method}, ${path}) ON CONFLICT DO NOTHING RETURNING key`);
    if (claimed.rows.length === 0) {
      const [prev] = (
        await db.execute(sql`SELECT method, path, status, body FROM operator_requests
          WHERE actor = ${actor} AND key = ${key}`)
      ).rows as { method: string; path: string; status: number | null; body: unknown }[];
      if (!prev) return fail(c, 409, "idempotency_key_in_use", { field: "idempotency-key" });
      if (prev.method !== method || prev.path !== path) {
        return fail(c, 422, "idempotency_key_reused", { field: "idempotency-key" });
      }
      if (prev.status === null) {
        return fail(c, 409, "idempotency_key_in_use", { field: "idempotency-key" });
      }
      c.header("idempotent-replayed", "true");
      if (prev.body === null) return c.body(null, prev.status as 204);
      return c.json(prev.body, prev.status as ContentfulStatusCode);
    }
    const forget = () =>
      db.execute(sql`DELETE FROM operator_requests WHERE actor = ${actor} AND key = ${key}`);
    try {
      await next();
    } catch (err) {
      await forget();
      throw err;
    }
    const res = c.res;
    if (res.status >= 500) {
      await forget();
      return;
    }
    const text = res.status === 204 ? "" : await res.clone().text();
    let stored: unknown = null;
    try {
      stored = text ? JSON.parse(text) : null;
    } catch {
      stored = null;
    }
    await db.execute(sql`UPDATE operator_requests
      SET status = ${res.status}, body = ${stored === null ? null : JSON.stringify(stored)}::jsonb
      WHERE actor = ${actor} AND key = ${key}`);
  });
}

/** Bytes of every organization's file records, each read through withOrg. */
async function storageBytes(db: Db): Promise<number> {
  const orgs = (await db.execute(sql`SELECT id FROM organizations ORDER BY id`)).rows as {
    id: string;
  }[];
  let total = 0;
  for (const { id } of orgs) {
    const [row] = await withOrg(
      db,
      id,
      async (tx) =>
        (await tx.execute(sql`SELECT coalesce(sum(size), 0)::float8 AS bytes FROM files`)).rows as {
          bytes: number;
        }[],
    );
    total += row?.bytes ?? 0;
  }
  return total;
}

export function instanceRoutes(app: OpenAPIHono<V1Env>, deps: InstanceDeps) {
  // `/instance/organizations/*` matches `/instance/organizations` too.
  app.use("/instance/organizations/*", (c, next) => idempotency(deps.db)(c, next));
  const orgs = () => deps.organizations;

  app.openapi(
    createRoute({
      method: "get",
      path: "/instance",
      operationId: "instance.info",
      tags: ["instance"],
      summary: "The install at a glance",
      description: needs,
      ...access.operator,
      responses: { 200: json(instanceInfoSchema, "The install"), ...errors(401, 403) },
    }),
    async (c) => {
      const { db, release, live } = deps;
      const [head] = (
        await db.execute(sql`SELECT coalesce(max(version), 0)::int AS v FROM odeon_migrations`)
      ).rows as { v: number }[];
      return c.json(
        {
          // Without ODEON_RELEASE the server names its builds by the repository's version
          // (`0.0.0`), which is not a release an operator can compare: an image of a commit
          // names the commit (ODEON_COMMIT, apps/server/Dockerfile).
          release: process.env.ODEON_RELEASE
            ? (release ?? "dev")
            : (process.env.ODEON_COMMIT?.slice(0, 12) ?? "dev"),
          migrationHead: head?.v ?? 0,
          organizations: await orgs().count(),
          live: { streams: live?.stats().subscribers ?? 0, cap: live?.capacity ?? 0 },
          storageBytes: await storageBytes(db),
          mcp: await readInstanceMcp(db),
          products: await readInstanceProducts(db),
          license: describeLicense(deps.license.token, new Date()),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/organizations",
      operationId: "instance.listOrganizations",
      tags: ["instance"],
      summary: "The install's organizations, by slug",
      description: needs,
      ...access.operator,
      request: { query: organizationListQuerySchema },
      responses: {
        200: json(organizationPageSchema, "A page of organizations"),
        ...errors(400, 401, 403),
      },
    }),
    async (c) => c.json(await orgs().list(c.req.valid("query")), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/instance/organizations",
      operationId: "instance.createOrganization",
      tags: ["instance"],
      summary: "Create an organization and invite its owner",
      description: `${mutates} The owner gets an invitation by mail (when the install sends mail); they sign in with that address by email code, which makes their account if they have none, and accept it in the admin. \`limits\` sets the organization's overrides with it. \`409 slug_taken\` when the slug is in use.`,
      ...access.operator,
      request: { headers: idempotencyHeader, body: body(organizationInputSchema) },
      responses: {
        201: json(organizationSchema, "The organization"),
        ...errors(400, 401, 403, 409, 422),
      },
    }),
    async (c) => c.json(await orgs().create(operatorActor(c), c.req.valid("json")), 201),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/organizations/{id}",
      operationId: "instance.getOrganization",
      tags: ["instance"],
      summary: "An organization",
      description: needs,
      ...access.operator,
      request: { params: idParam },
      responses: { 200: json(organizationSchema, "The organization"), ...errors(401, 403, 404) },
    }),
    async (c) => c.json(await orgs().get(c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/instance/organizations/{id}/suspend",
      operationId: "instance.suspendOrganization",
      tags: ["instance"],
      summary: "Suspend an organization",
      description: `${mutates} Its website answers a neutral 503 page; its feeds, live channel, public API and management API answer \`503 organization_suspended\`; its apps' snapshot pointer names a maintenance snapshot; it sends no push, starts no build and its jobs wait. Its members still sign in. Its domains and certificates stay. Suspending a suspended organization changes nothing.`,
      ...access.operator,
      request: {
        params: idParam,
        headers: idempotencyHeader,
        body: body(suspendInputSchema, false),
      },
      responses: {
        200: json(organizationSchema, "The organization"),
        ...errors(400, 401, 403, 404, 409, 422),
      },
    }),
    async (c) => {
      const input = await c.req.json().catch(() => ({}));
      return c.json(await orgs().suspend(operatorActor(c), c.req.valid("param").id, input), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/instance/organizations/{id}/resume",
      operationId: "instance.resumeOrganization",
      tags: ["instance"],
      summary: "Resume a suspended organization",
      description: `${mutates} Everything answers again at once (the website's and feeds' short caches aside), and its waiting jobs run within five minutes.`,
      ...access.operator,
      request: { params: idParam, headers: idempotencyHeader },
      responses: {
        200: json(organizationSchema, "The organization"),
        ...errors(401, 403, 404, 409, 422),
      },
    }),
    async (c) => c.json(await orgs().resume(operatorActor(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/organizations/{id}/members",
      operationId: "instance.listOrganizationMembers",
      tags: ["instance"],
      summary: "An organization's members and open invitations",
      description: needs,
      ...access.operator,
      request: { params: idParam },
      responses: {
        200: json(organizationMembersSchema, "Members, then people invited"),
        ...errors(401, 403, 404),
      },
    }),
    async (c) =>
      c.json({ items: await orgs().members(c.req.valid("param").id), nextCursor: null }, 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/instance/organizations/{id}/owners",
      operationId: "instance.addOrganizationOwner",
      tags: ["instance"],
      summary: "Invite another owner",
      description: `${mutates} Someone not yet a member is invited as owner (an open invitation for the address is renewed); a member becomes owner at once. \`409 already_owner\` when they are one.`,
      ...access.operator,
      request: { params: idParam, headers: idempotencyHeader, body: body(ownerInputSchema) },
      responses: {
        200: json(organizationSchema, "The organization, with its owners"),
        ...errors(400, 401, 403, 404, 409, 422),
      },
    }),
    async (c) =>
      c.json(
        await orgs().addOwner(operatorActor(c), c.req.valid("param").id, c.req.valid("json")),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/instance/organizations/{id}/invitations/{invitationId}/resend",
      operationId: "instance.resendOrganizationInvitation",
      tags: ["instance"],
      summary: "Send an open invitation again",
      description: `${mutates} Opens it for seven more days and mails it again. \`404 invitation_not_found\` for one that is not open.`,
      ...access.operator,
      request: {
        params: z.object({ id: z.string(), invitationId: z.string() }),
        headers: idempotencyHeader,
      },
      responses: { 204: { description: "Sent" }, ...errors(401, 403, 404, 409, 422) },
    }),
    async (c) => {
      const p = c.req.valid("param");
      await orgs().resendInvitation(operatorActor(c), p.id, p.invitationId);
      return c.body(null, 204);
    },
  );

  const usage = (id: string) => {
    const { db, live } = deps;
    return organizationUsage(db, id, { liveStreams: (org) => live?.orgStreams(org) ?? 0 });
  };

  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/organizations/{id}/usage",
      operationId: "instance.getOrganizationUsage",
      tags: ["instance"],
      summary: "An organization's limits, usage and next editions",
      description: `${needs} \`live_streams\` counts the streams of the process that answered. Cheap enough to ask for every organization: a handful of indexed reads of the organization's own rows.`,
      ...access.operator,
      request: { params: idParam },
      responses: { 200: json(organizationUsageSchema, "Usage"), ...errors(401, 403, 404) },
    }),
    async (c) => c.json(await usage(c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/instance/organizations/{id}/limits",
      operationId: "instance.setOrganizationLimits",
      tags: ["instance"],
      summary: "Set or remove an organization's limits",
      description: `${mutates} Each key given becomes the organization's limit; null removes its override, so the install's default (or none) applies again; keys not given stay. An organization already past a lowered limit keeps what it has and can add nothing more. Answers the usage with the new limits.`,
      ...access.operator,
      request: { params: idParam, headers: idempotencyHeader, body: body(limitsInputSchema) },
      responses: {
        200: json(organizationUsageSchema, "Usage, with the new limits"),
        ...errors(400, 401, 403, 404, 409, 422),
      },
    }),
    async (c) => {
      const id = c.req.valid("param").id;
      await setOrganizationLimits(deps.db, operatorActor(c), id, c.req.valid("json"));
      return c.json(await usage(id), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/organizations/{id}/events",
      operationId: "instance.listOrganizationEvents",
      tags: ["instance"],
      summary: "An organization's events and their products",
      description: `${needs} Every event not deleted, by slug, with its products (\`site\`, \`app\`): whether each is on, and whether the operator set it for the event (\`source: "event"\`) or the install's default applies (\`source: "default"\`, \`odeon products default\`).`,
      ...access.operator,
      request: { params: idParam },
      responses: {
        200: json(organizationEventProductsPageSchema, "Its events"),
        ...errors(401, 403, 404),
      },
    }),
    async (c) =>
      c.json(
        {
          items: await organizationEventProducts(deps.db, c.req.valid("param").id),
          nextCursor: null,
        },
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/instance/organizations/{id}/events/{eventId}/products",
      operationId: "instance.setEventProducts",
      tags: ["instance"],
      summary: "Turn an event's website or app on or off",
      description: `${mutates} \`site\` or \`app\` true or false sets the event's product; null removes the setting, so the install's default applies again; a product not given stays. A product off freezes it: its writes and publishing answer \`403 product_disabled\` with \`product\`, for members, API clients and MCP alike, while nothing of it is deleted, every read works and what is live stays live. Taking the site down, deleting, cancelling and the app's controls stay allowed. Turned on again, everything is as it was. \`404 event_not_found\` for an event that is not the organization's or is deleted.`,
      ...access.operator,
      request: {
        params: z.object({ id: z.string(), eventId: z.string() }),
        headers: idempotencyHeader,
        body: body(eventProductsInputSchema),
      },
      responses: {
        200: json(
          organizationEventProductsSchema,
          "The event, with its products as they now apply",
        ),
        ...errors(400, 401, 403, 404, 409, 422),
      },
    }),
    async (c) => {
      const p = c.req.valid("param");
      return c.json(
        await setEventProducts(deps.db, operatorActor(c), p.id, p.eventId, c.req.valid("json")),
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/organizations/{id}/mcp",
      operationId: "instance.getOrganizationMcp",
      tags: ["instance"],
      summary: "An organization's MCP and API clients",
      description: `${needs} The organization's own switch and scopes, and what applies under the install's settings. The same as the organization's \`mcp\`.`,
      ...access.operator,
      request: { params: idParam },
      responses: {
        200: json(organizationMcpSchema, "Its switch and scopes"),
        ...errors(401, 403, 404),
      },
    }),
    async (c) => c.json(await orgs().mcp(c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/instance/organizations/{id}/mcp",
      operationId: "instance.setOrganizationMcp",
      tags: ["instance"],
      summary: "Turn an organization's MCP and API clients on or off",
      description: `${mutates} The install's switch stays the ceiling: off there is off for every organization, and its scope list bounds every organization's. \`enabled\` true or false sets the organization's switch, null makes it follow the install's default for organizations again; \`scopes\` narrows the install's list, null takes it whole; a key not given stays. Switched off, the organization's existing tokens answer \`403 mcp_disabled\` at their next request and its members cannot authorize new clients. \`409 organization_deleting\` once it is being deleted.`,
      ...access.operator,
      request: {
        params: idParam,
        headers: idempotencyHeader,
        body: body(organizationMcpInputSchema),
      },
      responses: {
        200: json(organizationMcpSchema, "Its switch and scopes, as they now apply"),
        ...errors(400, 401, 403, 404, 409, 422),
      },
    }),
    async (c) =>
      c.json(
        await orgs().setMcp(operatorActor(c), c.req.valid("param").id, c.req.valid("json")),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/organizations/{id}/white-label",
      operationId: "instance.getOrganizationWhiteLabel",
      tags: ["instance"],
      summary: "Whether an organization goes without the openodeon attribution",
      description: `${needs} The operator's switch and whether it applies now. The same as the organization's \`whiteLabel\`.`,
      ...access.operator,
      request: { params: idParam },
      responses: {
        200: json(organizationWhiteLabelSchema, "Its switch, and whether it applies"),
        ...errors(401, 403, 404),
      },
    }),
    async (c) => c.json(await orgs().whiteLabel(c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/instance/organizations/{id}/white-label",
      operationId: "instance.setOrganizationWhiteLabel",
      tags: ["instance"],
      summary: "Take the openodeon attribution off an organization, or put it back",
      description: `${mutates} Every organization's website footer, ticket pages and ticket mails say "Built with openodeon". \`enabled\` true takes that off for this organization, and needs a commercial license on the install that gives \`white_label\` (\`ODEON_LICENSE\`): \`403 license_required\` without one. \`enabled\` false puts it back and needs none. When the license ends the attribution is back at once and the switch stays as it is (\`effective\` false). A website shows the change within a minute. \`409 organization_deleting\` once it is being deleted.`,
      ...access.operator,
      request: {
        params: idParam,
        headers: idempotencyHeader,
        body: body(organizationWhiteLabelInputSchema),
      },
      responses: {
        200: json(organizationWhiteLabelSchema, "Its switch, and whether it applies"),
        ...errors(400, 401, 403, 404, 409, 422),
      },
    }),
    async (c) =>
      c.json(
        await orgs().setWhiteLabel(operatorActor(c), c.req.valid("param").id, c.req.valid("json")),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/organizations/{id}/mail",
      operationId: "instance.getOrganizationMail",
      tags: ["instance"],
      summary: "The name and reply address of an organization's mail",
      description: `${needs} What invitations and form notifications sent on the organization's behalf carry: \`fromName\` with the install's sender address, and \`Reply-To\`. Its owners and admins set them in the admin (\`PUT /v1/mail-identity\`); the operator reads them. Sign-in codes keep the install's identity.`,
      ...access.operator,
      request: { params: idParam },
      responses: {
        200: json(mailIdentitySchema, "Its mail identity"),
        ...errors(401, 403, 404),
      },
    }),
    async (c) => c.json(await orgs().mailIdentity(c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/organizations/{id}/domains",
      operationId: "instance.listOrganizationDomains",
      tags: ["instance"],
      summary: "The hostnames of an organization's websites",
      description: `${needs} Every event's platform hostname and custom names, by event slug.`,
      ...access.operator,
      request: { params: idParam },
      responses: {
        200: json(organizationDomainsSchema, "Hostnames"),
        ...errors(401, 403, 404),
      },
    }),
    async (c) => {
      const items = await organizationDomains(deps.db, c.req.valid("param").id, {
        baseDomain: deps.siteOptions.baseDomain,
      });
      return c.json({ items, nextCursor: null }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/organizations/{id}/audit",
      operationId: "instance.listOrganizationAuditLog",
      tags: ["instance"],
      summary: "An organization's audit log, newest first",
      description: `${needs} As \`GET /v1/audit\` answers it for an owner, with the same filters and cursor, except entries about private resources (form submissions and their settings), which hold the organization's visitors' data.`,
      ...access.operator,
      request: {
        params: idParam,
        query: withLimitDefault(auditLogQuerySchema, LIST_LIMIT_DEFAULT),
      },
      responses: {
        200: json(auditLogPageSchema, "A page of entries"),
        ...errors(400, 401, 403, 404),
      },
    }),
    async (c) => {
      const id = c.req.valid("param").id;
      await orgs().get(id);
      const ctx = {
        orgId: id,
        userId: null,
        role: "owner",
        source: "job" as const,
        requestId: c.get("requestId"),
      };
      return c.json(
        await listAuditLog(deps.db, ctx, c.req.valid("query"), { hidePrivate: true }),
        200,
      );
    },
  );

  const exportParams = z.object({ id: z.string(), exportId: z.string() });

  app.openapi(
    createRoute({
      method: "post",
      path: "/instance/organizations/{id}/exports",
      operationId: "instance.createOrganizationExport",
      tags: ["instance"],
      summary: "Export an organization's data",
      description: `${mutates} Starts a job that writes one archive (a tar) of the organization's rows, its members' accounts, its open invitations and its files, which \`odeon org import\` takes into another install. Works on a suspended organization. The archive is stored outside the organization's own files and limits and removed after \`expiresAt\` (7 days). Poll \`GET .../exports/{exportId}\`. \`409 organization_deleting\` once it is being deleted.`,
      ...access.operator,
      request: { params: idParam, headers: idempotencyHeader },
      responses: {
        202: json(organizationExportSchema, "The export, queued"),
        ...errors(401, 403, 404, 409, 422),
      },
    }),
    async (c) => {
      const e = await orgs().createExport(operatorActor(c), c.req.valid("param").id);
      return c.json(withDownloadUrl(e, deps.config), 202);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/organizations/{id}/exports/{exportId}",
      operationId: "instance.getOrganizationExport",
      tags: ["instance"],
      summary: "An export, with its download link once done",
      description: `${needs} \`downloadUrl\` answers the archive without the operator token, signed, for an hour or until the export expires, whichever is first; ask again for a fresh one. Its answer carries \`X-Odeon-Archive-Sha256\`.`,
      ...access.operator,
      request: { params: exportParams },
      responses: { 200: json(organizationExportSchema, "The export"), ...errors(401, 403, 404) },
    }),
    async (c) => {
      const p = c.req.valid("param");
      const { storageKey: _k, ...e } = await orgs().getExport(p.id, p.exportId);
      return c.json(withDownloadUrl(e, deps.config), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/exports/{exportId}/archive",
      operationId: "instance.downloadOrganizationExport",
      tags: ["instance"],
      summary: "Download an export's archive",
      description:
        "The link `downloadUrl` gives: no token, the signature is the credential. `403 invalid_signature` for a link that is wrong or past its `expires`, `410 export_expired` once the archive is removed.",
      // The signature in the query is the credential, checked by the handler.
      ...access.public,
      request: {
        params: z.object({ exportId: z.string() }),
        query: z.object({ expires: z.coerce.number().int(), signature: z.string().max(100) }),
      },
      responses: {
        200: {
          description: "The archive",
          content: { "application/x-tar": { schema: z.string().openapi({ format: "binary" }) } },
        },
        ...errors(403, 404, 410),
      },
    }),
    async (c) => {
      const { exportId } = c.req.valid("param");
      const { expires, signature } = c.req.valid("query");
      const { db, storage } = deps;
      const want = Buffer.from(downloadSignature(deps.config.authSecret, exportId, expires));
      const got = Buffer.from(signature);
      if (
        want.length !== got.length ||
        !timingSafeEqual(want, got) ||
        expires * 1000 < Date.now()
      ) {
        return fail(c, 403, "invalid_signature");
      }
      const [row] = (
        await db.execute(sql`SELECT e.organization_id, e.status, e.storage_key, e.sha256,
            e.expires_at <= now() AS expired, coalesce(o.slug, d.slug) AS slug
          FROM organization_exports e
          LEFT JOIN organizations o ON o.id = e.organization_id
          LEFT JOIN organization_deletions d ON d.organization_id = e.organization_id
          WHERE e.id::text = ${exportId}`)
      ).rows as {
        status: string;
        storage_key: string | null;
        sha256: string | null;
        expired: boolean;
        slug: string | null;
      }[];
      if (!row || (row.status !== "done" && row.status !== "expired")) {
        return fail(c, 404, "export_not_found");
      }
      if (row.status === "expired" || row.expired || !row.storage_key) {
        return fail(c, 410, "export_expired");
      }
      const obj = await storage.get(row.storage_key);
      if (!obj) return fail(c, 410, "export_expired");
      return c.body(obj.body, 200, {
        "content-type": "application/x-tar",
        "content-length": String(obj.size),
        "content-disposition": `attachment; filename="${row.slug ?? "organization"}-${exportId}.tar"`,
        "cache-control": "no-store",
        "x-odeon-archive-sha256": row.sha256 ?? "",
      }) as never;
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/instance/organizations/{id}",
      operationId: "instance.deleteOrganization",
      tags: ["instance"],
      summary: "Delete an organization",
      description: `${mutates} Only with a finished export of this organization that has not expired (\`exportId\`) and its slug as confirmation. \`movedTo\`, the API address on the install that imported it, sends the apps of its events there. The organization turns \`deleting\` at once: dark like a suspended one, its memberships and invitations removed so nobody signs in to it; then a job removes its rows, its files, the organization and the accounts left in no organization (instance admins aside). Its export archives stay until they expire. Repeating the call while it is being deleted resumes the job. \`GET .../deletion\` follows it, also after the organization is gone. \`400 confirm_slug_mismatch\`; \`409 export_not_found\`, \`export_not_done\` or \`export_expired\`.`,
      ...access.operator,
      request: { params: idParam, headers: idempotencyHeader, body: body(deleteInputSchema) },
      responses: {
        202: json(organizationSchema, "The organization, `deleting`"),
        ...errors(400, 401, 403, 404, 409, 422),
      },
    }),
    async (c) =>
      c.json(
        await orgs().requestDeletion(
          operatorActor(c),
          c.req.valid("param").id,
          c.req.valid("json"),
        ),
        202,
      ),
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/instance/organizations/{id}/deletion",
      operationId: "instance.getOrganizationDeletion",
      tags: ["instance"],
      summary: "The record of an organization's deletion",
      description: `${needs} Who deleted it, when, with which export, and how far the job is. It outlives the organization. \`404 deletion_not_found\` for one never deleted.`,
      ...access.operator,
      request: { params: idParam },
      responses: {
        200: json(organizationDeletionSchema, "The deletion"),
        ...errors(401, 403, 404),
      },
    }),
    async (c) => c.json(await orgs().deletion(c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/instance/organizations/{id}/deletion/moved-to",
      operationId: "instance.setOrganizationMovedTo",
      tags: ["instance"],
      summary: "Where a deleted organization's apps go",
      description: `${mutates} The API address on the install that imported the organization: from now until \`movedUntil\` (24 months, \`ODEON_MOVED_MONTHS\`, after this call), every app request for one of its events is answered \`308\` to the same path there. Null stops it. Not written to its audit log, which went with it: the deletion record holds it. \`404 deletion_not_found\` for one never deleted.`,
      ...access.operator,
      request: { params: idParam, headers: idempotencyHeader, body: body(movedToInputSchema) },
      responses: {
        200: json(organizationDeletionSchema, "The deletion"),
        ...errors(400, 401, 403, 404, 422),
      },
    }),
    async (c) => c.json(await orgs().setMovedTo(c.req.valid("param").id, c.req.valid("json")), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/instance/organizations/{id}/support-access",
      operationId: "instance.grantSupportAccess",
      tags: ["instance"],
      summary: "Give a staff address time-boxed access to an organization",
      description: `${mutates} A membership with the role \`support\` that needs no approval by the client and ends by itself after \`minutes\` (60 by default, 480 at most); granting it again to the same address sets a new end. It sees and fixes content, the website, the app and settings, but cannot manage members or owners, replace or remove credentials, read form submissions, send push notifications or start builds. It does not count toward the members limit, works on a suspended organization, and shows in the organization's members list with its end, where an owner can end it. The grant and the end are in the organization's audit log, as \`operator\`. The staff member signs in at \`adminUrl\` by email code. \`409 already_member\` for an address that is a member already.`,
      ...access.operator,
      request: { params: idParam, headers: idempotencyHeader, body: body(supportInputSchema) },
      responses: {
        200: json(supportAccessSchema, "The access"),
        ...errors(400, 401, 403, 404, 409, 422),
      },
    }),
    async (c) => {
      const r = await orgs().grantSupport(
        operatorActor(c),
        c.req.valid("param").id,
        c.req.valid("json"),
      );
      const base = deps.config.baseUrl.replace(/\/+$/, "");
      return c.json(
        { expiresAt: r.expiresAt, adminUrl: `${base}/admin/o/${encodeURIComponent(r.slug)}` },
        200,
      );
    },
  );
}
