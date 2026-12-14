import {
  endExpiredSupport,
  ORGANIZATION_SUSPENDED,
  SUPPORT_ROLE,
  verifyOperatorToken,
  type CallerContext,
} from "@openodeon/core";
import { schema, type Db } from "@openodeon/db";
import { and, eq, sql } from "drizzle-orm";
import type { Context } from "hono";
import { createMiddleware } from "hono/factory";
import type { Auth } from "../auth.ts";
import { oauthResources } from "../mcp/oauth.ts";
import { readMcpSettings } from "../mcp/settings.ts";
import { bearerToken, checkAccessToken } from "../mcp/token.ts";
import type { V1Env } from "./env.ts";
import { fail } from "./errors.ts";

/**
 * A browser on another site must not change anything with the session cookie: a request that is
 * not GET or HEAD and names an `Origin` other than the base URL's or a trusted origin
 * (ODEON_TRUSTED_ORIGINS) is refused with 403 `origin_not_allowed`, as on /mcp. Bearer tokens are
 * not sent by browsers on their own and are not checked. A request without `Origin` is not from a
 * browser's cross-site form or fetch. The cookie is `SameSite=Lax`, which this check does not rely
 * on alone.
 */
function crossOrigin(auth: Auth) {
  const base = String(auth.options.baseURL ?? "");
  const allowed = new Set([
    new URL(base).origin,
    ...((auth.options.trustedOrigins as string[] | undefined) ?? []),
  ]);
  return (c: Context) => {
    if (c.req.method === "GET" || c.req.method === "HEAD") return false;
    const origin = c.req.header("origin");
    return origin !== undefined && !allowed.has(origin);
  };
}

/**
 * Resolves the signed-in user and their active organization, checks they are still a member, and
 * records their role.
 *
 * With `Authorization: Bearer`, the caller is an OAuth access token instead: accepted only
 * while MCP and API clients are enabled, for the token's user, organization and scopes.
 */
export function requireOrg(auth: Auth, db: Db) {
  const refused = crossOrigin(auth);
  return createMiddleware<V1Env>(async (c, next) => {
    const token = bearerToken(c.req.header("authorization"));
    if (token !== null) {
      const base = String(auth.options.baseURL ?? "").replace(/\/+$/, "");
      const resource = oauthResources(base).v1;
      const metadata = `${base}/.well-known/oauth-protected-resource/v1`;
      const settings = await readMcpSettings(db);
      if (!settings.enabled) return fail(c, 401, "unauthenticated");
      const r = await checkAccessToken(db, token, resource, settings);
      if (!r.ok) {
        if (r.status === 401) {
          c.header(
            "WWW-Authenticate",
            `Bearer error="invalid_token", resource_metadata="${metadata}"`,
          );
        }
        return fail(c, r.status, r.code);
      }
      c.set("userId", r.caller.userId);
      c.set("orgId", r.caller.orgId);
      c.set("role", r.caller.role);
      c.set("scopes", r.caller.scopes);
      c.set("clientName", r.caller.clientName);
      return next();
    }
    if (refused(c)) return fail(c, 403, "origin_not_allowed");
    const s = await auth.api.getSession({ headers: c.req.raw.headers });
    if (!s) return fail(c, 401, "unauthenticated");
    const orgId = s.session.activeOrganizationId;
    if (!orgId) return fail(c, 403, "no_active_organization");
    const [member] = await db
      .select({
        id: schema.members.id,
        role: schema.members.role,
        suspendedAt: schema.organizations.suspendedAt,
        supportEnded: sql<boolean>`coalesce(${schema.members.supportExpiresAt} <= now(), false)`,
      })
      .from(schema.members)
      .innerJoin(schema.organizations, eq(schema.organizations.id, schema.members.organizationId))
      .where(and(eq(schema.members.organizationId, orgId), eq(schema.members.userId, s.user.id)))
      .limit(1);
    if (!member) return fail(c, 403, "not_a_member");
    // Support access that ran out grants nothing, whether or not the job removed it yet.
    if (member.supportEnded) {
      await endExpiredSupport(db, s.user.id);
      return fail(c, 403, "not_a_member");
    }
    // A suspended organization's members still sign in; the admin shows why nothing else works.
    // Support access is let through, so the operator's staff can look before resuming.
    if (member.suspendedAt && member.role !== SUPPORT_ROLE) {
      return fail(c, 503, ORGANIZATION_SUSPENDED);
    }
    c.set("userId", s.user.id);
    c.set("orgId", orgId);
    c.set("role", member.role);
    await next();
  });
}

