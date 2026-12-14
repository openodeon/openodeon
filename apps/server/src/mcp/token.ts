/**
 * Bearer access tokens: who a token speaks for, checked on every request.
 *
 * A token is valid while it exists, is not revoked or expired, its client is not disabled, the
 * login session it was issued under (if any) has not ended, and it was issued for this resource
 * (`<base>/mcp` or `<base>/v1`; a token issued without a resource is accepted by both). Its user must
 * still be a member of the token's organization: membership is read here, so removing a member or
 * changing their role takes effect on their tokens at the next request. The organization's own MCP
 * switch is read in the same query: an organization the operator switched off
 * answers `403 mcp_disabled`, and its scope list narrows the install's.
 */
import {
  callerScopes,
  effectiveMcp,
  endExpiredSupport,
  mcpSetting,
  type TokenScope,
} from "@openodeon/core";
import { schema, type Db } from "@openodeon/db";
import { and, eq, sql } from "drizzle-orm";
import type { McpSettings } from "./settings.ts";
import { tokenHash } from "./oauth.ts";

export interface TokenCaller {
  userId: string;
  orgId: string;
  /** The member's role in `orgId`, read now. */
  role: string;
  /** The token's permission scopes, capped by the instance allow-list. */
  scopes: TokenScope[];
  /** Every scope the token was granted, before the cap. */
  grantedScopes: string[];
  clientId: string;
  /** The registered client's name, or its id when it has none. */
  clientName: string;
  expiresAt: number;
}

export type TokenCheck =
  | { ok: true; caller: TokenCaller }
  | {
      ok: false;
      status: 401 | 403 | 503;
      code:
        | "invalid_token"
        | "not_a_member"
        | "no_organization"
        | "organization_suspended"
        | "mcp_disabled";
    };

/** The token of an `Authorization: Bearer` header, or null when there is none. */
export function bearerToken(header: string | null | undefined): string | null {
  const m = /^Bearer[ ]+([A-Za-z0-9\-._~+/]+=*)\s*$/i.exec(header ?? "");
  return m ? m[1]! : null;
}

/**
 * A user's membership of an organization, read now: null for someone who is not a member, or
 * whose support access ran out.
 */
export async function membership(db: Db, orgId: string, userId: string) {
  const [member] = await db
    .select({
      role: schema.members.role,
      suspendedAt: schema.organizations.suspendedAt,
      mcpEnabled: schema.organizations.mcpEnabled,
      mcpScopes: schema.organizations.mcpScopes,
      supportEnded: sql<boolean>`coalesce(${schema.members.supportExpiresAt} <= now(), false)`,
    })
    .from(schema.members)
    .innerJoin(schema.organizations, eq(schema.organizations.id, schema.members.organizationId))
    .where(and(eq(schema.members.organizationId, orgId), eq(schema.members.userId, userId)))
    .limit(1);
  if (!member) return null;
  // Support access that ran out grants nothing, whether or not the job removed it yet.
  if (member.supportEnded) {
    await endExpiredSupport(db, userId);
    return null;
  }
  return member;
}

export async function checkAccessToken(
  db: Db,
  token: string,
  resource: string,
  settings: McpSettings,
): Promise<TokenCheck> {
  const t = schema.oauthAccessTokens;
  const [row] = await db
    .select({
      userId: t.userId,
      orgId: t.referenceId,
      scopes: t.scopes,
      resources: t.resources,
      expiresAt: t.expiresAt,
      revoked: t.revoked,
      sessionId: t.sessionId,
      clientId: schema.oauthClients.clientId,
      clientName: schema.oauthClients.name,
      disabled: schema.oauthClients.disabled,
      sessionExpiresAt: schema.authSessions.expiresAt,
    })
    .from(t)
    .innerJoin(schema.oauthClients, eq(schema.oauthClients.clientId, t.clientId))
    .leftJoin(schema.authSessions, eq(schema.authSessions.id, t.sessionId))
    .where(eq(t.token, tokenHash(token)))
    .limit(1);
  const invalid = { ok: false, status: 401, code: "invalid_token" } as const;
  const now = new Date();
  if (!row || !row.userId || row.revoked || row.expiresAt <= now || row.disabled) return invalid;
  if (row.sessionId && (!row.sessionExpiresAt || row.sessionExpiresAt <= now)) return invalid;
  const resources = Array.isArray(row.resources) ? row.resources : [];
  if (resources.length > 0 && !resources.includes(resource)) return invalid;
  if (!row.orgId) return { ok: false, status: 403, code: "no_organization" };
  const member = await membership(db, row.orgId, row.userId);
  if (!member) return { ok: false, status: 403, code: "not_a_member" };
  // A suspended organization takes no API or MCP call.
  if (member.suspendedAt) return { ok: false, status: 503, code: "organization_suspended" };
  // The organization's switch under the install's. The provider's token
  // endpoint does not know the switch, so a refresh token of a switched-off organization still
  // mints access tokens, and each is refused here at use.
  const mcp = effectiveMcp(settings, mcpSetting(member.mcpEnabled, member.mcpScopes));
  if (!mcp.enabled) return { ok: false, status: 403, code: "mcp_disabled" };
  const granted = Array.isArray(row.scopes) ? row.scopes : [];
  return {
    ok: true,
    caller: {
      userId: row.userId,
      orgId: row.orgId,
      role: member.role,
      scopes: callerScopes(granted, mcp.scopes),
      grantedScopes: granted,
      clientId: row.clientId,
      clientName: row.clientName || row.clientId,
      expiresAt: Math.floor(row.expiresAt.getTime() / 1000),
    },
  };
}
