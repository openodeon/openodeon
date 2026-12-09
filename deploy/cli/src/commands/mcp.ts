/**
 * `odeon mcp enable [--scopes a,b] [--org-default on|off] | disable | status`: the
 * operator's switch for MCP, the OAuth provider and bearer tokens on /v1. MCP is off on a new
 * install.
 *
 * Per organization, under the install's switch: `odeon mcp enable --org <slug>
 * [--scopes a,b]`, `disable --org <slug>`, `reset --org <slug>` (follow the install's default again)
 * and `status --org <slug>`. They write `organizations.mcp_enabled` and `mcp_scopes`, with an
 * `organization.mcp_update` entry in that organization's log. `--org-default off` makes
 * organizations without a switch of their own off while the install is on.
 *
 * The CLI writes `instance_settings` (`mcp.enabled`, `mcp.scopes`) as the owner through the
 * install's Postgres container, like every other operator command, and appends
 * `operator.mcp_enable` or `operator.mcp_disable` to every organization's audit log in the same
 * transaction. The server reads the settings on every request, so the change applies at once,
 * on every replica, without a restart.
 */
import { operatorAuditSettings, OPERATOR_AUDIT_SQL } from "../audit.ts";
import { CliError, UsageError } from "../errors.ts";
import type { Install } from "../install.ts";
import type { TOKEN_SCOPES } from "../../../../packages/core/src/mcp/scopes.ts";

/** The scopes tokens may carry: `TOKEN_SCOPES` of @openodeon/core, in its order. */
export const MCP_SCOPES = [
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
] as const satisfies typeof TOKEN_SCOPES;

export interface McpStatus {
  enabled: boolean;
  /** The allow-list every token is capped to, or null for none. */
  scopes: string[] | null;
  /** Whether an organization without a switch of its own has MCP while the install has. */
  orgDefault: boolean;
  /** Organizations with a switch or scopes of their own. */
  organizations: McpOrganization[];
}

export interface McpOrganization {
  organization: string;
  /** Its own switch; null follows `orgDefault`. */
  enabled: boolean | null;
  /** Its own scopes within the install's; null takes the install's. */
  scopes: string[] | null;
  /** What its tokens get now. */
  effective: { enabled: boolean; scopes: string[] | null };
}

/** `--org-default on|off`. */
export function parseOnOff(raw: string | undefined): boolean | undefined {
  if (raw === undefined) return undefined;
  if (raw === "on") return true;
  if (raw === "off") return false;
  throw new UsageError("--org-default takes on or off");
}

/** `--scopes content:read,translations:write` as a list, refusing unknown names. */
export function parseScopes(raw: string | undefined): string[] | null {
  if (raw === undefined) return null;
  const scopes = [
    ...new Set(
      raw
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
    ),
  ];
  if (scopes.length === 0) throw new UsageError("--scopes needs at least one scope");
  const unknown = scopes.filter((s) => !(MCP_SCOPES as readonly string[]).includes(s));
  if (unknown.length) {
    throw new UsageError(
      `unknown scope ${unknown.join(", ")}; scopes are ${MCP_SCOPES.join(", ")}`,
    );
  }
  return MCP_SCOPES.filter((s) => scopes.includes(s));
}

const STATUS_SQL = `SELECT json_build_object(
  'enabled', coalesce((SELECT value = 'true'::jsonb FROM instance_settings WHERE key = 'mcp.enabled'), false),
  'scopes', (SELECT CASE WHEN jsonb_typeof(value) = 'array' THEN value END FROM instance_settings WHERE key = 'mcp.scopes'),
  'orgDefault', coalesce((SELECT value <> 'false'::jsonb FROM instance_settings WHERE key = 'mcp.org_default'), true),
  'organizations', coalesce((SELECT json_agg(json_build_object('organization', slug,
      'enabled', mcp_enabled, 'scopes', mcp_scopes) ORDER BY slug)
    FROM organizations WHERE mcp_enabled IS NOT NULL OR mcp_scopes IS NOT NULL), '[]'::json)
)`;

type Raw = Omit<McpStatus, "organizations"> & {
  organizations: Omit<McpOrganization, "effective">[];
};

/** What applies to an organization: the install's switch first, its scopes narrowed by the organization's. */
function effective(s: Omit<McpStatus, "organizations">, o: Omit<McpOrganization, "effective">) {
  const scopes =
    s.scopes && o.scopes
      ? s.scopes.filter((x) => o.scopes!.includes(x))
      : (s.scopes ?? (o.scopes ? MCP_SCOPES.filter((x) => o.scopes!.includes(x)) : null));
  return { enabled: s.enabled && (o.enabled ?? s.orgDefault), scopes };
}

async function ready(inst: Install) {
  inst.env();
  if (!(await inst.postgresHealthy())) {
    throw new CliError(
      "postgres_unhealthy",
      "postgres is not running: start the install with `docker compose up -d`",
    );
  }
}

export async function mcpStatus(inst: Install): Promise<McpStatus> {
  await ready(inst);
  const raw = JSON.parse(await inst.psql(STATUS_SQL)) as Raw;
  return {
    ...raw,
    organizations: raw.organizations.map((o) => ({ ...o, effective: effective(raw, o) })),
  };
}

