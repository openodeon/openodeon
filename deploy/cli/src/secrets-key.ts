import { createHash, hkdfSync } from "node:crypto";

/** The setting the server writes the fingerprints of its secrets keys to (`instance_settings`). */
export const SECRETS_KEY_IDS_SETTING = "secrets.key_ids";

/** Reads the setting: a JSON list of ids, `[]` before a server ever ran on the database. */
export const SECRETS_KEY_IDS_SQL = `SELECT coalesce((SELECT value::text FROM instance_settings WHERE key = '${SECRETS_KEY_IDS_SETTING}'), '[]')`;

/**
 * The fingerprint of a secrets key, as the server derives it (`secretsKeyIds` of
 * packages/core/src/keyring.ts): it tells two keys apart and says nothing of either.
 */
export function secretsKeyId(secret: string): string {
  const key = Buffer.from(
    hkdfSync("sha256", secret, Buffer.alloc(0), "openodeon secrets key id v1", 32),
  );
  return createHash("sha256").update(key).digest("base64url").slice(0, 16);
}

/** The ids of an install's `ODEON_SECRETS_KEY` and `ODEON_SECRETS_KEY_PREVIOUS`, the current first. */
export function installSecretsKeyIds(env: ReadonlyMap<string, string>): string[] {
  const previous = (env.get("ODEON_SECRETS_KEY_PREVIOUS") ?? "")
    .split(",")
    .map((k) => k.trim())
    .filter(Boolean);
  return [env.get("ODEON_SECRETS_KEY") ?? "", ...previous].filter(Boolean).map(secretsKeyId);
}
