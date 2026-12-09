/**
 * MCP and API clients per organization. The install's switch
 * is the ceiling: `mcp.enabled` off is off everywhere, and `mcp.scopes` bounds every token. Under
 * it, each organization has its own switch and scopes, columns of ours on `organizations`
 * (`mcp_enabled`, `mcp_scopes`), which only the operator writes (`odeon mcp ... --org`, `PUT
 * /v1/instance/organizations/{id}/mcp`):
 *
 * - `mcp_enabled` null follows the install's default for organizations, `mcp.org_default` in
 *   `instance_settings` (absent: on). A self-hoster's one organization therefore follows the
 *   install's switch; an operator who sells MCP per plan sets the default off and turns
 *   it on per organization.
 * - `mcp_scopes` null takes the install's list; a list narrows it (the intersection).
 *
 * The server reads both with the token's membership on every request, so a change applies at
 * once: an organization switched off answers `403 mcp_disabled` to its existing tokens.
 */
import type { Db, Tx } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { isTokenScope, TOKEN_SCOPES, type TokenScope } from "./scopes.ts";

/** The install's settings: the ceiling and the default for organizations. */
export interface InstanceMcp {
  enabled: boolean;
  /** The allow-list every token is capped to, or null for none. */
  scopes: TokenScope[] | null;
  /** Whether an organization without a switch of its own has MCP while the install has. */
  orgDefault: boolean;
}

/** An organization's own setting, as stored. */
export interface OrganizationMcpSetting {
  enabled: boolean | null;
  scopes: TokenScope[] | null;
}

/** What tokens of the organization get now. */
export interface EffectiveMcp {
  enabled: boolean;
  /** The cap on every token's scopes, or null for none. */
  scopes: TokenScope[] | null;
}

const scopeList = (v: unknown): TokenScope[] | null =>
  Array.isArray(v) ? TOKEN_SCOPES.filter((s) => v.some((x) => x === s && isTokenScope(x))) : null;

export async function readInstanceMcp(db: Db | Tx): Promise<InstanceMcp> {
  const rows = (
    await db.execute(sql`SELECT key, value FROM instance_settings
      WHERE key IN ('mcp.enabled', 'mcp.scopes', 'mcp.org_default')`)
  ).rows as { key: string; value: unknown }[];
  const byKey = new Map(rows.map((r) => [r.key, r.value]));
  return {
    enabled: byKey.get("mcp.enabled") === true,
    scopes: scopeList(byKey.get("mcp.scopes")),
    orgDefault: byKey.get("mcp.org_default") !== false,
  };
}

/** The organization's columns as a setting. */
export function mcpSetting(enabled: boolean | null, scopes: unknown): OrganizationMcpSetting {
  return { enabled, scopes: scopeList(scopes) };
}

/** Both lists' common scopes, in TOKEN_SCOPES order; null when neither caps. */
function narrow(a: TokenScope[] | null, b: TokenScope[] | null): TokenScope[] | null {
  if (!a) return b;
  if (!b) return a;
  return a.filter((s) => b.includes(s));
}

export function effectiveMcp(inst: InstanceMcp, org: OrganizationMcpSetting): EffectiveMcp {
  return {
    enabled: inst.enabled && (org.enabled ?? inst.orgDefault),
    scopes: narrow(inst.scopes, org.scopes),
  };
}

export const organizationMcpSchema = z
  .object({
    enabled: z
      .boolean()
      .nullable()
      .describe(
        "The organization's own switch; null follows the install's default for organizations (`odeon mcp enable --org-default on|off`).",
      ),
    scopes: z
      .array(z.string())
      .nullable()
      .describe(
        "The organization's own scope list, within the install's; null takes the install's.",
      ),
    effective: z
      .object({
        enabled: z
          .boolean()
          .describe(
            "Whether the organization's MCP and API clients work now: the install's switch, then the organization's or the default.",
          ),
        scopes: z
          .array(z.string())
          .nullable()
          .describe("The scopes every token of the organization is capped to; null for none."),
      })
      .describe("What applies, with the install's settings."),
  })
  .meta({ id: "OrganizationMcp" });
export type OrganizationMcp = z.infer<typeof organizationMcpSchema>;

export const organizationMcpInputSchema = z
  .object({
    enabled: z
      .boolean()
      .nullable()
      .optional()
      .describe("true or false sets the switch; null follows the install's default again."),
    scopes: z
      .array(z.enum(TOKEN_SCOPES))
      .max(TOKEN_SCOPES.length)
      .nullable()
      .optional()
      .describe("A scope list within the install's; null takes the install's. Absent: unchanged."),
  })
  .strict()
  .meta({ id: "OrganizationMcpInput" });
export type OrganizationMcpInput = z.infer<typeof organizationMcpInputSchema>;

export function organizationMcp(inst: InstanceMcp, org: OrganizationMcpSetting): OrganizationMcp {
  return { enabled: org.enabled, scopes: org.scopes, effective: effectiveMcp(inst, org) };
}
