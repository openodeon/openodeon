/**
 * Content jobs.
 *
 * - `content.publish_scheduled`: touches the organization's items whose `publishedAt` has passed,
 *   so they enter their feeds. Enqueued by every write that schedules an item, to run at its
 *   `publishedAt` (one job per organization and time).
 */
import { publishScheduled } from "@openodeon/core";
import { z } from "zod";
import { defineTask } from "../task.ts";

export const publishScheduledTask = defineTask({
  name: "content.publish_scheduled",
  scope: "org",
  payload: z.object({}),
  async run(_payload, ctx) {
    const touched = await ctx.withOrg((tx) => publishScheduled(tx, ctx.orgId));
    if (Object.keys(touched).length) ctx.log.info("content.published_scheduled", { touched });
  },
});
