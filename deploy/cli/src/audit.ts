/**
 * Logged operator access. A CLI command that reads or changes an install's
 * data appends a `source = 'operator'` entry to the audit log of every organization it touched,
 * with the owner role, through `psql` like the rest of the CLI. `client_name` is `odeon`, and the
 * summary names the command, the operating-system user who ran it and the release.
 *
 * The owner is subject to row-level security (FORCE) unless it is a superuser, so the
 * entry is written with `odeon.org_id` set to each organization in turn. A database from before the
 * audit log gets no entry.
 */
import { userInfo } from "node:os";
import type { Install } from "./install.ts";

/**
 * Appends the entry described by the `odeon.audit_*` settings to each organization's log, or only
 * to `odeon.audit_org` when it is set. Exported for the test that runs it against a database.
 */
export const OPERATOR_AUDIT_SQL = `
DO $$
DECLARE
  o text;
BEGIN
  IF to_regclass('public.audit_log') IS NULL THEN
    RETURN;
  END IF;
  FOR o IN SELECT id FROM public.organizations
    WHERE current_setting('odeon.audit_org') IN ('', id) ORDER BY id
  LOOP
    PERFORM set_config('odeon.org_id', o, true);
    INSERT INTO public.audit_log (org_id, source, client_name, action, entity_type, entity_id, summary)
    VALUES (o, 'operator', 'odeon', current_setting('odeon.audit_action'),
      NULLIF(current_setting('odeon.audit_entity_type'), ''),
      NULLIF(current_setting('odeon.audit_entity_id'), ''),
      current_setting('odeon.audit_summary')::jsonb);
  END LOOP;
END
$$;`;

export interface OperatorEntry {
  /** `operator.backup`, `organization.create`, ... */
  action: string;
  summary: Record<string, unknown>;
  /** Only this organization; every organization when absent. */
  orgId?: string;
  entityType?: string;
  entityId?: string;
}

function osUser(): string | null {
  try {
    return userInfo().username;
  } catch {
    return null;
  }
}

/** The settings OPERATOR_AUDIT_SQL reads. */
export function operatorAuditSettings(inst: Install, e: OperatorEntry): Record<string, string> {
  return {
    "odeon.audit_action": e.action,
    "odeon.audit_org": e.orgId ?? "",
    "odeon.audit_entity_type": e.entityType ?? "",
    "odeon.audit_entity_id": e.entityId ?? "",
    "odeon.audit_summary": JSON.stringify({
      ...e.summary,
      operator: osUser(),
      release: inst.release,
    }),
  };
}

/** Appends an operator entry through the install's Postgres container. */
export async function auditOperator(inst: Install, e: OperatorEntry): Promise<void> {
  const settings = operatorAuditSettings(inst, e);
  const names = Object.keys(settings);
  const vars = Object.fromEntries(names.map((k, i) => [`v${i}`, settings[k]!]));
  const sets = names.map((k, i) => `SET ${k} TO :'v${i}';`).join("\n");
  await inst.psql(`${sets}\n${OPERATOR_AUDIT_SQL}`, vars);
}
