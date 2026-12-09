/**
 * Proof of work for form posts, in place of a captcha. The server hands out a challenge
 *
 *   {formId}.{issuedAt}.{nonce}.{bits}.{signature}
 *
 * signed with a key derived from its auth secret. The client finds a number `n` such that
 * sha256(`{challenge}:{n}`) starts with `bits` zero bits and posts `{challenge}:{n}`. No third
 * party is involved. Keeping each nonce single-use needs storage and is the caller's job
 * (forms/service.ts). Web Crypto only, so the same code runs in Node, a browser and tests.
 */

/** Leading zero bits by default: about 65,000 hashes, well under a second on a phone. */
export const FORM_CHALLENGE_BITS = 16;
/** How long a challenge stays good: long enough to write a message after the first keystroke. */
export const FORM_CHALLENGE_TTL_MS = 20 * 60_000;
/** Clock skew allowed between server processes for a challenge issued "in the future". */
export const FORM_CHALLENGE_SKEW_MS = 60_000;
/** HKDF label of the signing key, so the signature can never stand in for anything else. */
const KEY_LABEL = "openodeon form challenge v1";
/** Upper bound on `n` the solver tries: at 24 bits it still finds one almost always. */
const MAX_TRIES = 1 << 28;

export interface FormChallenge {
  challenge: string;
  bits: number;
}

export interface CheckedChallenge {
  formId: string;
  issuedAt: number;
  nonce: string;
  bits: number;
}

/** A fresh challenge for `formId` at `bits`, signed with a key derived from `secret`. */
export async function issueFormChallenge(
  secret: string,
  formId: string,
  bits: number = FORM_CHALLENGE_BITS,
  now: number = Date.now(),
): Promise<FormChallenge> {
  const nonce = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const payload = `${formId}.${now}.${nonce}.${bits}`;
  return { challenge: `${payload}.${await sign(secret, payload)}`, bits };
}

/**
 * The challenge in `solution` when it was signed with `secret` for `formId`, is within its
 * lifetime at `now` and is solved at the difficulty it was issued with; otherwise null. Anything
 * malformed is null.
 */
export async function checkFormChallenge(
  secret: string,
  formId: string,
  solution: unknown,
  now: number = Date.now(),
): Promise<CheckedChallenge | null> {
  if (typeof solution !== "string" || solution.length > 512) return null;
  const colon = solution.lastIndexOf(":");
  if (colon < 0) return null;
  const challenge = solution.slice(0, colon);
  const n = solution.slice(colon + 1);
  if (!/^\d{1,9}$/.test(n)) return null;
  const parts = challenge.split(".");
  if (parts.length !== 5) return null;
  const [id, issued, nonce, difficulty, sig] = parts as [string, string, string, string, string];
  if (id !== formId || !/^\d{1,15}$/.test(issued) || !/^\d{1,2}$/.test(difficulty)) return null;
  const issuedAt = Number(issued);
  const bits = Number(difficulty);
  if (issuedAt > now + FORM_CHALLENGE_SKEW_MS || now - issuedAt > FORM_CHALLENGE_TTL_MS) {
    return null;
  }
  const expected = await sign(secret, `${id}.${issued}.${nonce}.${difficulty}`);
  if (!timingSafeEqual(expected, sig)) return null;
  if (!hasLeadingZeroBits(await challengeHash(challenge, Number(n)), bits)) return null;
  return { formId: id, issuedAt, nonce, bits };
}

/**
 * The solution of `challenge`: `{challenge}:{n}` for the first `n` that meets `bits`, or null
 * past the try limit. Hashes in parallel batches so a page stays responsive between them.
 */
export async function solveFormChallenge(
  challenge: string,
  bits: number,
  batch = 512,
): Promise<string | null> {
  for (let start = 0; start < MAX_TRIES; start += batch) {
    const hashes = await Promise.all(
      Array.from({ length: batch }, (_, i) => challengeHash(challenge, start + i)),
    );
    const hit = hashes.findIndex((h) => hasLeadingZeroBits(h, bits));
    if (hit >= 0) return `${challenge}:${start + hit}`;
  }
  return null;
}

export async function challengeHash(challenge: string, n: number): Promise<Uint8Array> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(`${challenge}:${n}`),
  );
  return new Uint8Array(digest);
}

export function hasLeadingZeroBits(bytes: Uint8Array, bits: number): boolean {
  let i = 0;
  for (; bits >= 8; bits -= 8, i++) if (bytes[i] !== 0) return false;
  return bits === 0 || (bytes[i] ?? 0xff) >> (8 - bits) === 0;
}

type Key = Awaited<ReturnType<typeof crypto.subtle.importKey>>;
const keys = new Map<string, Promise<Key>>();

/** The HMAC key of a secret: HKDF-SHA-256 with a fixed label, derived once per secret. */
function signingKey(secret: string): Promise<Key> {
  let key = keys.get(secret);
  if (!key) {
    const enc = new TextEncoder();
    key = crypto.subtle
      .importKey("raw", enc.encode(secret), "HKDF", false, ["deriveKey"])
      .then((base) =>
        crypto.subtle.deriveKey(
          { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: enc.encode(KEY_LABEL) },
          base,
          { name: "HMAC", hash: "SHA-256", length: 256 },
          false,
          ["sign"],
        ),
      );
    keys.set(secret, key);
  }
  return key;
}

async function sign(secret: string, payload: string): Promise<string> {
  const mac = await crypto.subtle.sign(
    "HMAC",
    await signingKey(secret),
    new TextEncoder().encode(payload),
  );
  return b64url(new Uint8Array(mac));
}

function b64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let out = 0;
  for (let i = 0; i < a.length; i++) out |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return out === 0;
}
