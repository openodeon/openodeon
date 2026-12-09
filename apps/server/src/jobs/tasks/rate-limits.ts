/**
 * `rate_limits.cleanup`, every ten minutes: deletes the rate limit windows that ended
 * (`rate_limits`). A hit never reads an ended window either; this keeps the table small.
 *
 * The worker starts it by itself (`cron`). The table is instance-level, so it runs once, outside
 * any organization.
 */
import { deleteExpiredRateLimits } from "@openodeon/core";
import { z } from "zod";
import { defineTask } from "../task.ts";

export const rateLimitsCleanupTask = defineTask({
  name: "rate_limits.cleanup",
  lane: "bulk",
  scope: "instance",
  payload: z.object({}),
  cron: "*/10 * * * *",
  maxAttempts: 1,
  async run(_payload, ctx) {
    const deleted = await deleteExpiredRateLimits(ctx.db);
    if (deleted) ctx.log.info("rate_limits.cleaned", { deleted });
  },
});
