/**
 * `odeon limits set [--org <slug>] <key> <n|none>` and `odeon limits list`: the
 * per-organization limits, `custom_domains`, `storage_bytes` (in bytes), `events`, `members` and
 * `live_streams`. The operator API sets the overrides too. The install's default is `limits.<key>` in `instance_settings`
 * (absent: no limit, what a self-hoster gets); `--org` writes that organization's override in
 * `organization_limits`. `none` removes the default or the override.
 *
 * Written with owner rights through the postgres container, which the server's role cannot do,
 * with an `operator.limits_set` audit entry in the same transaction: in the organization's log
 * for an override, in every organization's for the default.
 */
import { operatorAuditSettings, OPERATOR_AUDIT_SQL } from "../audit.ts";
import { CliError, UsageError } from "../errors.ts";
import type { Install } from "../install.ts";
import { acrossOrgsSql } from "../owner-rls.ts";
import type { LIMIT_KEYS as CORE_LIMIT_KEYS } from "../../../../packages/core/src/limits/index.ts";

/** The limits there are: the `key` check of `organization_limits`. */
export const LIMIT_KEYS = [
  "custom_domains",
  "storage_bytes",
  "events",
  "members",
  "live_streams",
] as const satisfies typeof CORE_LIMIT_KEYS;
export type LimitKey = (typeof LIMIT_KEYS)[number];

export interface Limits {
  /** The install's defaults; null is no limit. */
  defaults: Record<LimitKey, number | null>;
  overrides: { organization: string; key: LimitKey; value: number }[];
}

export function parseLimit(key: string | undefined, value: string | undefined) {
  if (!(LIMIT_KEYS as readonly string[]).includes(key ?? "")) {
    throw new UsageError(`limits set takes a limit (${LIMIT_KEYS.join(", ")}) and a value`);
  }
  // Up to 2^53 - 1, what the server reads exactly: storage_bytes goes past 32 bits.
  if (
    value !== "none" &&
    (!/^\d{1,16}$/.test(value ?? "") || !Number.isSafeInteger(Number(value)))
  ) {
    throw new UsageError("the value is a whole number, or `none` for no limit");
  }
  return { key: key as LimitKey, value: value === "none" ? null : Number(value) };
}

const DEFAULTS_SQL = `SELECT json_build_object(${LIMIT_KEYS.map(
  (k) =>
    `'${k}', (SELECT CASE WHEN jsonb_typeof(value) = 'number' THEN value END FROM instance_settings WHERE key = 'limits.${k}')`,
).join(", ")})`;

/** Every organization's overrides (row-level security: see owner-rls.ts). */
const OVERRIDES_SELECT = `SELECT o.slug AS organization, l.key, l.value
FROM organization_limits l JOIN organizations o ON o.id = l.org_id`;

async function ready(inst: Install) {
  inst.env();
  if (!(await inst.postgresHealthy())) {
    throw new CliError(
      "postgres_unhealthy",
      "postgres is not running: start the install with `docker compose up -d`",
    );
  }
}

export async function limitsList(inst: Install): Promise<Limits> {
  await ready(inst);
  const defaults = JSON.parse(await inst.psql(DEFAULTS_SQL)) as Limits["defaults"];
  const q = acrossOrgsSql(OVERRIDES_SELECT);
  const overrides = (JSON.parse(await inst.psql(q.sql, q.vars)) as Limits["overrides"]).sort(
    (a, b) =>
      a.organization !== b.organization
        ? a.organization < b.organization
          ? -1
          : 1
        : a.key < b.key
          ? -1
          : a.key > b.key
            ? 1
            : 0,
  );
  return { defaults, overrides };
}

/** The write and its audit entries, in one transaction. `orgId` null writes the default. */
export function limitsSetSql(
  inst: Install,
  key: LimitKey,
  value: number | null,
  org: { id: string; slug: string } | null,
) {
  const audit = operatorAuditSettings(inst, {
    action: "operator.limits_set",
    summary: { command: "limits set", key, value, organization: org?.slug ?? null },
    ...(org ? { orgId: org.id } : {}),
  });
  const vars: Record<string, string> = { key, setting: `limits.${key}`, org: org?.id ?? "" };
  if (value !== null) vars.value = String(value);
  const names = Object.keys(audit);
  names.forEach((k, i) => (vars[`a${i}`] = audit[k]!));
  const write = org
    ? value === null
      ? `DELETE FROM organization_limits WHERE org_id = :'org' AND key = :'key';`
      : `INSERT INTO organization_limits (org_id, key, value) VALUES (:'org', :'key', (:'value')::bigint)
ON CONFLICT (org_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();`
    : value === null
      ? `DELETE FROM instance_settings WHERE key = :'setting';`
      : `INSERT INTO instance_settings (key, value, updated_at) VALUES (:'setting', (:'value')::jsonb, now())
ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now();`;
  const sql = `BEGIN;
SELECT set_config('odeon.org_id', :'org', true);
${write}
${names.map((k, i) => `SET LOCAL ${k} TO :'a${i}';`).join("\n")}
${OPERATOR_AUDIT_SQL}
COMMIT;`;
  return { sql, vars };
}

export async function limitsSet(
  inst: Install,
  key: LimitKey,
  value: number | null,
  orgSlug?: string,
): Promise<Limits> {
  await ready(inst);
  let org: { id: string; slug: string } | null = null;
  if (orgSlug !== undefined) {
    const id = await inst.psql("SELECT id FROM organizations WHERE slug = :'slug'", {
      slug: orgSlug,
    });
    if (!id) throw new CliError("organization_not_found", `no organization with slug ${orgSlug}`);
    org = { id, slug: orgSlug };
  }
  const { sql, vars } = limitsSetSql(inst, key, value, org);
  await inst.psql(sql, vars);
  return limitsList(inst);
}
