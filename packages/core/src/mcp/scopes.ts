/**
 * OAuth scopes of MCP and API clients. They are permission names, so a token's scopes
 * narrow its user's role and never widen it. `members:manage` and `settings:manage` are not
 * scopes: member and role management and instance or event settings stay out of tokens.
 * `forms:read` and `forms:write` are scopes, for API clients: MCP callers are refused
 * on private resources whatever their scopes.
 * `push:write` is a scope (drafts), `push:send` never is: a person sends a push.
 * `builds:write` is a scope (build drafts), `builds:start` never is: a person starts a build
 *. `insights:read` is a scope. `trash:purge` never is: a person removes deleted items for good.
 * `tickets:write`, `orders:read` and `checkin:scan` are scopes; `codes:write`, `orders:write`,
 * `orders:issue` and `orders:refund` never are.
 */
import type { Permission } from "../access/permissions.ts";

export const TOKEN_SCOPES = [
  "content:read",
  "content:write",
  "content:publish",
  "media:write",
  "translations:write",
  "import:run",
  "audit:read",
  "site:write",
  "site:publish",
  "app:write",
  "app:publish",
  "forms:read",
  "forms:write",
  "push:write",
  "builds:write",
  "insights:read",
  "tickets:write",
  "orders:read",
  "checkin:scan",
] as const satisfies readonly Permission[];
export type TokenScope = (typeof TOKEN_SCOPES)[number];

export function isTokenScope(s: string): s is TokenScope {
  return (TOKEN_SCOPES as readonly string[]).includes(s);
}

/**
 * The permission scopes a call carries: the token's scopes that are permissions a token may hold,
 * capped by the instance allow-list when the operator set one (`odeon mcp enable --scopes`).
 * Anything else a token holds (`offline_access`) is not a permission and is dropped.
 */
export function callerScopes(
  tokenScopes: readonly string[],
  allowList: readonly string[] | null,
): TokenScope[] {
  const cap = allowList ? new Set(allowList) : null;
  return TOKEN_SCOPES.filter((s) => tokenScopes.includes(s) && (!cap || cap.has(s)));
}
