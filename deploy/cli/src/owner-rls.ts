// The owner role and row-level security.
//
// Tenant tables force row-level security on their owner. In the Compose install the owner is the
// cluster's superuser, which bypasses it; a managed Postgres has no superuser (RDS's master user is
// not one and has no BYPASSRLS), so there the owner sees a tenant table's rows only through a
// policy: org_isolation with `odeon.org_id` set, or one of the owner-only policies a setting turns
// on. Everything the CLI reads across organizations goes through the helpers here, which work for
// both kinds of owner.
import { randomBytes } from "node:crypto";

/** True when the current role bypasses row-level security (superuser or BYPASSRLS). */
const OWNER_BYPASSES = `(SELECT rolsuper OR rolbypassrls FROM pg_catalog.pg_roles WHERE rolname = current_user)`;

export const OWNER_BYPASSES_RLS_SQL = `SELECT ${OWNER_BYPASSES}`;

/**
 * SQL that runs `select` once per organization with `odeon.org_id` set to it, or once when the
 * owner bypasses row-level security, and prints the rows as one JSON array. Every row of a tenant
 * table belongs to one organization, so each is printed once. `select` reads its parameters with
 * `current_setting('odeon.arg_<name>')`, set from `params`; psql variables do not reach inside the
 * block.
 */
export function acrossOrgsSql(
  select: string,
  params: Record<string, string> = {},
): { sql: string; vars: Record<string, string> } {
  const names = Object.keys(params);
  for (const n of names) if (!/^[a-z_]+$/.test(n)) throw new Error(`bad parameter name: ${n}`);
  if (select.includes("$odeon$")) throw new Error("select must not contain $odeon$");
  const vars = Object.fromEntries(names.map((n, i) => [`p${i}`, params[n]!]));
  const sql = `${names.map((n, i) => `SET odeon.arg_${n} TO :'p${i}';`).join("\n")}
CREATE TEMP TABLE odeon_rows (row jsonb);
DO $odeon$
DECLARE
  o text;
BEGIN
  IF ${OWNER_BYPASSES} THEN
    INSERT INTO odeon_rows SELECT to_jsonb(q) FROM (${select}) q;
  ELSE
    FOR o IN SELECT id FROM public.organizations ORDER BY id LOOP
      PERFORM set_config('odeon.org_id', o, true);
      INSERT INTO odeon_rows SELECT to_jsonb(q) FROM (${select}) q;
    END LOOP;
  END IF;
END
$odeon$;
SELECT coalesce(json_agg(row), '[]') FROM odeon_rows;`;
  return { sql, vars };
}

/** Name prefix of the read policies `odeon backup` adds for the length of a dump. */
export const BACKUP_POLICY_PREFIX = "odeon_backup_read_";

/**
 * For a backup by an owner that does not bypass row-level security: pg_dump runs with row
 * security on (`--enable-row-security`) and reads every row through a read policy for the owner
 * on each table that would hide rows from it, on only while the dump's session sets
 * `odeon.backup` to this backup's token (PGOPTIONS). Each policy is created and dropped in a
 * transaction of its own, so the CLI holds one table's lock at a time and never deadlocks with the
 * server; `lock_timeout` bounds how long it waits behind a long transaction.
 *
 * The policies are in the dump (they exist while it runs); `odeon restore` drops them again
 * (DROP_BACKUP_POLICIES_SQL). The token in the name keeps two backups from dropping each other's.
 * A database restored by hand with pg_restore keeps them, which is harmless: they name only the
 * owner and need a setting nobody else sets.
 */
export function backupPolicies(token = randomBytes(8).toString("hex")) {
  const name = BACKUP_POLICY_PREFIX + token;
  const create = `SET lock_timeout = '10s';
SELECT format('CREATE POLICY %I ON %s FOR SELECT TO CURRENT_USER USING (current_setting(''odeon.backup'', true) = %L)',
    :'name', c.oid::regclass, :'token')
  FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p') AND c.relrowsecurity
    AND n.nspname NOT IN ('pg_catalog', 'information_schema') AND n.nspname NOT LIKE 'pg\\_%'
    AND (c.relforcerowsecurity OR c.relowner <> (SELECT oid FROM pg_catalog.pg_roles WHERE rolname = current_user))
  ORDER BY 1 \\gexec`;
  const drop = `SET lock_timeout = '10s';
SELECT format('DROP POLICY %I ON %s', p.polname, p.polrelid::regclass)
  FROM pg_catalog.pg_policy p WHERE p.polname = :'name' ORDER BY 1 \\gexec`;
  return {
    name,
    token,
    vars: { name, token },
    create,
    drop,
    /** PGOPTIONS for pg_dump's session. */
    pgOptions: `-c odeon.backup=${token}`,
  };
}

/** Drops every backup read policy: after a restore, before anything else runs on the database. */
export const DROP_BACKUP_POLICIES_SQL = `SELECT format('DROP POLICY %I ON %s', p.polname, p.polrelid::regclass)
  FROM pg_catalog.pg_policy p WHERE p.polname LIKE '${BACKUP_POLICY_PREFIX.replace(/_/g, "\\_")}%' ORDER BY 1 \\gexec`;