/** The id of the session's user when an instance admin, else the refusal (401, or 403). */
async function sessionInstanceAdmin(
  c: Context<V1Env>,
  auth: Auth,
  db: Db,
): Promise<string | Response> {
  const s = await auth.api.getSession({ headers: c.req.raw.headers });
  if (!s) return fail(c, 401, "unauthenticated");
  const [admin] = await db
    .select({ userId: schema.instanceAdmins.userId })
    .from(schema.instanceAdmins)
    .where(eq(schema.instanceAdmins.userId, s.user.id))
    .limit(1);
  if (!admin) return fail(c, 403, "forbidden", { permission: "instance_admin" });
  return s.user.id;
}

/**
 * Resolves a signed-in instance admin (a row in `instance_admins`). A session only: an OAuth
 * token never acts for the operator of the install, and no active organization is needed.
 */
export function requireInstanceAdmin(auth: Auth, db: Db) {
  const refused = crossOrigin(auth);
  return createMiddleware<V1Env>(async (c, next) => {
    if (bearerToken(c.req.header("authorization")) !== null) {
      return fail(c, 403, "forbidden", { permission: "instance_admin" });
    }
    if (refused(c)) return fail(c, 403, "origin_not_allowed");
    const userId = await sessionInstanceAdmin(c, auth, db);
    if (typeof userId !== "string") return userId;
    c.set("userId", userId);
    await next();
  });
}

/**
 * The operator API's caller: an operator token (`Authorization: Bearer odeon_op_...`,
 * issued by `odeon operator token create`), or a signed-in instance admin. An OAuth access token
 * never acts for the operator, and the build-agent routes keep `requireInstanceAdmin`.
 */
export function requireOperator(auth: Auth, db: Db) {
  const refused = crossOrigin(auth);
  return createMiddleware<V1Env>(async (c, next) => {
    const token = bearerToken(c.req.header("authorization"));
    if (token !== null) {
      const t = await verifyOperatorToken(db, token);
      if (!t) {
        c.header("WWW-Authenticate", 'Bearer error="invalid_token"');
        return fail(c, 401, "invalid_token");
      }
      c.set("operator", { kind: "token", tokenId: t.id, name: t.name });
      return next();
    }
    if (refused(c)) return fail(c, 403, "origin_not_allowed");
    const userId = await sessionInstanceAdmin(c, auth, db);
    if (typeof userId !== "string") return userId;
    c.set("userId", userId);
    c.set("operator", { kind: "session", userId });
    await next();
  });
}

/**
 * The caller context of a signed-in request. The admin identifies itself in `X-Odeon-Client`
 * (platform `admin`); every other client is `api`. A bearer token is always `api`, with its client
 * name and scopes.
 */
export function callerOf(c: Context<V1Env>): CallerContext {
  const scopes = c.get("scopes");
  if (scopes) {
    return {
      orgId: c.get("orgId"),
      userId: c.get("userId"),
      role: c.get("role"),
      scopes,
      source: "api",
      clientName: c.get("clientName"),
      requestId: c.get("requestId"),
    };
  }
  return {
    orgId: c.get("orgId"),
    userId: c.get("userId"),
    role: c.get("role"),
    source: c.get("client").platform === "admin" ? "admin" : "api",
    requestId: c.get("requestId"),
  };
}
