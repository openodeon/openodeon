/**
 * Website routing.
 *
 *   GET    /v1/site/host?name=            public: the event a hostname serves, for the site
 *   GET    /v1/site-domains?event=        an event's hostnames, each with its DNS instructions
 *   POST   /v1/site-domains?event=        { hostname }: adds a name, with its apex or www partner
 *   PATCH  /v1/site-domains/{id}          { hostname }: renames the platform label
 *   DELETE /v1/site-domains/{id}
 *   POST   /v1/site-domains/{id}/verify   checks DNS now
 *   POST   /v1/site-domains/{id}/primary  makes a verified name the primary one
 *
 * The site-domains routes need `settings:manage`. They have no MCP tool: connecting a domain
 * happens once and needs DNS access an agent does not have.
 */
import { createRoute, z, type OpenAPIHono } from "@hono/zod-openapi";
import { EVENT_DOMAINS_MAX, listSchema, ServiceError, siteHost } from "@openodeon/core";
import type { Container } from "../container.ts";
import { access } from "./access.ts";
import type { V1Env } from "./env.ts";
import { errors } from "./errors.ts";
import { callerOf } from "./org.ts";

const dnsRecordSchema = z
  .object({
    type: z.enum(["CNAME", "A", "AAAA", "TXT"]),
    name: z.string().openapi({ description: "Relative to the zone; `@` is the apex" }),
    value: z.string(),
  })
  .openapi("DnsRecord");

const siteDomainSchema = z
  .object({
    id: z.uuid(),
    eventId: z.uuid(),
    kind: z.enum(["platform", "custom"]),
    hostname: z.string().openapi({
      description: "The full name of a custom domain; one label for the platform row",
    }),
    host: z.string().nullable().openapi({
      description:
        "The name the site answers at. Null for the platform row when the install has no base domain",
    }),
    isPrimary: z.boolean(),
    status: z.enum(["pending", "verified", "error"]),
    statusDetail: z
      .enum(["dns_missing", "dns_mismatch", "txt_missing", "taken", "dns_timeout"])
      .nullable(),
    verifiedAt: z.string().nullable(),
    checkedAt: z.string().nullable(),
    createdAt: z.string(),
    updatedAt: z.string(),
    dns: z
      .object({ kind: z.enum(["subdomain", "apex"]), records: z.array(dnsRecordSchema) })
      .nullable()
      .openapi({ description: "The DNS records to create. Null for the platform row" }),
  })
  .openapi("SiteDomain");

const siteDomainListSchema = listSchema(siteDomainSchema, "SiteDomainList");

const siteDomainsAddedSchema = z
  .object({ items: z.array(siteDomainSchema) })
  .openapi("SiteDomainsAdded");

const siteHostSchema = z
  .object({
    eventId: z.uuid(),
    canonicalHost: z.string().openapi({
      description:
        "The event's primary name while it is not in `error`, else its platform hostname, else the name asked for",
    }),
    redirect: z.boolean().openapi({
      description: "Page requests on this name answer 301 to the same path on `canonicalHost`",
    }),
    customDomain: z.boolean().openapi({
      description:
        "`canonicalHost` is the event's primary name, one of the organizer's own. Search engines list the site there only: every answer on a platform hostname carries `X-Robots-Tag: noindex`",
    }),
    app: z.boolean().openapi({
      description:
        "The event has an app: its identity names an iOS bundle id or an Android application id. The name answers `/app` then.",
    }),
    attribution: z.boolean().openapi({
      description:
        "Whether the event's pages carry the \"Built with openodeon\" attribution: always, unless the operator white-labeled its organization under the install's license",
    }),
    imagesUrl: z.string().optional().openapi({
      description:
        "Present when the install serves media on a host of its own (`ODEON_MEDIA_BASE_URL`): `<that host>/v1/media-files`, where the event's pages load resized images from instead of their own host",
    }),
  })
  .openapi("SiteHost");

const json = <T extends z.ZodType>(s: T, description: string) => ({
  description,
  content: { "application/json": { schema: s } },
});
const body = <T extends z.ZodType>(s: T) => ({
  required: true,
  content: { "application/json": { schema: s } },
});
const idParam = z.object({ id: z.string() });
const eventQuery = z.object({ event: z.string().openapi({ description: "The event (uuid)" }) });
const needs = "Needs `settings:manage`.";

