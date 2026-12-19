/**
 * Registers an iOS bundle id in an Apple developer account with the organizer's own App Store
 * Connect API key: what "Certificates, Identifiers & Profiles" does by hand. The app record in
 * App Store Connect is not made here: Apple's API has no call for it.
 */
import { ServiceError, type AppleBundleIdRegistrar } from "@openodeon/core";
import { signJwt } from "../push/jwt.ts";

const BUNDLE_IDS = "https://api.appstoreconnect.apple.com/v1/bundleIds";

/** Apple's answer to a refused call, as it words it. */
async function refused(res: Response): Promise<ServiceError> {
  let detail = "";
  try {
    const body = (await res.json()) as { errors?: { detail?: string; title?: string }[] };
    detail = body.errors?.[0]?.detail ?? body.errors?.[0]?.title ?? "";
  } catch {
    // not JSON
  }
  return new ServiceError("apple_refused", 502, { status: res.status, detail });
}

export function appleBundleIdRegistrar(fetchFn: typeof fetch = fetch): AppleBundleIdRegistrar {
  return async (key, identifier) => {
    const now = Math.floor(Date.now() / 1000);
    const token = signJwt(
      "ES256",
      { kid: key.keyId },
      { iss: key.issuerId, iat: now, exp: now + 300, aud: "appstoreconnect-v1" },
      key.p8,
    );
    const call = (url: string, init: RequestInit = {}) =>
      fetchFn(url, {
        ...init,
        headers: { authorization: `Bearer ${token}`, ...init.headers },
        signal: AbortSignal.timeout(15_000),
      }).catch(() => {
        throw new ServiceError("apple_refused", 502, { status: 0, detail: "" });
      });
    const found = await call(
      `${BUNDLE_IDS}?filter[identifier]=${encodeURIComponent(identifier)}&fields[bundleIds]=identifier&limit=200`,
    );
    if (!found.ok) throw await refused(found);
    const list = (await found.json()) as { data?: { attributes?: { identifier?: string } }[] };
    // The filter also answers identifiers that only start with the value.
    if (list.data?.some((b) => b.attributes?.identifier === identifier)) return { created: false };
    const made = await call(BUNDLE_IDS, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        data: {
          type: "bundleIds",
          attributes: {
            identifier,
            // A name takes letters, digits and spaces only.
            name: identifier.replace(/[^A-Za-z0-9]+/g, " "),
            platform: "IOS",
          },
        },
      }),
    });
    if (!made.ok) throw await refused(made);
    return { created: true };
  };
}
