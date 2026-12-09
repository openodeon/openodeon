/**
 * What a person does with a push notification beyond drafting it: send it now,
 * schedule it, cancel it, test it on one install, and read its audience and per-install results.
 * Drafting is the generic resource (`push-notifications`, `push:write`); these need `push:send`,
 * which no token holds, except the reads, which need `content:read`.
 *
 * Sending itself is the server's `push.send` job (send.ts has its database steps): a state change
 * here enqueues it through `enqueueSend` in the same transaction.
 *
 * Sending, scheduling and testing need the event's `app` product; cancelling does not, and a
 * notification scheduled before the product went off is still sent at its time unless cancelled.
 */
import type { Db, Tx } from "@openodeon/db";
import { utcInstant, uuid, type PushLink } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import type { CallerContext } from "../access/context.ts";
import type { CoreBinding } from "../binding.ts";
import { ServiceError } from "../errors.ts";
import { requireActive } from "../organizations/suspension.ts";
import { assertProduct } from "../products/index.ts";
import type { Resource, ResourceService } from "../resources/service.ts";
import { isoSql, trimInstant } from "../time.ts";
import { runRead, runWrite } from "../write/path.ts";
import { audienceQuerySchema, audienceSize, type AudienceSize } from "./audience.ts";
import { pushMessage, type DeliveryResult, type PushMessage, type PushTarget } from "./message.ts";

const ifMatch = z
  .string()
  .optional()
  .describe("The `updatedAt` read; fails with 412 `version_mismatch` when it changed since.");

export const pushSendSchema = z.object({ ifMatch }).meta({ id: "PushSend" });
export const pushScheduleSchema = z
  .object({
    sendAt: utcInstant
      .optional()
      .describe("When to send (UTC, in the future). Default: the draft's `sendAt`."),
    ifMatch,
  })
  .meta({ id: "PushSchedule" });
export const pushTestSchema = z
  .object({ deviceId: uuid.describe("The install to send the draft's text to.") })
  .meta({ id: "PushTest" });
export const pushTestResultSchema = z
  .object({
    status: z.enum(["sent", "invalid", "retry", "failed"]),
    error: z.string().optional(),
    locale: z.string().describe("The locale of the text the install got."),
  })
  .meta({ id: "PushTestResult" });

export const DELIVERY_STATUSES = [
  "pending",
  "in_flight",
  "sent",
  "failed",
  "invalid",
  "cancelled",
] as const;

export const deliveryQuerySchema = z
  .object({
    id: uuid.describe("The notification."),
    status: z.enum(DELIVERY_STATUSES).optional(),
    cursor: z.string().optional().describe("`nextCursor` of the previous page."),
    limit: z.coerce.number().int().min(1).max(500).optional(),
  })
  .meta({ id: "PushDeliveryQuery" });
export type DeliveryQuery = z.infer<typeof deliveryQuerySchema>;

export const deliveryPageSchema = z
  .object({
    items: z.array(
      z.object({
        deviceId: uuid,
        platform: z.enum(["ios", "android"]),
        locale: z.string().optional().describe("The locale of the text the install got."),
        status: z.enum(DELIVERY_STATUSES),
        error: z.string().optional(),
        attempts: z.int(),
        sentAt: z.string().optional(),
        updatedAt: z.string(),
      }),
    ),
    nextCursor: z.string().nullable(),
  })
  .meta({ id: "PushDeliveryPage" });
export type DeliveryPage = z.infer<typeof deliveryPageSchema>;

export interface PushServiceDeps {
  db: Db;
  core: Pick<CoreBinding, "localeChain">;
  /** The `push-notifications` resource, which answers the notification after a change. */
  notifications: ResourceService;
  /** Enqueues `push.send` for the notification, at `runAt` or now, in the change's transaction. */
  enqueueSend?(tx: Tx, orgId: string, id: string, runAt?: Date): Promise<void>;
  /** Sends one message to one install now, with the event's credentials (a test send). */
  deliver?(
    orgId: string,
    eventId: string,
    target: PushTarget,
    message: PushMessage,
  ): Promise<DeliveryResult>;
}

export interface PushService {
  send(ctx: CallerContext, id: string, input?: z.infer<typeof pushSendSchema>): Promise<Resource>;
  schedule(
    ctx: CallerContext,
    id: string,
    input: z.infer<typeof pushScheduleSchema>,
  ): Promise<Resource>;
  cancel(ctx: CallerContext, id: string, input?: z.infer<typeof pushSendSchema>): Promise<Resource>;
  test(
    ctx: CallerContext,
    id: string,
    input: z.infer<typeof pushTestSchema>,
  ): Promise<z.infer<typeof pushTestResultSchema>>;
  /** `input` as `audienceQuerySchema` describes it. */
  audience(ctx: CallerContext, input: unknown): Promise<AudienceSize>;
  deliveries(ctx: CallerContext, input: DeliveryQuery): Promise<DeliveryPage>;
}

