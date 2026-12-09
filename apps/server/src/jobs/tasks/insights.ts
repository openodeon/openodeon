/**
 * Jobs of insights.
 *
 * - `insights.cleanup`, daily: deletes the website's visitor hashes (`stat_visitors`) of every day
 *   before yesterday. After it nothing ties a count to a visitor.
 *
 * The worker starts it by itself (`cron`). It works on every organization, each in its own
 * transaction through withOrg.
 */
import { deleteStaleVisitors } from "@openodeon/core";
import { schema, withOrg } from "@openodeon/db";
import { z } from "zod";
import { defineTask } from "../task.ts";

export const insightsCleanupTask = defineTask({
  name: "insights.cleanup",
  lane: "bulk",
  scope: "instance",
  payload: z.object({}),
  cron: "0 4 * * *",
  maxAttempts: 1,
  async run(_payload, ctx) {
    const orgs = await ctx.db.select({ id: schema.organizations.id }).from(schema.organizations);
    let deleted = 0;
    for (const { id } of orgs) deleted += await withOrg(ctx.db, id, deleteStaleVisitors);
    if (deleted) ctx.log.info("insights.visitors_cleaned", { deleted });
  },
});
