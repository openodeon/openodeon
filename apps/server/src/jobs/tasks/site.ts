/**
 * `site_domains.check`: one DNS check of a custom domain. Recurring jobs
 * (graphile-worker's crontab) are off, so the job schedules its own next run: a pending name
 * every minute for ten minutes, then every ten minutes for 72 hours; a verified one daily. One
 * pending job per domain (the job key), so asking for a check again replaces the schedule.
 *
 * The checks read DNS with the options in the job's context (`deps.siteDomains`).
 */
import { checkSiteDomain, type SiteDomainHooks } from "@openodeon/core";
import { z } from "zod";
import type { Jobs } from "../registry.ts";
import { defineTask } from "../task.ts";

/** Schedules a domain's next check on `jobs`, replacing the one already waiting. */
export function scheduleSiteDomainCheck(jobs: Jobs): NonNullable<SiteDomainHooks["schedule"]> {
  return async (tx, orgId, domainId, runAt, since) => {
    await jobs.enqueue(
      siteDomainCheckTask,
      { domainId, since: since.toISOString() },
      { orgId, tx, runAt, jobKey: `site_domains.check:${domainId}` },
    );
  };
}

export const siteDomainCheckTask = defineTask({
  name: "site_domains.check",
  scope: "org",
  payload: z.object({ domainId: z.uuid(), since: z.iso.datetime() }),
  async run(payload, ctx) {
    await checkSiteDomain(
      ctx.withOrg,
      ctx.deps.siteDomains,
      { schedule: scheduleSiteDomainCheck(ctx.jobs) },
      payload.domainId,
      new Date(payload.since),
    );
  },
});
