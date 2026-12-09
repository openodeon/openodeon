/**
 * APNs over HTTP/2 with token auth.
 *
 * - The JWT is ES256, signed with the customer's `.p8`: header `kid` = key id, claims `iss` = team
 *   id and `iat`. Apple accepts a token for an hour and refuses one renewed too often, so it is
 *   kept 50 minutes per team, key id and key, and signed again once when Apple calls it expired.
 * - One HTTP/2 session per team and host, kept open and made again after `goaway`, `error` or
 *   `close`.
 * - The host follows the install's environment: `api.push.apple.com` or
 *   `api.sandbox.push.apple.com`. `origin` replaces both (tests; `http://` is cleartext HTTP/2).
 */
import { createHash } from "node:crypto";
import http2 from "node:http2";
import type { ApnsCredential, DeliveryResult, PushMessage, PushTarget } from "@openodeon/core";
import { signJwt } from "./jwt.ts";

export const APNS_PRODUCTION = "https://api.push.apple.com";
export const APNS_SANDBOX = "https://api.sandbox.push.apple.com";
const JWT_TTL_MS = 50 * 60_000;
/** How long APNs keeps a notification for an install that is offline. */
export const PUSH_TTL_SECONDS = 24 * 60 * 60;

const INVALID_REASONS = new Set([
  "BadDeviceToken",
  "DeviceTokenNotForTopic",
  "Unregistered",
  "ExpiredToken",
]);
const AUTH_REASONS = new Set(["ExpiredProviderToken", "InvalidProviderToken"]);

export interface ApnsOptions {
  /** Replaces the APNs host (tests). */
  origin?: string;
  now?: () => number;
  requestTimeoutMs?: number;
}

/** The APNs body of a message: `aps` and the app's `odeon` payload. */
export function apnsBody(m: PushMessage): Record<string, unknown> {
  return {
    aps: {
      alert: m.body !== undefined ? { title: m.title, body: m.body } : { title: m.title },
      sound: "default",
      "mutable-content": 1,
    },
    odeon: m.payload,
  };
}

/** What an APNs answer means for the install. */
export function mapApns(status: number, reason?: string): DeliveryResult {
  if (status === 200) return { status: "sent" };
  if (status === 410 || INVALID_REASONS.has(reason ?? "")) {
    return { status: "invalid", error: reason ?? "Unregistered" };
  }
  if (status === 0 || status === 429 || status >= 500) {
    return { status: "retry", error: reason ?? (status ? `http_${status}` : "network") };
  }
  return { status: "failed", error: reason ?? `http_${status}` };
}

export class ApnsTransport {
  private readonly jwts = new Map<string, { token: string; at: number }>();
  private readonly sessions = new Map<string, http2.ClientHttp2Session>();
  private readonly opts: ApnsOptions;

  constructor(opts: ApnsOptions = {}) {
    this.opts = opts;
  }

  private now() {
    return (this.opts.now ?? Date.now)();
  }

  private jwt(cred: ApnsCredential, renew: boolean): string {
    // The key's hash too: team and key ids are public, and another organization may name them.
    const key = `${cred.teamId}:${cred.keyId}:${createHash("sha256").update(cred.p8).digest("base64url")}`;
    const cached = this.jwts.get(key);
    if (!renew && cached && this.now() - cached.at < JWT_TTL_MS) return cached.token;
    const at = this.now();
    // Tokens of keys no longer sent with (a rotated or removed credential) leave once stale.
    for (const [k, j] of this.jwts) if (at - j.at >= JWT_TTL_MS) this.jwts.delete(k);
    const token = signJwt(
      "ES256",
      { kid: cred.keyId },
      { iss: cred.teamId, iat: Math.floor(at / 1000) },
      cred.p8,
    );
    this.jwts.set(key, { token, at });
    return token;
  }

  private session(teamId: string, origin: string): http2.ClientHttp2Session {
    const key = `${teamId}@${origin}`;
    const open = this.sessions.get(key);
    if (open && !open.closed && !open.destroyed) return open;
    const s = http2.connect(origin);
    const drop = () => {
      if (this.sessions.get(key) === s) this.sessions.delete(key);
    };
    s.on("goaway", drop);
    s.on("close", drop);
    s.on("error", drop);
    s.setTimeout(0);
    this.sessions.set(key, s);
    return s;
  }

  async send(cred: ApnsCredential, target: PushTarget, m: PushMessage): Promise<DeliveryResult> {
    const origin =
      this.opts.origin ?? (target.apnsEnvironment === "sandbox" ? APNS_SANDBOX : APNS_PRODUCTION);
    const body = JSON.stringify(apnsBody(m));
    let jwt: string;
    try {
      jwt = this.jwt(cred, false);
    } catch {
      return { status: "failed", error: "apns_key_unusable" };
    }
    let res = await this.request(cred, origin, target.token, m, body, jwt);
    if (res.status === 403 && AUTH_REASONS.has(res.reason ?? "")) {
      res = await this.request(cred, origin, target.token, m, body, this.jwt(cred, true));
    }
    return mapApns(res.status, res.reason);
  }

  private request(
    cred: ApnsCredential,
    origin: string,
    token: string,
    m: PushMessage,
    body: string,
    jwt: string,
  ): Promise<{ status: number; reason?: string }> {
    const headers: http2.OutgoingHttpHeaders = {
      ":method": "POST",
      ":path": `/3/device/${encodeURIComponent(token)}`,
      authorization: `bearer ${jwt}`,
      "apns-topic": cred.bundleId,
      "apns-push-type": "alert",
      "apns-priority": "10",
      "apns-expiration": String(Math.floor(this.now() / 1000) + PUSH_TTL_SECONDS),
      "apns-collapse-id": m.collapseId.slice(0, 64),
      "content-type": "application/json",
    };
    return new Promise((resolve) => {
      let session: http2.ClientHttp2Session;
      try {
        session = this.session(cred.teamId, origin);
      } catch {
        resolve({ status: 0, reason: "connect" });
        return;
      }
      const req = session.request(headers);
      req.setTimeout(this.opts.requestTimeoutMs ?? 15_000, () =>
        req.close(http2.constants.NGHTTP2_CANCEL),
      );
      let status = 0;
      const chunks: Buffer[] = [];
      req.on("response", (h) => {
        status = Number(h[":status"] ?? 0);
      });
      req.on("data", (c: Buffer) => chunks.push(c));
      req.on("end", () => {
        let reason: string | undefined;
        if (chunks.length) {
          try {
            reason = (JSON.parse(Buffer.concat(chunks).toString("utf8")) as { reason?: string })
              .reason;
          } catch {
            // not JSON: the status speaks for itself
          }
        }
        resolve({ status, reason });
      });
      req.on("error", () => resolve({ status: 0, reason: "stream" }));
      // A stream cancelled by the timeout ends without `end`: whatever came first wins.
      req.on("close", () => resolve({ status: 0, reason: "timeout" }));
      req.end(body);
    });
  }

  close() {
    for (const s of this.sessions.values()) s.close();
    this.sessions.clear();
  }
}
