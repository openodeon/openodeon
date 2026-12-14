/**
 * Preview links: a token that lets someone without an account
 * read the draft site, or the draft app, of one event until it expires.
 *
 * The token is `{eventId}.{expiry}.{signature}`: the event's uuid, the expiry in seconds since the
 * epoch, and an HMAC-SHA256 of the two (base64url) with a key derived by HKDF from the install's
 * auth secret, so no new secret is needed and the site holds none. It cannot be revoked before it
 * expires, short of rotating the secret.
 *
 * An app token made by someone who holds `tickets:write` is `{eventId}.{expiry}.t.{signature}`,
 * the `t` signed with the rest: its draft carries the edition's test checkout, whose key lets its
 * holder make test orders, so a link made by an editor never hands that key on.
 *
 * The two kinds are signed with keys of their own, so a link to the draft site does not open the
 * draft app, nor the other way round.
 */
import { uuid } from "@openodeon/schema";
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { ServiceError } from "../errors.ts";

/** How long a link lasts when the caller does not say: 24 hours. */
export const PREVIEW_LINK_DEFAULT_SECONDS = 24 * 60 * 60;
/** The longest a link may last: 7 days. */
export const PREVIEW_LINK_MAX_SECONDS = 7 * 24 * 60 * 60;
/** The shortest: a minute. */
export const PREVIEW_LINK_MIN_SECONDS = 60;

/**
 * How long a new link lasts: `expiresIn` seconds, else the default. 400 `invalid_body` on
 * `expiresIn` outside the shortest and the longest.
 */
export function previewLinkSeconds(expiresIn: number | undefined): number {
  const seconds = expiresIn ?? PREVIEW_LINK_DEFAULT_SECONDS;
  if (
    !Number.isInteger(seconds) ||
    seconds < PREVIEW_LINK_MIN_SECONDS ||
    seconds > PREVIEW_LINK_MAX_SECONDS
  ) {
    throw new ServiceError("invalid_body", 400, { field: "expiresIn" });
  }
  return seconds;
}

/** What a preview link opens: the draft website or the draft app. */
export type PreviewKind = "site" | "app";

/** The HKDF label of each kind's key. */
const LABELS: Record<PreviewKind, string> = {
  site: "openodeon site preview v1",
  app: "openodeon app preview v1",
};

const sign = (secret: string, kind: PreviewKind, payload: string) =>
  createHmac("sha256", Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), LABELS[kind], 32)))
    .update(payload)
    .digest();

/**
 * The token of a preview of `eventId` that ends at `expiresAt` (seconds since the epoch). `tickets`
 * (an app token only): its draft carries the test checkout.
 */
export function previewToken(
  secret: string,
  eventId: string,
  expiresAt: number,
  kind: PreviewKind = "site",
  tickets = false,
): string {
  const payload = `${eventId}.${expiresAt}${tickets && kind === "app" ? ".t" : ""}`;
  return `${payload}.${sign(secret, kind, payload).toString("base64url")}`;
}

/**
 * The event a token opens. Throws `401 preview_token_invalid` for anything that is not a token
 * this install signed, and `410 preview_token_expired` for one whose time has passed.
 */
export function readPreviewToken(
  secret: string,
  token: unknown,
  now: Date = new Date(),
  kind: PreviewKind = "site",
): { eventId: string; expiresAt: number; tickets: boolean } {
  const invalid = () => new ServiceError("preview_token_invalid", 401);
  if (typeof token !== "string" || token.length > 200) throw invalid();
  const parts = token.split(".");
  const tickets = kind === "app" && parts.length === 4 && parts[2] === "t";
  if (parts.length !== 3 && !tickets) throw invalid();
  const [eventId, expiry] = parts as [string, string];
  const signature = parts[parts.length - 1]!;
  if (!uuid.safeParse(eventId).success || !/^[1-9][0-9]{0,11}$/.test(expiry)) throw invalid();
  const given = Buffer.from(signature, "base64url");
  const wanted = sign(secret, kind, parts.slice(0, -1).join("."));
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) throw invalid();
  const expiresAt = Number(expiry);
  if (expiresAt * 1000 <= now.getTime()) throw new ServiceError("preview_token_expired", 410);
  return { eventId, expiresAt, tickets };
}
