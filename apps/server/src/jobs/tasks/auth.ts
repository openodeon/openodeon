/**
 * `auth.cleanup`, daily: deletes what sign-in and OAuth leave behind once it can no longer be
 * used. Better Auth removes an expired row only when someone presents it, so one nobody comes
 * back for stays.
 *
 * - Sessions, sign-in codes (`verifications`), OAuth access and refresh tokens and client
 *   assertions past their expiry. A rotated or revoked refresh token stays until it expires:
 *   presenting it again is how a replay is recognized.
 * - OAuth clients nobody authorized: registered more than `UNUSED_CLIENT_DAYS` days ago, with no
 *   consent and no token. Registration is open to anyone (`allowUnauthenticatedClientRegistration`),
 *   so these would otherwise pile up. A client someone authorized keeps its consent and stays.
 *
 * The worker starts it by itself (`cron`). The tables are instance-level, so it runs once, outside
 * any organization.
 */
import { sql } from "drizzle-orm";
import { z } from "zod";
import { defineTask } from "../task.ts";

/** Days a registered OAuth client may wait for its first authorization. */
export const UNUSED_CLIENT_DAYS = 7;

export const authCleanupTask = defineTask({
  name: "auth.cleanup",
  lane: "bulk",
  scope: "instance",
  payload: z.object({}),
  cron: "17 3 * * *",
  maxAttempts: 1,
  async run(_payload, ctx) {
    const n = async (q: ReturnType<typeof sql>) => (await ctx.db.execute(q)).rowCount ?? 0;
    const deleted = {
      sessions: await n(sql`DELETE FROM auth_sessions WHERE expires_at <= now()`),
      verifications: await n(sql`DELETE FROM verifications WHERE expires_at <= now()`),
      accessTokens: await n(sql`DELETE FROM oauth_access_tokens WHERE expires_at <= now()`),
      refreshTokens: await n(sql`DELETE FROM oauth_refresh_tokens WHERE expires_at <= now()`),
      assertions: await n(sql`DELETE FROM oauth_client_assertions WHERE expires_at <= now()`),
      // After the tokens: a client whose last token just went is still kept by its consent.
      clients: await n(sql`DELETE FROM oauth_clients c
        WHERE c.created_at <= now() - make_interval(days => ${UNUSED_CLIENT_DAYS})
          AND NOT EXISTS (SELECT 1 FROM oauth_consents x WHERE x.client_id = c.client_id)
          AND NOT EXISTS (SELECT 1 FROM oauth_refresh_tokens x WHERE x.client_id = c.client_id)
          AND NOT EXISTS (SELECT 1 FROM oauth_access_tokens x WHERE x.client_id = c.client_id)`),
    };
    if (Object.values(deleted).some((v) => v > 0)) ctx.log.info("auth.cleaned", deleted);
  },
});
