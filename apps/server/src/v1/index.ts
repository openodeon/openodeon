/**
 * `/v1`: the REST API, the public sync reads (feeds, snapshots), and the OpenAPI 3.1 document at
 * `/v1/openapi.json`, generated from the same zod schemas that validate requests and committed as
 * `apps/server/openapi/v1.json` (`pnpm openapi`, checked by `pnpm openapi:check`).
 *
 * One router file per area, registered here: `content.ts` (every resource of the content model),
 * `site.ts` (the website: site document, blocks, publishing, versions), `app-document.ts` (the
 * app: app document, screens and blocks, publishing, versions, controls), `site-domains.ts` (website
 * routing: the host lookup and an event's hostnames), `app-links.ts` (an app's claim of the link
 * tapped before its install), `forms.ts` (the public submit path of website forms), `hits.ts`
 * (the website's hits), `jobs.ts` (job runs), `sync.ts` (feeds and snapshots), `files.ts` (raw
 * files for imports), `builds.ts` (native apps and their builds), `build-agent.ts` (the build
 * agent's protocol), `instance-builds.ts` (agents, rings and rollouts, for instance admins),
 * `instance.ts` (the operator API: the install and its organizations), `maps.ts` (copying a map
 * into an edition), `map-styles.ts` (the maps' styles), `tickets.ts` (ticketing beyond its
 * resources: prices on many sessions, copying a catalog, payment account credentials and the
 * public availability of an edition), `orders.ts` (buyers' orders and tickets, and the payment
 * providers' webhooks), `checkin.ts` (openodeon Scan's protocol and the staff's check-in tools),
 * and the media,
 * import, translation, audit, insights and live routes. `openapi.ts` adds what every route's
 * document shares (operation ids, headers). `access.ts` declares who may call each route and
 * holds the gate that enforces it, before any route's validators run.
 */
import { OpenAPIHono } from "@hono/zod-openapi";
import { requestId } from "hono/request-id";
import { SESSION_COOKIE, SESSION_COOKIE_HTTP } from "../auth.ts";
import type { Container } from "../container.ts";
import { mcpStatusRoute } from "../mcp/v1.ts";
import { unbuilt } from "../unbuilt.ts";
import { gate } from "./access.ts";
import { appRoutes } from "./app-document.ts";
import { appLinkRoutes } from "./app-links.ts";
import { auditRoutes } from "./audit.ts";
import { buildAgentAuthenticator, buildAgentRoutes } from "./build-agent.ts";
import { buildRoutes } from "./builds.ts";
import { clientProtocol } from "./client.ts";
import { contentRoutes } from "./content.ts";
import { deviceTicketRoutes } from "./device-tickets.ts";
import { deviceAuthenticator, deviceRoutes } from "./devices.ts";
import type { V1Env } from "./env.ts";
import { fileRoutes } from "./files.ts";
import { formRoutes } from "./forms.ts";
import { glossaryRoutes } from "./glossary.ts";
import { hitRoutes } from "./hits.ts";
import { importRoutes } from "./imports.ts";
import { insightsRoutes } from "./insights.ts";
import { instanceBuildRoutes } from "./instance-builds.ts";
import { instanceRoutes } from "./instance.ts";
import { jobRoutes } from "./jobs.ts";
import { liveRoutes } from "./live.ts";
import { mailIdentityRoutes } from "./mail-identity.ts";
import { mapStyleRoutes } from "./map-styles.ts";
import { mapRoutes } from "./maps.ts";
import { meRoute } from "./me.ts";
import { mediaRoutes } from "./media.ts";
import { checkInRoutes, scannerAuthenticator } from "./checkin.ts";
import { checkoutRoutes } from "./checkout.ts";
import { orderRoutes } from "./orders.ts";
import { finishDocument } from "./openapi.ts";
import { pushRoutes } from "./push.ts";
import { sessionRoutes } from "./sessions.ts";
import { siteDomainRoutes } from "./site-domains.ts";
import { siteRoutes } from "./site.ts";
import { stringOverrideRoutes } from "./string-overrides.ts";
import { syncRoutes } from "./sync.ts";
import { staffOrderRoutes } from "./staff-orders.ts";
import { ticketRoutes } from "./tickets.ts";
import { translationRoutes } from "./translations.ts";
import { usageRoutes } from "./usage.ts";

export type { V1Env } from "./env.ts";

export const OPENAPI_INFO = {
  openapi: "3.1.0",
  info: { title: "openodeon API", version: "1" },
  servers: [{ url: "/v1" }],
};

/**
 * The `/v1` router on the container's services. Registering the routes reads nothing of `deps`:
 * every route reads what it needs when a request arrives, so the OpenAPI document is built from
 * the same registration without a container (`openApiDocument`).
 */
