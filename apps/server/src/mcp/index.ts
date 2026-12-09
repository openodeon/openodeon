/**
 * MCP and the OAuth provider, mounted on the app:
 *
 *   POST /mcp                                             the MCP endpoint (streamable HTTP)
 *   GET  /.well-known/oauth-protected-resource[/mcp|/v1]  RFC 9728 resource metadata
 *   GET  /.well-known/oauth-authorization-server[/api/auth]  RFC 8414 server metadata
 *   GET|POST /oauth/sign-in, /oauth/consent               the flow's pages
 *   /api/auth/oauth2/*                                    Better Auth's provider endpoints
 *
 * While `mcp.enabled` is false every one of these answers 404, as if MCP did not exist.
 */
import type { Db } from "@openodeon/db";
import type { Hono, MiddlewareHandler } from "hono";
import type { Container } from "../container.ts";
import { fail } from "../v1/errors.ts";
import { OAUTH_SCOPES, oauthResources } from "./oauth.ts";
import { mountPages } from "./pages.ts";
import { createMcpFetch } from "./server.ts";
import { readMcpSettings } from "./settings.ts";
import { bearerToken, checkAccessToken } from "./token.ts";

/** Paths under /api/auth that belong to the OAuth provider. */
const OAUTH_AUTH_PATH = /^\/api\/auth\/(oauth2\/|admin\/oauth2\/|\.well-known\/)/;

/** 404 for the provider's Better Auth endpoints while MCP is off. Mounted before `/api/auth/*`. */
export function oauthGate(db: Db): MiddlewareHandler {
  return async (c, next) => {
    if (OAUTH_AUTH_PATH.test(c.req.path) && !(await readMcpSettings(db)).enabled) {
      return fail(c, 404, "not_found");
    }
    await next();
  };
}

/**
 * What MCP takes of the container. Browsers may call /mcp from the base URL's origin and from
 * the configuration's trusted origins (ODEON_TRUSTED_ORIGINS).
 */
type McpDeps = Pick<
  Container,
  | "db"
  | "auth"
  | "config"
  | "log"
  | "services"
  | "site"
  | "app"
  | "media"
  | "imports"
  | "translation"
  | "push"
  | "builds"
>;

export function mountMcp(app: Hono, deps: McpDeps) {
  const { db, auth, log } = deps;
  const base = deps.config.baseUrl.replace(/\/+$/, "");
  const resources = oauthResources(base);
  const issuer = `${base}/api/auth`;
  const mcpFetch = createMcpFetch({
    db,
    services: deps.services,
    site: deps.site,
    app: deps.app,
    media: deps.media.service,
    imports: deps.imports,
    translation: deps.translation,
    push: deps.push,
    builds: deps.builds,
    log,
  });

  const enabled: MiddlewareHandler = async (c, next) => {
    if (!(await readMcpSettings(db)).enabled) return fail(c, 404, "not_found");
    await next();
  };
  // The discovery documents only: /.well-known also holds the app links' association files.
  for (const path of [
    "/mcp",
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/*",
    "/.well-known/oauth-authorization-server",
    "/.well-known/oauth-authorization-server/*",
    "/oauth/*",
  ]) {
    app.use(path, enabled);
  }

  const protectedResource = (resource: string, name: string) => ({
    resource,
    authorization_servers: [issuer],
    scopes_supported: OAUTH_SCOPES,
    bearer_methods_supported: ["header"],
    resource_name: name,
  });
  const metadataUrl = (path: "mcp" | "v1") =>
    `${base}/.well-known/oauth-protected-resource/${path}`;
  app.get("/.well-known/oauth-protected-resource", (c) =>
    c.json(protectedResource(resources.mcp, "openodeon MCP")),
  );
  app.get("/.well-known/oauth-protected-resource/mcp", (c) =>
    c.json(protectedResource(resources.mcp, "openodeon MCP")),
  );
  app.get("/.well-known/oauth-protected-resource/v1", (c) =>
    c.json(protectedResource(resources.v1, "openodeon API")),
  );
  const serverMetadata = async () => {
    const m = await auth.api.getOAuthServerConfig();
    return m as unknown as Record<string, unknown>;
  };
  app.get("/.well-known/oauth-authorization-server", async (c) => c.json(await serverMetadata()));
  app.get("/.well-known/oauth-authorization-server/api/auth", async (c) =>
    c.json(await serverMetadata()),
  );

  mountPages(app, { auth, db, baseUrl: base });

  const allowedOrigins = new Set([new URL(base).origin, ...deps.config.trustedOrigins]);
  const challenge = (error?: string) =>
    `Bearer ${error ? `error="${error}", ` : ""}resource_metadata="${metadataUrl("mcp")}"`;

  app.on(["GET", "POST", "DELETE"], "/mcp", async (c) => {
    // Browsers send Origin; a page on another site must not reach the endpoint (DNS rebinding).
    const origin = c.req.header("origin");
    if (origin && !allowedOrigins.has(origin)) return fail(c, 403, "origin_not_allowed");
    const settings = await readMcpSettings(db);
    const token = bearerToken(c.req.header("authorization"));
    if (token === null) {
      c.header("WWW-Authenticate", challenge());
      return c.json(
        { error: "invalid_token", error_description: "a bearer token is required" },
        401,
      );
    }
    const r = await checkAccessToken(db, token, resources.mcp, settings);
    if (!r.ok) {
      if (r.status === 401) {
        c.header("WWW-Authenticate", challenge("invalid_token"));
        return c.json({ error: "invalid_token" }, 401);
      }
      return fail(c, r.status, r.code);
    }
    const k = r.caller;
    return mcpFetch(
      c.req.raw,
      {
        ctx: {
          orgId: k.orgId,
          userId: k.userId,
          role: k.role,
          scopes: k.scopes,
          source: "mcp",
          clientName: k.clientName,
        },
        clientId: k.clientId,
      },
      token,
      k.expiresAt,
    );
  });
}
