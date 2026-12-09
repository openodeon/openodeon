/**
 * Jobs of push notifications.
 *
 * - `push.send`: sends one notification, keyed on it. Enqueued when a person sends it (now) or
 *   schedules it (at its time). It fans the audience out once, then claims, sends and records
 *   batches (core `push/send.ts`), and ends the notification. Retries waiting on a backoff make it
 *   enqueue itself again for the earliest; a crash resumes from the rows, never sending a claimed
 *   row twice. On its last attempt a failing run ends the notification `failed`.
 * - `push.cleanup`, daily: deletes installs that have no push token and have not called for 400
 *   days, with their favorites and deliveries.
 *
 * The transport, the credentials' box and the Rust core come with the job's context (`deps.push`).
 */
import {
  claimDeliveries,
  deliveryProgress,
  failSend,
  finishSend,
  openCredentials,
  pushMessage,
  recordDeliveries,
  startSend,
  systemCaller,
  type ClaimedDelivery,
  type DeliveryOutcome,
  type DeliveryResult,
  type OpenedCredential,
  type SendingNotification,
} from "@openodeon/core";
import { schema, withOrg, type Tx } from "@openodeon/db";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { errorCode } from "../batch.ts";
import type { Jobs } from "../registry.ts";
import { JobError, defineTask, type TaskDeps } from "../task.ts";

/** Sends in flight at once within a batch. */
const PARALLEL = 50;
/** An install unseen this long without a push token is deleted. */
const STALE_DAYS = 400;

type PushDeps = TaskDeps["push"];

/** Enqueues the send of a notification at `runAt` (now when absent), replacing a waiting one. */
export function enqueuePushSend(jobs: Jobs) {
  return async (tx: Tx, orgId: string, id: string, runAt?: Date) => {
    await jobs.enqueue(
      pushSendTask,
      { notificationId: id },
      { orgId, tx, runAt, jobKey: `push.send:${id}` },
    );
  };
}

/** One install's send: the message in its locale, with the credential of its platform. */
export async function deliverTo(
  d: PushDeps,
  n: SendingNotification,
  c: ClaimedDelivery,
  credentials: Record<"ios" | "android", OpenedCredential> | null,
): Promise<DeliveryOutcome> {
  const fail = (error: string, locale: string | null = null): DeliveryOutcome => ({
    delivery: c,
    locale,
    result: { status: "failed", error },
  });
  if (!c.token) return fail("no_token");
  const made = pushMessage(d.core, n, c.locale, n);
  if (!made) return fail("push_text_missing");
  let credential = null;
  if (d.transport.needsCredentials) {
    const opened = credentials?.[c.platform] ?? "missing";
    if (opened === "missing") return fail("push_credentials_missing", made.locale);
    if (opened === "unreadable") return fail("push_credentials_unreadable", made.locale);
    credential = opened;
  }
  let result: DeliveryResult;
  try {
    result = await d.transport.send(
      credential,
      { platform: c.platform, token: c.token, apnsEnvironment: c.apnsEnvironment },
      made.message,
    );
  } catch {
    result = { status: "retry", error: "internal" };
  }
  return { delivery: c, locale: made.locale, result };
}

/** `fn` over `items`, at most `limit` at a time, results in order. */
async function mapLimit<T, R>(items: T[], limit: number, fn: (t: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  const lane = async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return out;
}

export const pushSendTask = defineTask({
  name: "push.send",
  scope: "org",
  payload: z.object({ notificationId: z.uuid() }),
  maxAttempts: 10,
  async run(payload, ctx) {
    const d = ctx.deps.push;
    const id = payload.notificationId;
    const system = systemCaller(ctx.orgId);
    try {
      const n = await ctx.withOrg((tx) => startSend(tx, id));
      if (n) {
        const credentials = d.transport.needsCredentials
          ? await ctx.withOrg((tx) => openCredentials(tx, d.box, ctx.orgId, n.eventId))
          : null;
        for (;;) {
          if (ctx.signal.aborted) throw new JobError("interrupted");
          const claimed = await ctx.withOrg((tx) => claimDeliveries(tx, id));
          if (claimed === "cancelled" || !claimed.length) break;
          const outcomes = await mapLimit(claimed, PARALLEL, (c) =>
            deliverTo(d, n, c, credentials),
          );
          await ctx.withOrg((tx) => recordDeliveries(tx, id, outcomes));
        }
      }
      const left = await ctx.withOrg((tx) => deliveryProgress(tx, id));
      if (left.pending > 0 || left.inFlight > 0) {
        // Retries wait for their time; rows another run holds are reaped once they are stale.
        const runAt = left.nextAt ?? new Date(Date.now() + 10 * 60_000);
        await ctx.jobs.enqueue(
          pushSendTask,
          { notificationId: id },
          { orgId: ctx.orgId, runAt, jobKey: `push.send:${id}` },
        );
        return;
      }
      await ctx.withOrg((tx) => finishSend(tx, system, id));
    } catch (err) {
      if (ctx.job.attempts >= ctx.job.maxAttempts) {
        await ctx.withOrg((tx) => failSend(tx, system, id, errorCode(err)));
      }
      throw err;
    }
  },
});

export const pushCleanupTask = defineTask({
  name: "push.cleanup",
  lane: "bulk",
  scope: "instance",
  payload: z.object({}),
  cron: "40 3 * * *",
  maxAttempts: 1,
  async run(_payload, ctx) {
    const orgs = await ctx.db.select({ id: schema.organizations.id }).from(schema.organizations);
    let deleted = 0;
    for (const { id } of orgs) {
      const r = await withOrg(ctx.db, id, (tx) =>
        tx.execute(sql`
          DELETE FROM devices WHERE push_token IS NULL
            AND last_seen_at < now() - make_interval(days => ${STALE_DAYS})`),
      );
      deleted += r.rowCount ?? 0;
    }
    if (deleted) ctx.log.info("push.devices_cleaned", { deleted });
  },
});
