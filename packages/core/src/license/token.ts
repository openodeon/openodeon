/**
 * The commercial license of an install: a token openodeon signs and the operator puts in
 * `ODEON_LICENSE`. An install without one runs everything; a license adds what the AGPL terms of
 * this repository do not give, which today is one thing: taking the "Built with openodeon"
 * attribution off an organization's website, ticket pages and ticket mails (`white_label`,
 * TRADEMARK.md).
 *
 * The token is `odeon_lic_<payload>.<signature>`: the payload is JSON in base64url, the signature
 * an Ed25519 signature over the payload's base64url text, by the key the payload names (`kid`),
 * one of `LICENSE_KEYS`. `scripts/license/issue.ts` writes one.
 *
 * This file imports `node:crypto` only: the `odeon` CLI reads it too.
 */
import { createPublicKey, verify } from "node:crypto";

export const LICENSE_PREFIX = "odeon_lic_";

/** What a license can add. */
export const LICENSE_FEATURES = ["white_label"] as const;
export type LicenseFeature = (typeof LICENSE_FEATURES)[number];

export interface License {
  /** The signing key's name. */
  kid: string;
  /** Who the license is for, as openodeon wrote it. */
  licensee: string;
  features: LicenseFeature[];
  /** ISO instants. `expiresAt` null: no end. */
  issuedAt: string;
  expiresAt: string | null;
}

/** A public key licenses are checked against: 32 raw Ed25519 bytes in base64. */
export interface LicenseKey {
  kid: string;
  publicKey: string;
}

/** openodeon's license keys. A new key is added here; one taken out ends every license it signed. */
export const LICENSE_KEYS: readonly LicenseKey[] = [
  { kid: "2026", publicKey: "wZ6et96IFQraC88MDt9RCRLEEiX3rSU/4P2WoFAK7Gs=" },
];

export type LicenseCheck =
  | { ok: true; license: License }
  | { ok: false; reason: "malformed" | "unknown_key" | "bad_signature" | "expired" };

/** The DER prefix of an Ed25519 public key (SubjectPublicKeyInfo), before its 32 bytes. */
const SPKI_ED25519 = Buffer.from("302a300506032b6570032100", "hex");

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const instant = (v: unknown): v is string =>
  typeof v === "string" && ISO.test(v) && !Number.isNaN(Date.parse(v));

function payloadOf(text: string): License | null {
  let v: unknown;
  try {
    v = JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (typeof v !== "object" || v === null) return null;
  const p = v as Record<string, unknown>;
  if (p.v !== 1 || typeof p.kid !== "string" || typeof p.licensee !== "string") return null;
  if (p.licensee === "" || !Array.isArray(p.features) || !instant(p.issuedAt)) return null;
  if (p.expiresAt !== null && !instant(p.expiresAt)) return null;
  return {
    kid: p.kid,
    licensee: p.licensee,
    // A feature this release does not know adds nothing here.
    features: LICENSE_FEATURES.filter((f) => (p.features as unknown[]).includes(f)),
    issuedAt: p.issuedAt,
    expiresAt: p.expiresAt as string | null,
  };
}

/** Checks a token's signature and dates at `now`. */
export function checkLicense(
  token: string,
  now: Date,
  keys: readonly LicenseKey[] = LICENSE_KEYS,
): LicenseCheck {
  const body = token.trim();
  if (!body.startsWith(LICENSE_PREFIX)) return { ok: false, reason: "malformed" };
  const [payload, signature, ...rest] = body.slice(LICENSE_PREFIX.length).split(".");
  if (!payload || !signature || rest.length > 0) return { ok: false, reason: "malformed" };
  const license = payloadOf(payload);
  if (!license) return { ok: false, reason: "malformed" };
  const key = keys.find((k) => k.kid === license.kid);
  if (!key) return { ok: false, reason: "unknown_key" };
  const raw = Buffer.from(key.publicKey, "base64");
  const sig = Buffer.from(signature, "base64url");
  let signed = false;
  try {
    const publicKey = createPublicKey({
      key: Buffer.concat([SPKI_ED25519, raw]),
      format: "der",
      type: "spki",
    });
    signed = raw.length === 32 && verify(null, Buffer.from(payload, "utf8"), publicKey, sig);
  } catch {
    signed = false;
  }
  if (!signed) return { ok: false, reason: "bad_signature" };
  if (license.expiresAt !== null && Date.parse(license.expiresAt) <= now.getTime()) {
    return { ok: false, reason: "expired" };
  }
  return { ok: true, license };
}

/** Whether the token gives `feature` at `now`. No token gives nothing. */
export function licenseGives(
  token: string | undefined,
  feature: LicenseFeature,
  now: Date,
  keys: readonly LicenseKey[] = LICENSE_KEYS,
): boolean {
  if (!token) return false;
  const r = checkLicense(token, now, keys);
  return r.ok && r.license.features.includes(feature);
}
