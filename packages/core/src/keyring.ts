/**
 * The install's secrets keys: `ODEON_SECRETS_KEY`, the key everything long-lived is sealed or
 * signed with now, and `ODEON_SECRETS_KEY_PREVIOUS`, the keys it replaced, which still open and
 * verify what they made. Each use derives a key of its own by HKDF-SHA-256 with a fixed label, and
 * names it by a short fingerprint stored next to what it made, so a reader picks the right key.
 *
 * What the keyring protects, and how to rotate it: deploy/compose/README.md, "Secrets".
 */
import { createHash, hkdfSync } from "node:crypto";

export interface Keyring {
  /** `ODEON_SECRETS_KEY`. */
  readonly current: string;
  /** `ODEON_SECRETS_KEY_PREVIOUS`, newest first. */
  readonly previous: readonly string[];
}

/** A key derived for one use, with its fingerprint. */
export interface DerivedKey {
  id: string;
  key: Buffer;
}

/** The shortest secrets key: 32 characters (`odeon init` writes 64 hex digits). */
export const SECRETS_KEY_MIN_LENGTH = 32;

export function createKeyring(current: string, previous: readonly string[] = []): Keyring {
  for (const k of [current, ...previous]) {
    if (k.length < SECRETS_KEY_MIN_LENGTH)
      throw new Error(`a secrets key must be at least ${SECRETS_KEY_MIN_LENGTH} characters`);
  }
  return {
    current,
    previous: previous.filter((k, i) => k !== current && previous.indexOf(k) === i),
  };
}

/**
 * The keys of one use, the current one first. `label` names the use; `idLength` is how many
 * base64url characters of the fingerprint the use stores.
 */
export function deriveKeys(ring: Keyring, label: string, idLength: number): DerivedKey[] {
  return [ring.current, ...ring.previous].map((secret) => {
    const key = Buffer.from(hkdfSync("sha256", secret, Buffer.alloc(0), label, 32));
    return { id: createHash("sha256").update(key).digest("base64url").slice(0, idLength), key };
  });
}

/** The setting (`instance_settings`) that holds `secretsKeyIds` of the keys the server runs with. */
export const SECRETS_KEY_IDS_SETTING = "secrets.key_ids";

/**
 * A fingerprint of each secrets key, the current one first: what a backup records, so a restore
 * can tell whether the install it lands in can open what the backup's credentials, media URLs and
 * domain tokens were made with. It says nothing of the key. `deploy/cli/src/secrets-key.ts`
 * derives the same ids.
 */
export function secretsKeyIds(ring: Keyring): string[] {
  return deriveKeys(ring, "openodeon secrets key id v1", 16).map((k) => k.id);
}
