/**
 * `odeon white-label enable|disable --org <slug>` and `odeon white-label status`: the operator's
 * switch that takes the "Built with openodeon" attribution off an organization's website, ticket
 * pages and ticket mails.
 *
 * The switch applies only while the install holds a commercial license that gives `white_label`:
 * `ODEON_LICENSE` in `.env`, a token openodeon signs. `enable` refuses without one; `disable` never
 * does. When the license ends the attribution is back and the switches stay as they are.
 *
 * `enable` and `disable` write `organizations.white_label` as the owner through the install's
 * Postgres container, with an `organization.white_label_update` entry in that organization's log.
 * The operator API does the same with `PUT /v1/instance/organizations/{id}/white-label`. The
 * server reads the switch on every use; a website shows the change within a minute. After adding or
 * changing `ODEON_LICENSE`, restart the server (`docker compose up -d`).
 */
import { operatorAuditSettings, OPERATOR_AUDIT_SQL } from "../audit.ts";
import { CliError } from "../errors.ts";
import type { Install } from "../install.ts";
import { checkLicense, type LicenseCheck } from "../../../../packages/core/src/license/token.ts";

export interface WhiteLabelStatus {
  /** The install's license, or null without `ODEON_LICENSE`. */
  license: {
    valid: boolean;
    reason: string | null;
    licensee: string | null;
    features: string[];
    expiresAt: string | null;
  } | null;
  /** Whether the license gives white-labeling now. */
  licensed: boolean;
  /** The organizations switched on, by slug. Without a license they still carry the attribution. */
  organizations: string[];
}

/** What `.env` holds, checked now. */
export function licenseOf(
  inst: Install,
  now = new Date(),
): Pick<WhiteLabelStatus, "license" | "licensed"> {
  const token = inst.env().get("ODEON_LICENSE");
  if (!token) return { license: null, licensed: false };
  const r: LicenseCheck = checkLicense(token, now);
  if (!r.ok) {
    return {
      license: { valid: false, reason: r.reason, licensee: null, features: [], expiresAt: null },
      licensed: false,
    };
  }
  const { licensee, features, expiresAt } = r.license;
  return {
    license: { valid: true, reason: null, licensee, features, expiresAt },
    licensed: features.includes("white_label"),
  };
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

export async function whiteLabelStatus(inst: Install): Promise<WhiteLabelStatus> {
  await ready(inst);
  const organizations = JSON.parse(
    await inst.psql(
      `SELECT coalesce(json_agg(slug ORDER BY slug), '[]'::json) FROM organizations WHERE white_label`,
    ),
  ) as string[];
  return { ...licenseOf(inst), organizations };
}

/** The switch and its audit entry, in one transaction. Exported for tests. */
export function whiteLabelSql(inst: Install, org: { id: string }, enabled: boolean) {
  const audit = operatorAuditSettings(inst, {
    action: "organization.white_label_update",
    summary: { command: `white-label ${enabled ? "enable" : "disable"} --org`, enabled },
    orgId: org.id,
    entityType: "organization",
    entityId: org.id,
  });
  const vars: Record<string, string> = { org: org.id, enabled: String(enabled) };
  const names = Object.keys(audit);
  names.forEach((k, i) => (vars[`a${i}`] = audit[k]!));
  const sql = `BEGIN;
UPDATE organizations SET white_label = (:'enabled')::boolean WHERE id = :'org';
${names.map((k, i) => `SET LOCAL ${k} TO :'a${i}';`).join("\n")}
${OPERATOR_AUDIT_SQL}
COMMIT;`;
  return { sql, vars };
}

/** `white-label enable|disable --org <slug>`. */
export async function whiteLabelSet(
  inst: Install,
  slug: string,
  enabled: boolean,
): Promise<WhiteLabelStatus> {
  await ready(inst);
  if (enabled && !licenseOf(inst).licensed) {
    throw new CliError(
      "license_required",
      "taking the openodeon attribution off needs a commercial license: set ODEON_LICENSE in .env (see TRADEMARK.md)",
    );
  }
  const id = await inst.psql("SELECT id FROM organizations WHERE slug = :'slug'", { slug });
  if (!id) throw new CliError("organization_not_found", `no organization with slug ${slug}`);
  const { sql, vars } = whiteLabelSql(inst, { id }, enabled);
  await inst.psql(sql, vars);
  return whiteLabelStatus(inst);
}
