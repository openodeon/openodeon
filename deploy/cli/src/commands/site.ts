/**
 * `odeon site domains verify <hostname> --skip-dns [--org <slug>]`: marks a custom
 * domain verified with owner rights, for installs whose server cannot resolve public DNS. The
 * server verifies from DNS; this command does not, which is why it wants `--skip-dns` said.
 *
 * It appends `operator.site_domain_verify` to the organization's audit log in the same
 * transaction, and removes the domain's scheduled DNS check, which would fail on such an install
 * and turn the name `error` after seven days. Asking for a check in the admin starts them again.
 */
import { operatorAuditSettings, OPERATOR_AUDIT_SQL } from "../audit.ts";
import { CliError } from "../errors.ts";
import type { Install } from "../install.ts";
import { acrossOrgsSql } from "../owner-rls.ts";

export interface DomainRow {
  id: string;
  orgId: string;
  orgSlug: string;
  eventId: string;
  status: "pending" | "verified" | "error";
  /** The row holds the name: it was verified, now or before. */
  held: boolean;
}

/** Every organization's rows for the hostname (row-level security: see owner-rls.ts). */
const ROWS_SELECT = `SELECT d.id, d.org_id AS "orgId", o.slug AS "orgSlug", d.event_id AS "eventId",
  d.status, d.verified_at IS NOT NULL AS held, d.created_at AS "createdAt"
FROM site_domains d JOIN organizations o ON o.id = d.org_id
WHERE d.kind = 'custom' AND d.hostname = current_setting('odeon.arg_hostname')`;

/** The row to verify among those asking for `hostname`. Throws when it cannot be one. */
export function pickDomain(rows: DomainRow[], hostname: string, org?: string): DomainRow {
  const holder = rows.find((r) => r.held);
  const mine = org === undefined ? rows : rows.filter((r) => r.orgSlug === org);
  if (mine.length === 0) {
    throw new CliError(
      "domain_not_found",
      `no custom domain ${hostname}${org ? ` in organization ${org}` : ""}: add it in the admin first`,
    );
  }
  if (mine.length > 1) {
    throw new CliError(
      "domain_ambiguous",
      `${hostname} was added ${mine.length} times (${mine.map((r) => r.orgSlug).join(", ")}): name the organization with --org <slug>`,
      { organizations: mine.map((r) => r.orgSlug) },
    );
  }
  const row = mine[0]!;
  if (holder && holder.id !== row.id) {
    throw new CliError(
      "domain_taken",
      `${hostname} is held by an event of organization ${holder.orgSlug}: remove it there first`,
    );
  }
  return row;
}

/** The update, the removal of the scheduled check and the audit entry, in one transaction. */
export function verifyDomainSql(inst: Install, row: DomainRow, hostname: string) {
  const audit = operatorAuditSettings(inst, {
    action: "operator.site_domain_verify",
    orgId: row.orgId,
    entityType: "site_domain",
    entityId: row.id,
    summary: { command: "site domains verify", hostname, skipDns: true },
  });
  const vars: Record<string, string> = { id: row.id, org: row.orgId };
  const names = Object.keys(audit);
  names.forEach((k, i) => (vars[`a${i}`] = audit[k]!));
  const sql = `BEGIN;
SELECT set_config('odeon.org_id', :'org', true);
UPDATE site_domains SET status = 'verified', status_detail = NULL,
  verified_at = coalesce(verified_at, now()), failures = 0, updated_at = now()
WHERE id = :'id';
SELECT graphile_worker.remove_job('site_domains.check:' || :'id');
${names.map((k, i) => `SET LOCAL ${k} TO :'a${i}';`).join("\n")}
${OPERATOR_AUDIT_SQL}
COMMIT;`;
  return { sql, vars };
}

export async function verifyDomain(
  inst: Install,
  hostname: string,
  org?: string,
): Promise<{ hostname: string; organization: string; eventId: string; status: "verified" }> {
  inst.env();
  if (!(await inst.postgresHealthy())) {
    throw new CliError(
      "postgres_unhealthy",
      "postgres is not running: start the install with `docker compose up -d`",
    );
  }
  const name = hostname.trim().toLowerCase().replace(/\.$/, "");
  const q = acrossOrgsSql(ROWS_SELECT, { hostname: name });
  const rows = (
    JSON.parse(await inst.psql(q.sql, q.vars)) as (DomainRow & { createdAt: string })[]
  ).sort((a, b) =>
    a.orgSlug !== b.orgSlug
      ? a.orgSlug < b.orgSlug
        ? -1
        : 1
      : Date.parse(a.createdAt) - Date.parse(b.createdAt),
  );
  const row = pickDomain(rows, name, org);
  const { sql, vars } = verifyDomainSql(inst, row, name);
  await inst.psql(sql, vars);
  return { hostname: name, organization: row.orgSlug, eventId: row.eventId, status: "verified" };
}
