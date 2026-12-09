/**
 * FCM HTTP v1. One Firebase project per event:
 * the credential is the customer's service account. An OAuth access token comes from the JWT
 * bearer grant (an RS256 assertion) and is kept until a minute before it expires, per client email
 * and private key.
 *
 * The token endpoint is Google's, whatever the service account file names: a `token_uri` in a
 * stored file would let whoever enters it point the server at any address.
 */
import { createHash } from "node:crypto";
import type { DeliveryResult, FcmCredential, PushMessage, PushTarget } from "@openodeon/core";
import { PUSH_TTL_SECONDS } from "./apns.ts";
import { signJwt } from "./jwt.ts";

const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const FCM_BASE_URL = "https://fcm.googleapis.com";

export interface FcmOptions {
  /** Replace Google's addresses (tests). */
  baseUrl?: string;
  tokenUrl?: string;
  fetch?: typeof fetch;
  now?: () => number;
  requestTimeoutMs?: number;
}

interface FcmError {
  error?: {
    code?: number;
    status?: string;
    message?: string;
    details?: { "@type"?: string; errorCode?: string }[];
  };
}

/** The FCM message of a push: `data` values are strings, so the payload is JSON text. */
export function fcmMessage(token: string, m: PushMessage): Record<string, unknown> {
  return {
    token,
    notification: m.body !== undefined ? { title: m.title, body: m.body } : { title: m.title },
    data: { odeon: JSON.stringify(m.payload) },
    android: {
      priority: "HIGH",
      ttl: `${PUSH_TTL_SECONDS}s`,
      collapse_key: m.collapseId,
      notification: { sound: "default", tag: m.collapseId },
    },
  };
}

/** What an FCM answer means for the install. */
export function mapFcm(status: number, err: FcmError, retryAfter?: string | null): DeliveryResult {
  const code = err.error?.details?.find((d) => d.errorCode)?.errorCode ?? err.error?.status;
  const message = err.error?.message ?? "";
  if (code === "UNREGISTERED" || status === 404) {
    return { status: "invalid", error: code ?? "UNREGISTERED" };
  }
  if (code === "SENDER_ID_MISMATCH") return { status: "invalid", error: code };
  if (code === "INVALID_ARGUMENT" && /registration token/i.test(message)) {
    return { status: "invalid", error: code };
  }
  if (status === 429 || status >= 500 || code === "UNAVAILABLE" || code === "INTERNAL") {
    const seconds = Number(retryAfter);
    return {
      status: "retry",
      error: code ?? `http_${status}`,
      ...(Number.isFinite(seconds) && seconds > 0 ? { retryAfterMs: seconds * 1000 } : {}),
    };
  }
  return { status: "failed", error: code ?? `http_${status}` };
}

export class FcmTransport {
  private readonly tokens = new Map<string, { token: string; exp: number }>();
  /** Token requests in flight by credential: the sends of a batch wait for the one. */
  private readonly renewals = new Map<string, Promise<string | DeliveryResult>>();
  private readonly fetch: typeof fetch;
  private readonly baseUrl: string;
  private readonly tokenUrl: string;
  private readonly now: () => number;
  private readonly timeout: number;

  constructor(opts: FcmOptions = {}) {
    this.fetch = opts.fetch ?? fetch;
    this.baseUrl = (opts.baseUrl ?? FCM_BASE_URL).replace(/\/$/, "");
    this.tokenUrl = opts.tokenUrl ?? GOOGLE_TOKEN_URL;
    this.now = opts.now ?? Date.now;
    this.timeout = opts.requestTimeoutMs ?? 15_000;
  }

  /** An access token for the service account, or a delivery result saying why there is none. */
  private async accessToken(c: FcmCredential, renew: boolean): Promise<string | DeliveryResult> {
    // The key's hash too: the client email is public, and another organization may name it.
    const key = `${c.clientEmail}:${createHash("sha256").update(c.privateKey).digest("base64url")}`;
    const cached = this.tokens.get(key);
    if (!renew && cached && this.now() < cached.exp) return cached.token;
    let renewal = this.renewals.get(key);
    if (!renewal) {
      renewal = this.requestToken(c, key).finally(() => this.renewals.delete(key));
      this.renewals.set(key, renewal);
    }
    return renewal;
  }

  private async requestToken(c: FcmCredential, key: string): Promise<string | DeliveryResult> {
    const iat = Math.floor(this.now() / 1000);
    let assertion: string;
    try {
      assertion = signJwt(
        "RS256",
        {},
        { iss: c.clientEmail, scope: SCOPE, aud: this.tokenUrl, iat, exp: iat + 3600 },
        c.privateKey,
      );
    } catch {
      return { status: "failed", error: "fcm_key_unusable" };
    }
    let res: Response;
    try {
      res = await this.fetch(this.tokenUrl, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
          assertion,
        }).toString(),
        signal: AbortSignal.timeout(this.timeout),
      });
    } catch {
      return { status: "retry", error: "fcm_auth_network" };
    }
    if (!res.ok) {
      return res.status === 429 || res.status >= 500
        ? { status: "retry", error: `fcm_auth_http_${res.status}` }
        : { status: "failed", error: "fcm_auth" };
    }
    const j = (await res.json()) as { access_token?: string; expires_in?: number };
    if (!j.access_token) return { status: "failed", error: "fcm_auth" };
    // Tokens of keys no longer sent with (a rotated or removed credential) leave once expired.
    for (const [k, t] of this.tokens) if (this.now() >= t.exp) this.tokens.delete(k);
    this.tokens.set(key, {
      token: j.access_token,
      exp: this.now() + ((j.expires_in ?? 3600) - 60) * 1000,
    });
    return j.access_token;
  }

  async send(c: FcmCredential, target: PushTarget, m: PushMessage): Promise<DeliveryResult> {
    const url = `${this.baseUrl}/v1/projects/${encodeURIComponent(c.projectId)}/messages:send`;
    const body = JSON.stringify({ message: fcmMessage(target.token, m) });
    for (const renew of [false, true]) {
      const token = await this.accessToken(c, renew);
      if (typeof token !== "string") return token;
      let res: Response;
      try {
        res = await this.fetch(url, {
          method: "POST",
          headers: { authorization: `Bearer ${token}`, "content-type": "application/json" },
          body,
          signal: AbortSignal.timeout(this.timeout),
        });
      } catch {
        return { status: "retry", error: "network" };
      }
      if (res.ok) return { status: "sent" };
      if (res.status === 401 && !renew) continue;
      let err: FcmError = {};
      try {
        err = (await res.json()) as FcmError;
      } catch {
        // no JSON body: the status speaks for itself
      }
      return mapFcm(res.status, err, res.headers.get("retry-after"));
    }
    return { status: "failed", error: "fcm_auth" };
  }
}
