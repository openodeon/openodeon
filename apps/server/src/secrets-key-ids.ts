import { SECRETS_KEY_IDS_SETTING, secretsKeyIds, type Keyring } from "@openodeon/core";
import type pg from "pg";
import type { Logger } from "./log.ts";

/** How long to wait before trying again while the database does not take the write. */
const RETRY_MS = 5_000;

/**
 * Writes the fingerprints of the server's secrets keys to `instance_settings`, where
 * `odeon backup` reads them into the backup: a restore then knows whether the install it lands in
 * holds the keys the backup's credentials, media URLs and domain tokens were made with. Tried
 * again until the database takes it (it may not be up or migrated yet when the server starts);
 * `stop` ends the tries.
 */
export function recordSecretsKeyIds(pool: pg.Pool, ring: Keyring, log: Logger): () => void {
  const ids = JSON.stringify(secretsKeyIds(ring));
  let timer: NodeJS.Timeout | null = null;
  let stopped = false;
  const attempt = async () => {
    try {
      await pool.query(
        `INSERT INTO instance_settings (key, value) VALUES ($1, $2::jsonb)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
           WHERE instance_settings.value IS DISTINCT FROM EXCLUDED.value`,
        [SECRETS_KEY_IDS_SETTING, ids],
      );
    } catch (err) {
      if (stopped) return;
      log.error("secrets.key_ids_not_recorded", { error: String(err) });
      timer = setTimeout(() => void attempt(), RETRY_MS);
      timer.unref();
    }
  };
  void attempt();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
  };
}
