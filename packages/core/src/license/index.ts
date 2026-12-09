/**
 * The "Built with openodeon" attribution and who may take it off.
 *
 * Every organization's website footer, ticket pages and ticket mails carry the attribution
 * (TRADEMARK.md). An organization is white-labeled, without it, when both hold:
 *
 * - the operator switched it on for the organization: `organizations.white_label`, written by
 *   `odeon white-label` or `PUT /v1/instance/organizations/{id}/white-label`, never by the
 *   organization;
 * - the install holds a commercial license that gives `white_label` now (`ODEON_LICENSE`,
 *   `token.ts`). When the license ends, the attribution is back at once and the switch stays.
 */
import type { Tx } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { checkLicense, licenseGives, type LicenseKey } from "./token.ts";

export * from "./token.ts";

/** Where the attribution leads. */
export const ATTRIBUTION_URL = "https://openodeon.com";

/** The install's license, as the server holds it. */
export interface LicenseGate {
  /** `ODEON_LICENSE`, if set. */
  readonly token: string | undefined;
  /** Whether the license gives white-labeling at this instant. */
  whiteLabel(): boolean;
}

export function createLicenseGate(
  token: string | undefined,
  o: { now?: () => Date; keys?: readonly LicenseKey[] } = {},
): LicenseGate {
  const now = o.now ?? (() => new Date());
  return {
    token: token || undefined,
    whiteLabel: () => licenseGives(token, "white_label", now(), o.keys),
  };
}

/** An install without a license: every organization carries the attribution. */
export const NO_LICENSE: LicenseGate = { token: undefined, whiteLabel: () => false };

export const instanceLicenseSchema = z
  .object({
    valid: z.boolean().describe("Whether the license's signature holds and it has not ended."),
    reason: z
      .enum(["malformed", "unknown_key", "bad_signature", "expired"])
      .nullable()
      .describe("Why it is not valid; null when it is."),
    licensee: z.string().nullable().describe("Who it is for; null when it cannot be read."),
    features: z.array(z.string()).describe("What it gives now: `white_label`."),
    expiresAt: z.string().nullable().describe("When it ends; null for no end."),
  })
  .meta({ id: "InstanceLicense" });
export type InstanceLicense = z.infer<typeof instanceLicenseSchema>;

/** The install's license as `GET /v1/instance` shows it; null without `ODEON_LICENSE`. */
export function describeLicense(
  token: string | undefined,
  now: Date,
  keys?: readonly LicenseKey[],
): InstanceLicense | null {
  if (!token) return null;
  const r = checkLicense(token, now, keys);
  if (r.ok) {
    const { licensee, features, expiresAt } = r.license;
    return { valid: true, reason: null, licensee, features, expiresAt };
  }
  return { valid: false, reason: r.reason, licensee: null, features: [], expiresAt: null };
}

export const organizationWhiteLabelSchema = z
  .object({
    enabled: z.boolean().describe("The operator's switch for this organization."),
    effective: z
      .boolean()
      .describe(
        "Whether the organization's website, ticket pages and ticket mails go without the openodeon attribution now: the switch, while the install's license gives `white_label`.",
      ),
  })
  .meta({ id: "OrganizationWhiteLabel" });
export type OrganizationWhiteLabel = z.infer<typeof organizationWhiteLabelSchema>;

export const organizationWhiteLabelInputSchema = z
  .object({ enabled: z.boolean() })
  .strict()
  .meta({ id: "OrganizationWhiteLabelInput" });

export const whiteLabelOf = (enabled: boolean, license: LicenseGate): OrganizationWhiteLabel => ({
  enabled,
  effective: enabled && license.whiteLabel(),
});

/**
 * Whether what the organization shows the public carries the attribution, in `tx` (its withOrg).
 */
export async function attributionShown(
  tx: Tx,
  orgId: string,
  license: LicenseGate,
): Promise<boolean> {
  if (!license.whiteLabel()) return true;
  const [row] = (await tx.execute(sql`SELECT white_label FROM organizations WHERE id = ${orgId}`))
    .rows as { white_label: boolean }[];
  return !row?.white_label;
}
