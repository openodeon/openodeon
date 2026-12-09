/**
 * Who is calling a service, passed explicitly to every service call. The HTTP layer
 * builds it from the session; MCP, imports and jobs build their own, so every path is checked and
 * audited the same way.
 */
import type { Role } from "./permissions.ts";

/** Where a call came from, as the audit log records it. */
export const CALLER_SOURCES = ["admin", "api", "mcp", "job"] as const;
export type CallerSource = (typeof CALLER_SOURCES)[number];

/** Where a translatable value came from, as translation_state records it. */
export type TranslationOrigin = "admin" | "api" | "mcp" | "import";

export interface CallerContext {
  /** The active organization: every query runs through withOrg for it. */
  orgId: string;
  /** The acting user, null for the system (a job without a user). */
  userId: string | null;
  /** The member's role as Better Auth stores it (`editor`, `admin,translator`). */
  role: string;
  /** OAuth scopes of the token, when the call carries one: they narrow the role, never widen it. */
  scopes?: readonly string[];
  source: CallerSource;
  /** The OAuth client of an MCP or API call. */
  clientName?: string;
  requestId?: string;
  /** The MCP tool that made the call: recorded as `tool` in the summary of its entries. */
  tool?: string;
  /**
   * Recorded as the origin of translatable values this call writes. Defaults to the source; a job
   * that writes content on behalf of an import sets `import`. A job without one records `api`,
   * since translation_state has no `job` origin.
   */
  origin?: TranslationOrigin;
}

/** The caller a job acts as when no user started it: every permission, no user. */
export function systemCaller(orgId: string, requestId?: string): CallerContext {
  const role: Role = "owner";
  return { orgId, userId: null, role, source: "job", requestId };
}

export function translationOrigin(ctx: CallerContext): TranslationOrigin {
  if (ctx.origin) return ctx.origin;
  return ctx.source === "job" ? "api" : ctx.source;
}
