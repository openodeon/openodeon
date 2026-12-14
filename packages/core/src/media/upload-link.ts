/**
 * Upload links: an address that takes one file into an organization's media library, for a caller
 * whose client cannot send a file with its credentials. An MCP tool call carries no file and the
 * agent never holds its access token, so it asks for a link and sends the bytes to it itself.
 *
 * The token is `{payload}.{expiry}.{signature}`: who asked (the organization, the user and the
 * client's name, as base64url JSON), the expiry in seconds since the epoch, and an HMAC-SHA256 of
 * the two (base64url) with a key derived by HKDF from the install's auth secret, as preview links
 * are signed. It lasts `UPLOAD_LINK_SECONDS`, takes any number of files until then, and cannot be
 * revoked before, short of rotating the secret. It names who asked, not what they may do: whoever
 * takes the file reads the user's role again.
 */
import { createHmac, hkdfSync, timingSafeEqual } from "node:crypto";
import { ServiceError } from "../errors.ts";

/** How long a link lasts: 15 minutes. */
export const UPLOAD_LINK_SECONDS = 15 * 60;

/** Who a link uploads for. */
export interface UploadLinkHolder {
  orgId: string;
  userId: string;
  /** The OAuth client that asked, as the audit log names it. */
  clientName?: string;
}

const sign = (secret: string, payload: string) =>
  createHmac(
    "sha256",
    Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), "openodeon media upload v1", 32)),
  )
    .update(payload)
    .digest();

/** The token of an upload for `holder` that ends at `expiresAt` (seconds since the epoch). */
export function uploadLinkToken(secret: string, holder: UploadLinkHolder, expiresAt: number) {
  const who = Buffer.from(
    JSON.stringify({ o: holder.orgId, u: holder.userId, c: holder.clientName }),
  ).toString("base64url");
  const payload = `${who}.${expiresAt}`;
  return `${payload}.${sign(secret, payload).toString("base64url")}`;
}

/**
 * Who a token uploads for. Throws `401 upload_link_invalid` for anything that is not a token this
 * install signed, and `410 upload_link_expired` for one whose time has passed.
 */
export function readUploadLinkToken(
  secret: string,
  token: unknown,
  now: Date = new Date(),
): UploadLinkHolder & { expiresAt: number } {
  const invalid = () => new ServiceError("upload_link_invalid", 401);
  if (typeof token !== "string" || token.length > 1000) throw invalid();
  const parts = token.split(".");
  if (parts.length !== 3) throw invalid();
  const [who, expiry, signature] = parts as [string, string, string];
  if (!/^[1-9][0-9]{0,11}$/.test(expiry)) throw invalid();
  const given = Buffer.from(signature, "base64url");
  const wanted = sign(secret, `${who}.${expiry}`);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) throw invalid();
  const expiresAt = Number(expiry);
  if (expiresAt * 1000 <= now.getTime()) throw new ServiceError("upload_link_expired", 410);
  // Signed by this install: the payload is what `uploadLinkToken` wrote.
  const p = JSON.parse(Buffer.from(who, "base64url").toString("utf8")) as {
    o: string;
    u: string;
    c?: string;
  };
  return {
    orgId: p.o,
    userId: p.u,
    ...(p.c !== undefined ? { clientName: p.c } : {}),
    expiresAt,
  };
}
