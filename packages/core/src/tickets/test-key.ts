/**
 * Test checkouts (C10): only staff make test orders. A test order is a real-looking ticket mailed
 * from the organizer's domain, so the public may not make one: `POST /v1/events/{id}/orders` with
 * `test: true` needs the edition's test key, which staff with `tickets:write` read as the test
 * checkout address (`/tickets?test={key}`) and the checkout page sends as `testKey`.
 *
 * The key is the first 16 bytes of HMAC-SHA-256, under a key derived by HKDF from the install's
 * auth secret, of `{editionId}:{testKeyVersion}`, in base64url (22 characters), as preview links
 * are signed: the server holds no new secret. `ticket_settings.test_key_version` is part of it, so
 * raising it (`rotateTestKey`, `test-checkout.ts`) revokes every address given before; rotating the auth secret
 * revokes them all.
 */
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";

const LABEL = "openodeon ticket test key v1";

/** The test key of `editionId` at `version`. */
export function testKey(secret: string, editionId: string, version: number): string {
  const key = Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), LABEL, 32));
  return createHmac("sha256", key)
    .update(`${editionId.toLowerCase()}:${version}`)
    .digest()
    .subarray(0, 16)
    .toString("base64url");
}

/** Whether `given` is the edition's test key at `version`, compared in constant time. */
export function testKeyMatches(
  secret: string,
  editionId: string,
  version: number,
  given: string,
): boolean {
  const want = Buffer.from(testKey(secret, editionId, version), "base64url");
  const got = Buffer.from(given, "base64url");
  return got.length === want.length && timingSafeEqual(got, want);
}
