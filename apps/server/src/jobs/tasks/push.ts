/**
 * Jobs of push notifications.
 *
 * - `push.send`: sends one notification, keyed on it. Enqueued when a person sends it (now) or
 *   schedules it (at its time). It fans the audience out once, then claims, sends and records
 *   batches (core `push/send.ts`), and ends the notification. Retries waiting on a backoff make it
 *   enqueue itself again for the earliest; a crash resumes from the rows, never sending a claimed
 *   row twice. On its last attempt a failing run ends the notification `failed`.
 * - `push.recover`, every minute: enqueues `push.send` again for a notification whose worker died
 *   (killed, out of memory), whose job graphile-worker would give back only after four hours.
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
  PUSH_BATCH,
  recordDeliveries,
  sendStalled,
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
import { heldJobs, type Jobs } from "../registry.ts";
import { JobError, defineTask, type TaskDeps } from "../task.ts";

/** Sends in flight at once within a batch. */
const PARALLEL = 50;
/**
 * A send that recorded nothing for this long is taken for dead. A live run records once per
 * batch, which takes at most `PUSH_BATCH / PARALLEL` rounds of one request that times out after
 * 15 s (push/apns.ts, push/fcm.ts), 150 s, and half a minute is left for the database. A run
 * slower still (each send may renew its token and ask again) is joined by a second one, which is
 * safe: a row is claimed by one run only, and never again unless its result was a retry.
 */
const STALLED_SECONDS = (PUSH_BATCH / PARALLEL) * 15 + 30;
/** An install unseen this long without a push token is deleted. */
const STALE_DAYS = 400;

type PushDeps = TaskDeps["push"];

const SEND_KEY = "push.send:";

/** Enqueues the send of a notification at `runAt` (now when absent), replacing a waiting one. */
export function enqueuePushSend(jobs: Jobs) {
  return async (tx: Tx, orgId: string, id: string, runAt?: Date) => {
    await jobs.enqueue(
      pushSendTask,
      { notificationId: id },
      { orgId, tx, runAt, jobKey: `${SEND_KEY}${id}` },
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
          { orgId: ctx.orgId, runAt, jobKey: `${SEND_KEY}${id}` },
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

/**
 * It starts from the queue: a dead worker's job is still held under its key. A send that waits
 * for a retry or its time has a job nobody holds, and is left alone. Adding the job again under
 * the key adds a new one and leaves the held one without key or attempts, so that one never
 * runs again; a run that is alive after all goes on beside the new one and then deletes it.
 *
 * The new run sends the rows nobody claimed. Those the dead worker had claimed may have been
 * sent, so they are never sent again: they fail as `interrupted` ten minutes after their claim
 * (`PUSH_INTERRUPTED_MS`), and only then does the notification end.
 */
export const pushRecoverTask = defineTask({
  name: "push.recover",
  scope: "instance",
  payload: z.object({}),
  cron: "* * * * *",
  maxAttempts: 1,
  async run(_payload, ctx) {
    for (const { orgId, key } of await heldJobs(ctx.db, pushSendTask, STALLED_SECONDS)) {
      const id = key.slice(SEND_KEY.length);
      const again = await withOrg(ctx.db, orgId, async (tx) => {
        if (!(await sendStalled(tx, id, STALLED_SECONDS))) return false;
        await enqueuePushSend(ctx.jobs)(tx, orgId, id);
        return true;
      });
      if (again) ctx.log.error("push.send_recovered", { orgId, notificationId: id });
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
