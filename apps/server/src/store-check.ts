/**
 * What a build start asks the stores (`StoreCheck` of the core), with the organizer's own
 * credential.
 *
 * Apple, with the App Store Connect API key: the identifier of the app's bundle id, which a
 * build is signed for, and, for a build that goes to the store, the app in App Store Connect,
 * which only a person creates.
 *
 * Google Play, with the service account: an edit of the app is opened and dropped, the first
 * thing an upload does. It needs the app to exist in the Play Console and the account to be
 * invited to it.
 *
 * Only an answer that names the organizer's mistake refuses the build. No answer, a 5xx or a
 * 429 lets it through.
 */
import { storeRefused, type StoreCheck } from "@openodeon/core";
import { GOOGLE_TOKEN_URL } from "./push/fcm.ts";
import { signJwt } from "./push/jwt.ts";

const APPLE = "https://api.appstoreconnect.apple.com/v1";
const PLAY = "https://androidpublisher.googleapis.com/androidpublisher/v3/applications";
const PLAY_SCOPE = "https://www.googleapis.com/auth/androidpublisher";
const TIMEOUT_MS = 15_000;

export interface StoreCheckOptions {
  /** Stand in for the stores' APIs (tests). */
  appleFetch?: typeof fetch;
  googleFetch?: typeof fetch;
}

/** An answer, or null when the store did not give one that says anything about the organizer. */
async function ask(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
): Promise<Response | null> {
  try {
    const res = await fetchFn(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.status === 429 || res.status >= 500) {
      await res.body?.cancel().catch(() => {});
      return null;
    }
    return res;
  } catch {
    return null;
  }
}

async function checkApple(
  fetchFn: typeof fetch,
  input: Extract<Parameters<StoreCheck>[0], { platform: "ios" }>,
): Promise<void> {
  const now = Math.floor(Date.now() / 1000);
  let token: string;
  try {
    token = signJwt(
      "ES256",
      { kid: input.key.keyId },
      { iss: input.key.issuerId, iat: now, exp: now + 300, aud: "appstoreconnect-v1" },
      input.key.p8,
    );
  } catch {
    throw storeRefused("apple", "key");
  }
  /** Whether Apple lists `identifier` under `path`; null when it did not say. */
  const has = async (path: string, filter: string, field: string): Promise<boolean | null> => {
    const type = path.slice(1);
    const res = await ask(
      fetchFn,
      `${APPLE}${path}?filter[${filter}]=${encodeURIComponent(input.appId)}&fields[${type}]=${field}&limit=200`,
      { headers: { authorization: `Bearer ${token}` } },
    );
    if (!res) return null;
    if (res.status === 401) throw storeRefused("apple", "key");
    if (res.status === 403) throw storeRefused("apple", "access");
    if (!res.ok) return null;
    const body = (await res.json().catch(() => null)) as {
      data?: { attributes?: Record<string, unknown> }[];
    } | null;
    if (!Array.isArray(body?.data)) return null;
    // The filter also answers ids that only start with the value.
    return body.data.some((d) => d.attributes?.[field] === input.appId);
  };
  if ((await has("/bundleIds", "identifier", "identifier")) === false) {
    throw storeRefused("apple", "bundle_id");
  }
  if (input.uploads && (await has("/apps", "bundleId", "bundleId")) === false) {
    throw storeRefused("apple", "app");
  }
}

async function checkPlay(
  fetchFn: typeof fetch,
  input: Extract<Parameters<StoreCheck>[0], { platform: "android" }>,
): Promise<void> {
  const iat = Math.floor(Date.now() / 1000);
  let assertion: string;
  try {
    const account = JSON.parse(input.serviceAccount) as {
      client_email?: unknown;
      private_key?: unknown;
    };
    if (typeof account.client_email !== "string" || typeof account.private_key !== "string") {
      throw new Error("not a service account key");
    }
    // The token endpoint is Google's, whatever the file names (see push/fcm.ts).
    assertion = signJwt(
      "RS256",
      {},
      { iss: account.client_email, scope: PLAY_SCOPE, aud: GOOGLE_TOKEN_URL, iat, exp: iat + 300 },
      account.private_key,
    );
  } catch {
    throw storeRefused("play", "key");
  }
  const granted = await ask(fetchFn, GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion,
    }).toString(),
  });
  if (!granted) return;
  // Google refuses the assertion of a key that was deleted, or of an account that is gone.
  if (!granted.ok) throw storeRefused("play", "key");
  const token = ((await granted.json().catch(() => null)) as { access_token?: unknown } | null)
    ?.access_token;
  if (typeof token !== "string") return;
  const edits = `${PLAY}/${encodeURIComponent(input.appId)}/edits`;
  const headers = { authorization: `Bearer ${token}` };
  const edit = await ask(fetchFn, edits, { method: "POST", headers });
  if (!edit) return;
  if (edit.status === 401) throw storeRefused("play", "key");
  if (edit.status === 403) throw storeRefused("play", "access");
  if (edit.status === 404) throw storeRefused("play", "app");
  if (!edit.ok) return;
  const id = ((await edit.json().catch(() => null)) as { id?: unknown } | null)?.id;
  // Nothing was put in the edit; dropping it is tidiness, and Google drops it anyway.
  if (typeof id === "string") {
    const dropped = await ask(fetchFn, `${edits}/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers,
    });
    await dropped?.body?.cancel().catch(() => {});
  }
}

export function storeCheck(o: StoreCheckOptions = {}): StoreCheck {
  return (input) =>
    input.platform === "ios"
      ? checkApple(o.appleFetch ?? fetch, input)
      : checkPlay(o.googleFetch ?? fetch, input);
}