export function siteDomainRoutes(
  app: OpenAPIHono<V1Env>,
  deps: Pick<Container, "db" | "siteOptions" | "siteDomains" | "imagesUrl">,
) {
  app.openapi(
    createRoute({
      method: "get",
      path: "/site/host",
      operationId: "site.host",
      tags: ["site"],
      summary: "The event a hostname serves",
      description:
        "Public. A platform hostname under the install's base domain, or a custom domain once it is verified.",
      ...access.public,
      request: { query: z.object({ name: z.string().openapi({ description: "The hostname" }) }) },
      responses: {
        200: json(siteHostSchema, "The event and its canonical host"),
        ...errors(404, 503),
      },
    }),
    async (c) => {
      const host = await siteHost(deps.db, deps.siteOptions, c.req.valid("query").name);
      if (!host) throw new ServiceError("host_not_found", 404);
      // The site keeps answers itself (60 s); nothing in between should.
      c.header("cache-control", "no-cache");
      return c.json(deps.imagesUrl ? { ...host, imagesUrl: deps.imagesUrl } : host, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/site-domains",
      operationId: "siteDomains.list",
      tags: ["site"],
      summary: "List an event's hostnames",
      description: `${needs} The platform hostname first, then custom domains with the DNS records to create.`,
      ...access.member("settings:manage"),
      request: { query: eventQuery },
      responses: {
        200: json(siteDomainListSchema, "The event's hostnames"),
        ...errors(401, 403, 404),
      },
    }),
    async (c) => c.json(await deps.siteDomains.list(callerOf(c), c.req.valid("query")), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/site-domains",
      operationId: "siteDomains.create",
      tags: ["site"],
      summary: "Add a custom domain to an event",
      description: `${needs} Adding \`example.com\` or \`www.example.com\` adds both. A name starts \`pending\` and is checked from DNS. \`403 limit_reached\` names the limit: \`custom_domains\` (the organization's, an apex and its www counting once) or \`event_domains\` (${EVENT_DOMAINS_MAX} names per event).`,
      ...access.member("settings:manage"),
      request: { query: eventQuery, body: body(z.object({ hostname: z.string() })) },
      responses: {
        201: json(siteDomainsAddedSchema, "The names added"),
        ...errors(400, 401, 403, 404, 409),
      },
    }),
    async (c) =>
      c.json(
        await deps.siteDomains.add(callerOf(c), c.req.valid("query").event, c.req.valid("json")),
        201,
      ),
  );

  app.openapi(
    createRoute({
      method: "patch",
      path: "/site-domains/{id}",
      operationId: "siteDomains.update",
      tags: ["site"],
      summary: "Rename an event's platform hostname",
      description: `${needs} \`hostname\` is the new label. CNAME records pointing at the old name stop verifying.`,
      ...access.member("settings:manage"),
      request: { params: idParam, body: body(z.object({ hostname: z.string() })) },
      responses: {
        200: json(siteDomainSchema, "The hostname"),
        ...errors(400, 401, 403, 404, 409),
      },
    }),
    async (c) =>
      c.json(
        await deps.siteDomains.rename(callerOf(c), c.req.valid("param").id, c.req.valid("json")),
        200,
      ),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/site-domains/{id}",
      operationId: "siteDomains.delete",
      tags: ["site"],
      summary: "Remove a custom domain",
      description: `${needs} The name is free at once. The platform hostname cannot be removed.`,
      ...access.member("settings:manage"),
      request: { params: idParam },
      responses: { 204: { description: "Removed" }, ...errors(401, 403, 404, 409) },
    }),
    async (c) => {
      await deps.siteDomains.remove(callerOf(c), c.req.valid("param").id);
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/site-domains/{id}/verify",
      operationId: "siteDomains.verify",
      tags: ["site"],
      summary: "Check a custom domain's DNS now",
      description: `${needs} Answers the domain with its new status, and starts its scheduled checks again.`,
      ...access.member("settings:manage"),
      request: { params: idParam },
      responses: { 200: json(siteDomainSchema, "The domain"), ...errors(401, 403, 404, 409) },
    }),
    async (c) => c.json(await deps.siteDomains.verify(callerOf(c), c.req.valid("param").id), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/site-domains/{id}/primary",
      operationId: "siteDomains.primary",
      tags: ["site"],
      summary: "Make a verified domain the event's primary name",
      description: `${needs} Every other name of the event then redirects to it. \`409 not_verified\` unless the domain is verified.`,
      ...access.member("settings:manage"),
      request: { params: idParam },
      responses: { 200: json(siteDomainSchema, "The domain"), ...errors(401, 403, 404, 409) },
    }),
    async (c) =>
      c.json(await deps.siteDomains.setPrimary(callerOf(c), c.req.valid("param").id), 200),
  );
}
