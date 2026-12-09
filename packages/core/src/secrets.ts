/**
 * Secrets encrypted at rest: AES-256-GCM
 * under a key derived by HKDF-SHA-256 from the install's secrets keyring (`keyring.ts`), with a
 * fixed label so the key serves nothing else. The caller names what the secret belongs to as
 * additional data (an organization, an event, a platform), so a ciphertext copied to another row
 * does not open.
 *
 * A sealed value is `v1.<key id>.<iv>.<ciphertext and tag>`, base64url. The key id is a short
 * fingerprint of the derived key, stored next to the value. `seal` uses the current key; `open`
 * uses whichever key of the ring the id names, so values sealed before a rotation stay readable
 * while their key is in `ODEON_SECRETS_KEY_PREVIOUS`. A value whose key left the ring is refused
 * by name instead of failing as corrupt. Nothing re-seals old values under the current key (not
 * built): they are sealed again when someone enters them again.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { createKeyring, deriveKeys, type Keyring } from "./keyring.ts";

const LABEL = "openodeon secrets v1";

export interface SecretBox {
  /** Fingerprint of the current key: what `seal` stores with each value. */
  readonly keyId: string;
  /** Whether a value stored with this key id opens: the id is one of the ring's keys. */
  opens(keyId: string): boolean;
  seal(plaintext: string, context: string): string;
  /**
   * The plaintext, or null when the value was sealed under a key not in the ring or for another
   * context.
   */
  open(sealed: string, context: string): string | null;
}

/** A box over the keyring, or over a single key (tests). */
export function createSecretBox(keys: Keyring | string): SecretBox {
  const ring = typeof keys === "string" ? createKeyring(keys) : keys;
  const [current, ...older] = deriveKeys(ring, LABEL, 12);
  const byId = new Map([current!, ...older].reverse().map((k) => [k.id, k.key]));
  const keyId = current!.id;
  return {
    keyId,
    opens: (id) => byId.has(id),
    seal(plaintext, context) {
      const iv = randomBytes(12);
      const cipher = createCipheriv("aes-256-gcm", current!.key, iv);
      cipher.setAAD(Buffer.from(context, "utf8"));
      const body = Buffer.concat([
        cipher.update(plaintext, "utf8"),
        cipher.final(),
        cipher.getAuthTag(),
      ]);
      return ["v1", keyId, iv.toString("base64url"), body.toString("base64url")].join(".");
    },
    open(sealed, context) {
      const [v, kid, iv, body] = sealed.split(".");
      const key = kid === undefined ? undefined : byId.get(kid);
      if (v !== "v1" || !key || !iv || !body) return null;
      try {
        const data = Buffer.from(body, "base64url");
        if (data.length < 16) return null;
        const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(iv, "base64url"));
        decipher.setAAD(Buffer.from(context, "utf8"));
        decipher.setAuthTag(data.subarray(data.length - 16));
        return Buffer.concat([
          decipher.update(data.subarray(0, data.length - 16)),
          decipher.final(),
        ]).toString("utf8");
      } catch {
        return null;
      }
    },
  };
}