interface LockedRow {
  event_id: string;
  state: string;
  title: Record<string, string>;
  body: Record<string, string>;
  link: PushLink | null;
  send_at: string | null;
  updated_at: string;
  default_locale: string;
  enabled_locales: string[];
}

async function lockNotification(
  tx: Tx,
  id: string,
  ifMatchValue: string | undefined,
): Promise<LockedRow> {
  const [r] = uuid.safeParse(id).success
    ? ((
        await tx.execute(sql`
          SELECT n.event_id, n.state, n.title, n.body, n.link, ${isoSql("n.send_at")} AS send_at,
            ${isoSql("n.updated_at")} AS updated_at, e.default_locale, e.enabled_locales
          FROM push_notifications n JOIN events e ON e.id = n.event_id
          WHERE n.id = ${id} AND n.deleted_at IS NULL
          FOR UPDATE OF n`)
      ).rows as unknown as LockedRow[])
    : [];
  if (!r) throw new ServiceError("not_found", 404);
  if (ifMatchValue !== undefined && ifMatchValue !== r.updated_at) {
    throw new ServiceError("version_mismatch", 412);
  }
  return r;
}

function requireDraft(r: LockedRow) {
  if (r.state !== "draft") throw new ServiceError("notification_not_draft", 409);
  if (!r.title[r.default_locale]) {
    throw new ServiceError("push_text_missing", 422, { field: "title" });
  }
}

const encodeCursor = (deviceId: string) => Buffer.from(deviceId).toString("base64url");
function decodeCursor(cursor: string): string {
  const id = Buffer.from(cursor, "base64url").toString("utf8");
  if (!uuid.safeParse(id).success) throw new ServiceError("invalid_cursor", 400);
  return id;
}

