import {
  endExpiredSupport,
  RateLimitUnavailable,
  redactTokens,
  ServiceError,
  tlsAllowed,
} from "@openodeon/core";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { matchedRoutes } from "hono/route";
import { adminStatic } from "./admin-static.ts";
import { appLinkPage } from "./app-link-page.ts";
import { authHeaders } from "./auth.ts";
import { trustedProxies } from "./client-address.ts";
import type { Container } from "./container.ts";
import { goPage } from "./go-page.ts";
import type { WorkerState } from "./jobs/worker.ts";
import { mountMcp, oauthGate } from "./mcp/index.ts";
import { movedAnswer } from "./moved.ts";
import { liveness, notReady } from "./ready.ts";
import { scanPairPage } from "./scan-pair-page.ts";
import { fail } from "./v1/errors.ts";
import { createV1 } from "./v1/index.ts";

/** The largest request body of a route that sets no limit of its own. */
export const BODY_MAX = 1024 * 1024;

/**
 * Whether `err` (or its cause) is node-postgres finding no connection: the pool waited its
 * `connectionTimeoutMillis`, or the database refused or timed out the connection.
 */
function databaseUnavailable(err: unknown): boolean {
  for (let e = err; e instanceof Error; e = e.cause) {
    if (
      e.message === "timeout exceeded when trying to connect" ||
      e.message === "Connection terminated due to connection timeout" ||
      // Refused by the network, by a Postgres with every connection taken, or by one starting up.
      ["ECONNREFUSED", "53300", "57P03"].includes(String((e as { code?: unknown }).code))
    ) {
      return true;
    }
  }
  return false;
}

/** How long an answer of the TLS `ask` endpoint is kept in this process, and how many. */
const ASK_TTL_MS = 30_000;
const ASK_MAX = 10_000;

/**
 * The HTTP app on the container's services: the health checks, Better Auth, the pages (`/go`,
 * `/scan/pair`, app links, OAuth), MCP, `/v1` and the admin's static files. `/` goes to the admin.
 */
export function createApp(
  deps: Container,
  o: {
    /** State of the in-process job worker, for /readyz. Absent when the worker is turned off. */
    worker?: () => WorkerState;
  } = {},
) {
  const { db, log, auth, readyPool, siteOptions } = deps;
  const { baseUrl } = deps.config;
  const app = new Hono();

  app.onError((err, c) => {
    if (err instanceof ServiceError) return fail(c, err.status, err.code, err.details);
    // The router refuses a body whose Content-Type the operation does not declare, or that has none.
    if (err instanceof HTTPException && err.status === 415) {
      return fail(c, 415, "unsupported_media_type", { field: "content-type" });
    }
    // A rate limiter that cannot answer refuses rather than let sign-in through unlimited.
    if (err instanceof RateLimitUnavailable || databaseUnavailable(err)) {
      log.error("http.database_unavailable", {
        path: redactTokens(c.req.path),
        error: redactTokens(String(err)),
      });
      return fail(c, 503, "database_unavailable");
    }
    // A buyer's token is in the path of their order's routes: never logged.
    log.error("http.error", {
      method: c.req.method,
      path: redactTokens(c.req.path),
      error: redactTokens(String(err)),
    });
    return fail(c, 500, "internal");
  });
  app.notFound((c) => fail(c, 404, "not_found"));
  app.use(trustedProxies(deps.config.trustedProxies));
  // Every body is limited before anything reads it (the router's validators read JSON bodies
  // before a handler runs). The /v1 operations that document 413 set a limit of their own, larger
  // or smaller, and are left to it: filled in once /v1 is built.
  let ownLimit = new Set<string>();
  const defaultLimit = bodyLimit({
    maxSize: BODY_MAX,
    onError: (c) => fail(c, 413, "payload_too_large"),
  });
  app.use((c, next) =>
    matchedRoutes(c).some((r) => ownLimit.has(`${r.method} ${r.path}`))
      ? next()
      : defaultLimit(c, next),
  );

  app.get("/healthz", (c) => c.json({ status: "ok" }));

  app.get("/readyz", async (c) => {
    const code = await notReady(readyPool, o.worker);
    return code ? fail(c, 503, code) : c.json({ status: "ready" });
  });

  const live = liveness(() => notReady(readyPool, o.worker), o.worker);
  app.get("/livez", async (c) => {
    const code = await live();
    return code ? fail(c, 503, code) : c.json({ status: "live" });
  });

  // The OAuth provider's endpoints answer 404 while MCP is off.
  app.use("/api/auth/*", oauthGate(db));
  // Support access that ran out is removed before Better Auth answers anything about
  // organizations, so its organization endpoints never act on an expired membership.
  app.use("/api/auth/organization/*", async (c, next) => {
    const s = await auth.api.getSession({ headers: c.req.raw.headers }).catch(() => null);
    if (s) await endExpiredSupport(db, s.user.id);
    await next();
  });
  // Better Auth's rate limiter and sessions read the client's address from X-Forwarded-For, and
  // take it only when it holds one address: it holds the one `clientAddress` found, or none.
  app.on(["GET", "POST"], "/api/auth/*", (c) =>
    auth.handler(new Request(c.req.raw, { headers: authHeaders(c) })),
  );

  // /go/{token} hands an app preview link to openodeon Go. The links are signed with the auth
  // secret, as the app service makes them.
  goPage(app, { secret: deps.config.authSecret, baseUrl });
  // /scan/pair/{token} hands a check-in invite link to openodeon Scan, which pairs with it.
  scanPairPage(app, { baseUrl });

  // Caddy asks before it issues a certificate for a name (on-demand TLS). Not under /v1:
  // the proxy never forwards /internal/* from outside.
  const asked = new Map<string, { allowed: boolean; until: number }>();
  app.get("/internal/tls/ask", async (c) => {
    const domain = (c.req.query("domain") ?? "").toLowerCase();
    let answer = asked.get(domain);
    if (!answer || answer.until <= Date.now()) {
      if (asked.size >= ASK_MAX) asked.clear();
      answer = {
        allowed: await tlsAllowed(db, siteOptions, domain),
        until: Date.now() + ASK_TTL_MS,
      };
      asked.set(domain, answer);
    }
    return answer.allowed ? c.json({ status: "ok" }) : fail(c, 404, "not_found");
  });

  // Before mountMcp, whose discovery documents share /.well-known.
  appLinkPage(app, {
    links: deps.appLinks,
    apiHost: siteOptions.apiHost,
    baseUrl,
    ...(deps.media.publicUrls
      ? { media: { urls: deps.media.urls, origin: new URL(deps.media.baseUrl).origin } }
      : {}),
  });
  // MCP at /mcp, the OAuth discovery documents and pages.
  mountMcp(app, deps);
  const v1 = createV1(deps);
  // The apps of a moved organization's events go where it moved, before any route.
  app.use("/v1/*", movedAnswer(deps.moved));
  app.route("/v1", v1);
  ownLimit = new Set(
    v1.openAPIRegistry.definitions.flatMap((d) =>
      d.type === "route" && d.route.responses[413]
        ? [`${d.route.method.toUpperCase()} /v1${d.route.path.replaceAll(/\/{(.+?)}/g, "/:$1")}`]
        : [],
    ),
  );
  app.route(
    "/admin",
    adminStatic(undefined, { origin: baseUrl, replay: deps.config.replay?.origins }),
  );
  // The host's home is the admin: the only page of this host a person opens by its address.
  app.get("/", (c) => c.redirect("/admin/", 302));
  // Hits are summed in memory between flushes: a server writes them before it stops.
  return Object.assign(app, { flushHits: () => deps.hits.flush() });
}
