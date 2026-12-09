/**
 * What the checkout asks without an order: what a code does (`checkOrderCode`) and "find my
 * orders" (`lookup`). Each checks the shared rate limits, then runs one transaction that locks
 * nothing.
 */
import { createHash } from "node:crypto";
import { withOrg, type Db } from "@openodeon/db";
import {
  codeCheckInputSchema,
  formEmailKey,
  isFormEmail,
  orderLookupSchema,
  type CodeCheck,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { ServiceError } from "../../errors.ts";
import { truncateIp } from "../../forms/limits.ts";
import type { SharedWindowLimiter } from "../../rate-shared.ts";
import { checkCode } from "../codes.ts";
import type { OrderJobs } from "../lifecycle.ts";
import { parse, publicEvent } from "./access.ts";
import {
  CODE_CHECK_EVENT_LIMIT,
  CODE_CHECK_SENDER_LIMIT,
  CODE_CHECK_WINDOW_MS,
  LOOKUP_EMAIL_LIMIT,
  LOOKUP_SENDER_LIMIT,
  LOOKUP_WINDOW_MS,
} from "./limits.ts";
import type { OrderSender } from "./types.ts";
import { defaultLocale } from "./views.ts";

/** What the lookups need of the service. */
export interface LookupDeps {
  db: Db;
  /** The rate limits in Postgres, shared by every process. */
  sharedLimiter: SharedWindowLimiter;
  jobs: OrderJobs;
  now: () => number;
}

/** What a code does now in the event's edition (F2), for the checkout page. */
export async function checkOrderCode(
  deps: Pick<LookupDeps, "db" | "sharedLimiter" | "now">,
  eventId: string,
  input: unknown,
  sender: OrderSender,
): Promise<CodeCheck> {
  const ev = await publicEvent(deps.db, eventId);
  const body = parse(codeCheckInputSchema, input);
  const prefix = truncateIp(sender.address) ?? "";
  for (const [key, limit] of [
    [`tickets.code e ${ev.eventId} ${prefix}`, CODE_CHECK_EVENT_LIMIT],
    [`tickets.code p ${prefix}`, CODE_CHECK_SENDER_LIMIT],
  ] as const) {
    const d = await deps.sharedLimiter.hit(key, limit, CODE_CHECK_WINDOW_MS);
    if (!d.ok) throw new ServiceError("rate_limited", 429, { retryAfter: d.retryAfter });
  }
  return withOrg(deps.db, ev.orgId, async (tx) => {
    const [found] = (
      await tx.execute(
        body.editionId === undefined
          ? sql`SELECT odeon_current_edition(${ev.eventId}) AS id,
              (odeon_event_products(${ev.eventId}) ->> 'tickets')::boolean AS tickets`
          : sql`SELECT id,
              (odeon_event_products(${ev.eventId}) ->> 'tickets')::boolean AS tickets
              FROM editions WHERE id = ${body.editionId} AND event_id = ${ev.eventId}
                AND deleted_at IS NULL`,
      )
    ).rows as { id: string | null; tickets: boolean }[];
    if (!found) throw new ServiceError("edition_not_found", 404);
    if (!found.tickets) throw new ServiceError("product_disabled", 403, { product: "tickets" });
    if (!found.id) return { valid: false, prices: [], unlocked: [] };
    const fallback = await defaultLocale(tx, ev.eventId);
    return checkCode(tx, {
      editionId: found.id,
      text: body.code,
      locale: body.locale ?? fallback,
      fallback,
      now: deps.now(),
    });
  });
}

/** "Find my orders": mails the links of the address's orders of the event to it. */
export async function lookup(
  deps: Pick<LookupDeps, "db" | "sharedLimiter" | "jobs">,
  eventId: string,
  input: unknown,
  sender: OrderSender,
): Promise<void> {
  const ev = await publicEvent(deps.db, eventId);
  const body = parse(orderLookupSchema, input);
  const email = formEmailKey(body.email);
  if (!email || !isFormEmail(body.email.trim())) {
    throw new ServiceError("invalid_body", 400, { field: "email" });
  }
  const prefix = truncateIp(sender.address) ?? "";
  const hash = createHash("sha256").update(email).digest("hex");
  for (const [key, limit] of [
    [`tickets.lookup e ${ev.eventId} ${hash}`, LOOKUP_EMAIL_LIMIT],
    [`tickets.lookup p ${prefix}`, LOOKUP_SENDER_LIMIT],
  ] as const) {
    const d = await deps.sharedLimiter.hit(key, limit, LOOKUP_WINDOW_MS);
    if (!d.ok) throw new ServiceError("rate_limited", 429, { retryAfter: d.retryAfter });
  }
  await withOrg(deps.db, ev.orgId, async (tx) => {
    const ids = (
      (
        await tx.execute(sql`SELECT id FROM orders WHERE event_id = ${ev.eventId}
          AND lower(email) = ${email} AND state IN ('paid', 'pending')
          ORDER BY created_at DESC LIMIT 20`)
      ).rows as { id: string }[]
    ).map((r) => r.id);
    if (ids.length) await deps.jobs.lookup(tx, ev.orgId, ids);
  });
}
