/**
 * `odeon admin add|remove|list`: the install's instance admins, who may call the
 * operator API with a session and create organizations. Written with owner rights through the
 * postgres container: the server's role cannot write `instance_admins`, so a server bug cannot
 * make anyone an instance admin. `add` creates the account when the address has none, so the
 * person can sign in by email code right away.
 *
 * An instance admin can act in every organization, so each change appends an
 * `operator.admin_add` or `operator.admin_remove` entry to every organization's log, in the same
 * transaction.
 */
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { OPERATOR_AUDIT_SQL, operatorAuditSettings } from "../audit.ts";
import { CliError, UsageError } from "../errors.ts";
import type { Install } from "../install.ts";

export interface InstanceAdmin {
  email: string;
  createdAt: string;
}

/** Better Auth's id format: 32 random letters and digits. */
export function newAuthId(): string {
  const abc = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let out = "";
  while (out.length < 32) {
    for (const b of randomBytes(48)) if (b < 248 && out.length < 32) out += abc[b % 62];
  }
  return out;
}

export function adminEmail(email: string | undefined): string {
  const e = (email ?? "").trim().toLowerCase();
  if (!z.email().safeParse(e).success) {
    throw new UsageError(email ? `not an email address: ${email}` : "admin takes an email address");
  }
  return e;
}

export async function postgresReady(inst: Install) {
  inst.env();
  if (!(await inst.postgresHealthy())) {
    throw new CliError(
      "postgres_unhealthy",
      "postgres is not running: start the install with `docker compose up -d`",
    );
  }
}

/** Settings of an entry in every organization's log, as `SET LOCAL` lines and psql variables. */
export function auditLines(inst: Install, action: string, summary: Record<string, unknown>) {
  const audit = operatorAuditSettings(inst, { action, summary });
  const names = Object.keys(audit);
  const vars = Object.fromEntries(names.map((k, i) => [`a${i}`, audit[k]!]));
  const sql = `${names.map((k, i) => `SET LOCAL ${k} TO :'a${i}';`).join("\n")}\n${OPERATOR_AUDIT_SQL}`;
  return { sql, vars };
}

/**
 * Makes `email` an instance admin: its account (created when missing) gets an `instance_admins`
 * row. `command` names what does it in the entry (`admin add`, `init`).
 */
export function adminAddSql(inst: Install, email: string, command = "admin add") {
  const audit = auditLines(inst, "operator.admin_add", { command, email });
  const sql = `BEGIN;
INSERT INTO users (id, name, email, email_verified) VALUES (:'user_id', :'user_name', :'email', false)
  ON CONFLICT (email) DO NOTHING;
INSERT INTO instance_admins (user_id) SELECT id FROM users WHERE email = :'email' ON CONFLICT DO NOTHING;
${audit.sql}
COMMIT;`;
  return {
    sql,
    vars: { user_id: newAuthId(), user_name: email.split("@")[0]!, email, ...audit.vars },
  };
}

export function adminRemoveSql(inst: Install, email: string) {
  const audit = auditLines(inst, "operator.admin_remove", { command: "admin remove", email });
  const sql = `BEGIN;
DELETE FROM instance_admins WHERE user_id IN (SELECT id FROM users WHERE email = :'email');
${audit.sql}
COMMIT;`;
  return { sql, vars: { email, ...audit.vars } };
}

const LIST_SQL = `SELECT coalesce(json_agg(json_build_object('email', u.email, 'createdAt', a.created_at)
  ORDER BY u.email), '[]') FROM instance_admins a JOIN users u ON u.id = a.user_id`;

export async function adminList(inst: Install): Promise<{ admins: InstanceAdmin[] }> {
  await postgresReady(inst);
  return { admins: JSON.parse(await inst.psql(LIST_SQL)) as InstanceAdmin[] };
}

export async function adminAdd(inst: Install, email: string) {
  await postgresReady(inst);
  const { sql, vars } = adminAddSql(inst, email);
  await inst.psql(sql, vars);
  return adminList(inst);
}

export async function adminRemove(inst: Install, email: string) {
  await postgresReady(inst);
  const { admins } = await adminList(inst);
  if (!admins.some((a) => a.email === email)) {
    throw new CliError("not_an_admin", `${email} is not an instance admin`);
  }
  const { sql, vars } = adminRemoveSql(inst, email);
  await inst.psql(sql, vars);
  return adminList(inst);
}
