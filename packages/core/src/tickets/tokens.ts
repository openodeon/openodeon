/**
 * Buyers' links (C5): an order's and a ticket's access tokens, and order codes.
 *
 * Each order and ticket row holds `access_secret`, 16 random bytes (base64url), and
 * `token_version`. A token is the row's id, its kind and a MAC: the first 16 bytes of
 * HMAC-SHA-256 under the row's own secret of `{kind}:{id}:{tokenVersion}`, where kind is `o` (the
 * order), `v` (view a ticket) or `m` (manage a ticket):
 *
 *   {orderId}.{mac}      {ticketId}.v.{mac}      {ticketId}.m.{mac}
 *
 * No install key is involved, so links survive a rotation of `ODEON_SECRETS_KEY` and an
 * organization's transfer to another install, and they can be shown or mailed again at any time.
 * Raising `token_version` revokes every link of the row at once. A token is compared in constant
 * time, and nothing logs one (`redactTokens`).
 *
 * An app's claim code (`claimCode`, 32 random bytes the app makes and opens its checkout with,
 * the same until an order is claimed with it, it ends or an hour passed since the last opening)
 * is stored only as its SHA-256 (`claimCodeHash`): it is as random as a key, so a plain hash
 * keeps it as unguessable as a slow one would, and the stored value opens nothing.
 */
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { ORDER_CODE_ALPHABET, ORDER_CODE_LENGTH, type AccessKind } from "@openodeon/schema";

const KIND_LETTER: Record<AccessKind, string> = { order: "o", view: "v", manage: "m" };

/** A fresh row secret: 16 random bytes, base64url. */
export function newAccessSecret(): string {
  return randomBytes(16).toString("base64url");
}

function mac(secret: string, kind: AccessKind, id: string, version: number): Buffer {
  return createHmac("sha256", Buffer.from(secret, "base64url"))
    .update(`${KIND_LETTER[kind]}:${id.toLowerCase()}:${version}`)
    .digest()
    .subarray(0, 16);
}

/** The token of a row of `kind`. */
export function accessToken(
  kind: AccessKind,
  row: { id: string; accessSecret: string; tokenVersion: number },
): string {
  const m = mac(row.accessSecret, kind, row.id, row.tokenVersion).toString("base64url");
  return kind === "order" ? `${row.id}.${m}` : `${row.id}.${KIND_LETTER[kind]}.${m}`;
}

/** Whether `token`'s MAC is the row's for `kind`, compared in constant time. */
export function tokenMatches(
  token: { kind: AccessKind; mac: string },
  row: { id: string; accessSecret: string; tokenVersion: number },
): boolean {
  const got = Buffer.from(token.mac, "base64url");
  const want = mac(row.accessSecret, token.kind, row.id, row.tokenVersion);
  return got.length === want.length && timingSafeEqual(got, want);
}

/** A random order code (`ORDER_CODE_ALPHABET`, `ORDER_CODE_LENGTH` characters). */
export function newOrderCode(): string {
  let out = "";
  for (let i = 0; i < ORDER_CODE_LENGTH; i++) {
    out += ORDER_CODE_ALPHABET[randomInt(ORDER_CODE_ALPHABET.length)];
  }
  return out;
}

/** A ticket's seed: 12 random bytes, 16 base64url characters. */
export function newSeed(): string {
  return randomBytes(12).toString("base64url");
}

/** The SHA-256 of a claim code, in hex: what an order keeps of it (`orders.claim_hash`). */
export function claimCodeHash(code: string): string {
  return createHash("sha256").update(code, "utf8").digest("hex");
}

/** Whether two hex hashes are equal, compared in constant time. */
export function hashesMatch(a: string, b: string): boolean {
  const x = Buffer.from(a, "hex");
  const y = Buffer.from(b, "hex");
  return x.length === y.length && x.length > 0 && timingSafeEqual(x, y);
}

const TOKEN_IN_TEXT =
  /([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})((?:\.[vm])?)\.[A-Za-z0-9_-]{22}/gi;

/** A claim code after its name: `claim=…`, `claimCode: "…"`, `"code":"…"` (a code's claim). */
const CLAIM_CODE_IN_TEXT =
  /((?:claim|claimCode|code)["']?\s*[:=]\s*["']?)[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/gi;

/**
 * `text` with the MAC of every access token in it, and every claim code after its name, replaced,
 * for a log line.
 */
export function redactTokens(text: string): string {
  return text.replace(TOKEN_IN_TEXT, "$1$2.[redacted]").replace(CLAIM_CODE_IN_TEXT, "$1[redacted]");
}
