/**
 * The two JWTs push needs, signed with `node:crypto`: ES256 for APNs token auth (from
 * the `.p8` key) and RS256 for Google's OAuth grant (from the service account's key).
 */
import { createPrivateKey, sign, type KeyObject } from "node:crypto";

const b64url = (b: Buffer | string) => Buffer.from(b).toString("base64url");

export function signJwt(
  alg: "ES256" | "RS256",
  header: Record<string, unknown>,
  claims: Record<string, unknown>,
  key: string | KeyObject,
): string {
  const input = `${b64url(JSON.stringify({ alg, typ: "JWT", ...header }))}.${b64url(JSON.stringify(claims))}`;
  const k = typeof key === "string" ? createPrivateKey(key) : key;
  // A JWS ES256 signature is r || s (IEEE P1363), not DER.
  const sig =
    alg === "ES256"
      ? sign("sha256", Buffer.from(input), { key: k, dsaEncoding: "ieee-p1363" })
      : sign("sha256", Buffer.from(input), k);
  return `${input}.${b64url(sig)}`;
}
