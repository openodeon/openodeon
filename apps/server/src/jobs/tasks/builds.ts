/**
 * Jobs of native app builds.
 *
 * - `builds.wake`, every ten minutes: starts a build machine (../../build-wake.ts) for each build
 *   that seems to have none coming: requested fifteen minutes ago and still not claimed (the call
 *   that should have started its machine failed, or the machine did before it claimed), or held
 *   by a machine that stopped answering. It stops asking for a build after an hour: machines that
 *   fail before they claim would otherwise be started for as long as the build waits, and by then
 *   a person has to look. Nothing to do on an install without `ODEON_BUILD_HOOK_URL`.
 *
 * The worker starts it by itself (`cron`).
 */
import type { BuildPlatform } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { defineTask } from "../task.ts";

/** How long a build waits before the sweep starts another machine for it, and when it stops. */
export const BUILD_WAKE_AFTER_SECONDS = 900;
export const BUILD_WAKE_UNTIL_SECONDS = 3600;
/** Machines one sweep starts at most. */
const BUILD_WAKE_MAX = 20;

export const buildsWakeTask = defineTask({
  name: "builds.wake",
  lane: "prompt",
  scope: "instance",
  payload: z.object({}),
  cron: "*/10 * * * *",
  maxAttempts: 1,
  async run(_payload, ctx) {
    const wake = ctx.deps.builds.wake;
    if (!wake) return;
    const rows = (
      await ctx.db.execute(
        sql`SELECT platform FROM odeon_builds_waiting(${BUILD_WAKE_AFTER_SECONDS}, ${BUILD_WAKE_UNTIL_SECONDS})`,
      )
    ).rows as { platform: BuildPlatform }[];
    for (const r of rows.slice(0, BUILD_WAKE_MAX)) await wake(r.platform);
  },
});
