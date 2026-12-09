/**
 * Jobs of app links.
 *
 * - `app_links.cleanup`, every ten minutes: deletes the taps on an app link's App Store button
 *   (`app_link_taps`) older than an hour. A claim never reads them past the hour either.
 *
 * The worker starts it by itself (`cron`). It works on every organization, each in its own
 * transaction through withOrg.
 */
import { deleteStaleAppLinkTaps } from "@openodeon/core";
import { schema, withOrg } from "@openodeon/db";
import { z } from "zod";
import { defineTask } from "../task.ts";

export const appLinksCleanupTask = defineTask({
  name: "app_links.cleanup",
  lane: "bulk",
  scope: "instance",
  payload: z.object({}),
  cron: "*/10 * * * *",
  maxAttempts: 1,
  async run(_payload, ctx) {
    const orgs = await ctx.db.select({ id: schema.organizations.id }).from(schema.organizations);
    let deleted = 0;
    for (const { id } of orgs) deleted += await withOrg(ctx.db, id, deleteStaleAppLinkTaps);
    if (deleted) ctx.log.info("app_links.taps_cleaned", { deleted });
  },
});