export function createPushService(deps: PushServiceDeps): PushService {
  const { db, core, notifications } = deps;
  const entry = (action: string, id: string, summary: Record<string, unknown>) => ({
    action: `push_notification.${action}`,
    entityType: "push_notification",
    entityId: id,
    summary,
  });

  return {
    async send(ctx, id, input = {}) {
      // A suspended organization sends nothing.
      await requireActive(db, ctx.orgId);
      await runWrite(db, ctx, "push:send", async (w) => {
        const r = await lockNotification(w.tx, id, input.ifMatch);
        requireDraft(r);
        await assertProduct(w.tx, r.event_id, "app");
        await w.tx.execute(sql`
          UPDATE push_notifications SET state = 'sending', send_at = now(), started_at = now(),
            updated_at = now()
          WHERE id = ${id}`);
        w.audit(entry("send", id, {}));
        w.defer((tx) => deps.enqueueSend?.(tx, ctx.orgId, id) ?? Promise.resolve());
      });
      return notifications.get(ctx, id);
    },

    async schedule(ctx, id, input) {
      await runWrite(db, ctx, "push:send", async (w) => {
        const r = await lockNotification(w.tx, id, input.ifMatch);
        requireDraft(r);
        await assertProduct(w.tx, r.event_id, "app");
        const at = input.sendAt ?? (r.send_at ? trimInstant(r.send_at) : undefined);
        if (!at) throw new ServiceError("invalid_body", 400, { field: "sendAt" });
        if (new Date(at).getTime() <= Date.now()) {
          throw new ServiceError("send_at_past", 422, { field: "sendAt" });
        }
        await w.tx.execute(sql`
          UPDATE push_notifications SET state = 'scheduled', send_at = ${at}::timestamptz,
            updated_at = now()
          WHERE id = ${id}`);
        w.audit(entry("schedule", id, { sendAt: at }));
        w.defer((tx) => deps.enqueueSend?.(tx, ctx.orgId, id, new Date(at)) ?? Promise.resolve());
      });
      return notifications.get(ctx, id);
    },

    async cancel(ctx, id, input = {}) {
      await runWrite(db, ctx, "push:send", async (w) => {
        const r = await lockNotification(w.tx, id, input.ifMatch);
        if (r.state !== "scheduled" && r.state !== "sending") {
          throw new ServiceError("notification_not_active", 409);
        }
        await w.tx.execute(sql`
          UPDATE push_notifications SET state = 'cancelled', finished_at = now(),
            updated_at = now()
          WHERE id = ${id}`);
        // What is not on its way yet stays home; the job recounts when it next looks.
        await w.tx.execute(sql`
          UPDATE push_deliveries SET status = 'cancelled', updated_at = now()
          WHERE notification_id = ${id} AND status = 'pending'`);
        w.audit(entry("cancel", id, { from: r.state }));
      });
      return notifications.get(ctx, id);
    },

    async test(ctx, id, input) {
      const found = await runRead(
        db,
        ctx,
        async (tx) => {
          const n = await lockNotification(tx, id, undefined);
          await assertProduct(tx, n.event_id, "app");
          const [d] = (
            await tx.execute(sql`
              SELECT platform, push_token, apns_environment, locale FROM devices
              WHERE id = ${input.deviceId} AND event_id = ${n.event_id}`)
          ).rows as {
            platform: "ios" | "android";
            push_token: string | null;
            apns_environment: "production" | "sandbox" | null;
            locale: string;
          }[];
          if (!d) throw new ServiceError("device_not_found", 404, { field: "deviceId" });
          if (!d.push_token) throw new ServiceError("device_has_no_token", 422);
          return { n, d };
        },
        "push:send",
      );
      const { n, d } = found;
      const made = pushMessage(
        core,
        {
          id,
          eventId: n.event_id,
          title: n.title,
          body: n.body,
          ...(n.link ? { link: n.link } : {}),
        },
        d.locale,
        { defaultLocale: n.default_locale, enabledLocales: n.enabled_locales },
        true,
      );
      if (!made) throw new ServiceError("push_text_missing", 422, { field: "title" });
      if (!deps.deliver) throw new ServiceError("push_unavailable", 422);
      const result = await deps.deliver(
        ctx.orgId,
        n.event_id,
        { platform: d.platform, token: d.push_token!, apnsEnvironment: d.apns_environment },
        made.message,
      );
      const out = {
        status: result.status,
        ...(result.status !== "sent" ? { error: result.error } : {}),
        locale: made.locale,
      };
      await runWrite(db, ctx, "push:send", async (w) => {
        w.audit(entry("test", id, { deviceId: input.deviceId, ...out }));
        if (result.status === "invalid") {
          await w.tx.execute(sql`
            UPDATE devices SET push_token = NULL, token_invalid_at = now(), updated_at = now()
            WHERE id = ${input.deviceId} AND push_token = ${d.push_token}`);
        }
      });
      return out;
    },

    audience(ctx, input) {
      const parsed = audienceQuerySchema.safeParse(input);
      if (!parsed.success) {
        const field = parsed.error.issues[0]?.path.map(String).join(".");
        throw new ServiceError("invalid_body", 400, field ? { field } : {});
      }
      const { event: eventId, audience } = parsed.data;
      return runRead(db, ctx, async (tx) => {
        const ev = (
          await tx.execute(sql`SELECT 1 FROM events WHERE id = ${eventId} AND deleted_at IS NULL`)
        ).rows;
        if (!ev.length) throw new ServiceError("event_not_found", 422, { field: "event" });
        return audienceSize(tx, eventId, audience);
      });
    },

    deliveries(ctx, input) {
      const limit = input.limit ?? 100;
      return runRead(db, ctx, async (tx) => {
        if (!uuid.safeParse(input.id).success) throw new ServiceError("not_found", 404);
        const found = (
          await tx.execute(sql`SELECT 1 FROM push_notifications WHERE id = ${input.id}`)
        ).rows;
        if (!found.length) throw new ServiceError("not_found", 404);
        const after = input.cursor !== undefined ? decodeCursor(input.cursor) : null;
        const rows = (
          await tx.execute(sql`
            SELECT device_id, platform, locale, status, error, attempts,
              ${isoSql("sent_at")} AS sent_at, ${isoSql("updated_at")} AS updated_at
            FROM push_deliveries WHERE notification_id = ${input.id}
              ${input.status ? sql`AND status = ${input.status}` : sql``}
              ${after ? sql`AND device_id > ${after}::uuid` : sql``}
            ORDER BY device_id LIMIT ${limit + 1}`)
        ).rows as {
          device_id: string;
          platform: "ios" | "android";
          locale: string | null;
          status: (typeof DELIVERY_STATUSES)[number];
          error: string | null;
          attempts: number;
          sent_at: string | null;
          updated_at: string;
        }[];
        const page = rows.slice(0, limit);
        return {
          items: page.map((r) => ({
            deviceId: r.device_id,
            platform: r.platform,
            ...(r.locale ? { locale: r.locale } : {}),
            status: r.status,
            ...(r.error ? { error: r.error } : {}),
            attempts: r.attempts,
            ...(r.sent_at ? { sentAt: trimInstant(r.sent_at) } : {}),
            updatedAt: trimInstant(r.updated_at),
          })),
          nextCursor:
            rows.length > limit && page.length ? encodeCursor(page.at(-1)!.device_id) : null,
        };
      });
    },
  };
}