/** One organization's switch, its own setting and what applies. */
export async function mcpOrgStatus(inst: Install, slug: string): Promise<McpOrganization> {
  await ready(inst);
  const org = await orgBySlug(inst, slug);
  const s = await mcpStatus(inst);
  const raw = JSON.parse(
    await inst.psql(
      `SELECT json_build_object('organization', slug, 'enabled', mcp_enabled, 'scopes', mcp_scopes)
        FROM organizations WHERE id = :'org'`,
      { org: org.id },
    ),
  ) as Omit<McpOrganization, "effective">;
  return { ...raw, effective: effective(s, raw) };
}

async function orgBySlug(inst: Install, slug: string): Promise<{ id: string; slug: string }> {
  const id = await inst.psql("SELECT id FROM organizations WHERE slug = :'slug'", { slug });
  if (!id) throw new CliError("organization_not_found", `no organization with slug ${slug}`);
  return { id, slug };
}

/** The settings change and its audit entries, in one transaction. Exported for tests. */
export function mcpSwitchSql(
  inst: Install,
  enabled: boolean,
  scopes: string[] | null,
  orgDefault?: boolean,
) {
  const audit = operatorAuditSettings(inst, {
    action: enabled ? "operator.mcp_enable" : "operator.mcp_disable",
    summary: enabled
      ? { command: "mcp enable", scopes, ...(orgDefault === undefined ? {} : { orgDefault }) }
      : { command: "mcp disable" },
  });
  const vars: Record<string, string> = {
    enabled: JSON.stringify(enabled),
    scopes: JSON.stringify(scopes),
  };
  if (orgDefault !== undefined) vars.orgDefault = JSON.stringify(orgDefault);
  const names = Object.keys(audit);
  names.forEach((k, i) => (vars[`a${i}`] = audit[k]!));
  // Disabling keeps the allow-list on record; enabling sets it (none without --scopes). The
  // default for organizations changes only when given.
  const rows = [
    `('mcp.enabled', (:'enabled')::jsonb, now())`,
    ...(enabled ? [`('mcp.scopes', (:'scopes')::jsonb, now())`] : []),
    ...(orgDefault !== undefined ? [`('mcp.org_default', (:'orgDefault')::jsonb, now())`] : []),
  ].join(", ");
  const sql = `BEGIN;
INSERT INTO instance_settings (key, value, updated_at)
VALUES ${rows}
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();
${names.map((k, i) => `SET LOCAL ${k} TO :'a${i}';`).join("\n")}
${OPERATOR_AUDIT_SQL}
COMMIT;`;
  return { sql, vars };
}

export async function mcpEnable(
  inst: Install,
  scopes: string[] | null,
  orgDefault?: boolean,
): Promise<McpStatus> {
  await ready(inst);
  const { sql, vars } = mcpSwitchSql(inst, true, scopes, orgDefault);
  await inst.psql(sql, vars);
  return mcpStatus(inst);
}

/**
 * One organization's switch and scopes and its audit entry, in one transaction. `enabled` null and
 * `scopes` null: the organization follows the install again. Exported for tests.
 */
export function mcpOrgSql(
  inst: Install,
  org: { id: string; slug: string },
  enabled: boolean | null,
  scopes: string[] | null,
  command: string,
) {
  const audit = operatorAuditSettings(inst, {
    action: "organization.mcp_update",
    summary: { command, enabled, scopes },
    orgId: org.id,
    entityType: "organization",
    entityId: org.id,
  });
  const vars: Record<string, string> = {
    org: org.id,
    enabled: enabled === null ? "" : String(enabled),
    scopes: scopes ? `{${scopes.join(",")}}` : "",
  };
  const names = Object.keys(audit);
  names.forEach((k, i) => (vars[`a${i}`] = audit[k]!));
  const sql = `BEGIN;
UPDATE organizations SET mcp_enabled = NULLIF(:'enabled', '')::boolean,
  mcp_scopes = NULLIF(:'scopes', '')::text[]
WHERE id = :'org';
${names.map((k, i) => `SET LOCAL ${k} TO :'a${i}';`).join("\n")}
${OPERATOR_AUDIT_SQL}
COMMIT;`;
  return { sql, vars };
}

/** `mcp enable|disable|reset --org <slug>`. */
export async function mcpOrgSet(
  inst: Install,
  slug: string,
  enabled: boolean | null,
  scopes: string[] | null,
  command: string,
): Promise<McpOrganization> {
  await ready(inst);
  const org = await orgBySlug(inst, slug);
  const { sql, vars } = mcpOrgSql(inst, org, enabled, scopes, command);
  await inst.psql(sql, vars);
  return mcpOrgStatus(inst, slug);
}

export async function mcpDisable(inst: Install): Promise<McpStatus> {
  await ready(inst);
  const { sql, vars } = mcpSwitchSql(inst, false, null);
  await inst.psql(sql, vars);
  return mcpStatus(inst);
}