export function createV1(deps: Container) {
  const app = new OpenAPIHono<V1Env>({
    // A request that fails its schema gets a code, never the validator's prose.
    defaultHook: (result, c) => {
      if (!result.success) {
        const code = result.target === "json" ? "invalid_body" : `invalid_${result.target}`;
        const field = result.error.issues[0]?.path.map(String).join(".");
        return c.json({ error: { code, ...(field ? { field } : {}) } }, 400);
      }
    },
  });
  app.use(requestId({ limitLength: 200 }));
  app.use(clientProtocol());
  // Before every route: who may call it, as the route declares (access.ts).
  app.use(
    gate(app, deps, {
      member: (c, next) => deps.access.member(c, next),
      instanceAdmin: (c, next) => deps.access.instanceAdmin(c, next),
      operator: (c, next) => deps.access.operator(c, next),
      device: deviceAuthenticator(deps),
      buildAgent: buildAgentAuthenticator(deps),
      scanner: scannerAuthenticator(deps),
    }),
  );
  // Before contentRoutes, whose /media/{id} would otherwise take /media/unused.
  mediaRoutes(app, deps);
  // Before contentRoutes too, whose /form-submissions/{id} would otherwise take the export and
  // whose /forms/{id} the form's link and usage.
  formRoutes(app, deps);
  // Before contentRoutes too, beside the payment accounts' and the catalog's resources: buyers'
  // orders and tickets, the providers' webhooks, then the catalog's operations.
  orderRoutes(app, deps);
  staffOrderRoutes(app, deps);
  ticketRoutes(app, deps);
  checkInRoutes(app, deps);
  checkoutRoutes(app, deps);
  deviceRoutes(app, deps);
  deviceTicketRoutes(app, deps);
  hitRoutes(app, deps);
  contentRoutes(app, deps);
  mapRoutes(app, deps);
  sessionRoutes(app, deps);
  pushRoutes(app, deps);
  siteDomainRoutes(app, deps);
  siteRoutes(app, deps);
  appLinkRoutes(app, deps);
  appRoutes(app, deps);
  jobRoutes(app, deps);
  fileRoutes(app, deps);
  importRoutes(app, deps);
  mapStyleRoutes(app, deps);
  syncRoutes(app, deps);
  translationRoutes(app, deps);
  glossaryRoutes(app, deps);
  stringOverrideRoutes(app, deps);
  auditRoutes(app, deps);
  insightsRoutes(app, deps);
  usageRoutes(app, deps);
  mailIdentityRoutes(app, deps);
  buildRoutes(app, deps);
  buildAgentRoutes(app, deps);
  instanceBuildRoutes(app, deps);
  instanceRoutes(app, deps);
  liveRoutes(app, deps);
  mcpStatusRoute(app, deps);
  meRoute(app, deps);

  app.openAPIRegistry.registerComponent("securitySchemes", "session", {
    type: "apiKey",
    in: "cookie",
    name: SESSION_COOKIE,
    description: `Session cookie from email OTP sign-in at /api/auth (\`${SESSION_COOKIE_HTTP}\` on a server reached over plain http).`,
  });
  // OAuth access tokens of API clients, accepted on members' routes with the session
  // cookie, while the operator has MCP and API clients enabled.
  app.openAPIRegistry.registerComponent("securitySchemes", "bearer", {
    type: "http",
    scheme: "bearer",
    description:
      "OAuth 2.1 access token from /api/auth/oauth2/token (dynamic client registration, authorization code with PKCE). Accepted only while the operator has enabled MCP and API clients.",
  });
  // An app install's secret, on /devices/{id} and below.
  app.openAPIRegistry.registerComponent("securitySchemes", "device", {
    type: "http",
    scheme: "bearer",
    description: "The secret `POST /devices` returned to the install, kept on the device.",
  });
  // Check-in devices: the token a pairing gave, on /checkin/device routes only.
  app.openAPIRegistry.registerComponent("securitySchemes", "scanner", {
    type: "http",
    scheme: "bearer",
    description:
      "A paired openodeon Scan device's token (`odeon_cd_...`), from `POST /checkin/pair`.",
  });
  // Build agents: the token an instance admin issued, on /build-agent routes only.
  app.openAPIRegistry.registerComponent("securitySchemes", "buildAgent", {
    type: "http",
    scheme: "bearer",
    description: "A build agent's token (`odeon_ba_...`), issued by an instance admin.",
  });
  // The operator API: a token `odeon operator token create` issued, on /instance and
  // /instance/organizations routes only. OAuth tokens never act for the operator.
  app.openAPIRegistry.registerComponent("securitySchemes", "operator", {
    type: "http",
    scheme: "bearer",
    description: "An operator token (`odeon_op_...`), issued by `odeon operator token create`.",
  });
  finishDocument(app);
  // The document is the same for the life of the process and takes more than a tenth of a second
  // to build (2.5 MB): it is built at the first request for it and kept.
  let document: string | undefined;
  app.get("/openapi.json", (c) => {
    document ??= JSON.stringify(app.getOpenAPI31Document(OPENAPI_INFO));
    c.header("content-type", "application/json");
    return c.body(document, 200);
  });
  return app;
}

/**
 * The OpenAPI document: the routes registered with a container that is not built, since they
 * only need their schemas. What `scripts/openapi.ts` writes to `openapi/v1.json`.
 */
export function openApiDocument() {
  const app = createV1(unbuilt<Container>("the OpenAPI document is built without a container"));
  return app.getOpenAPI31Document(OPENAPI_INFO);
}
