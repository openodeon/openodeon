/**
 * Holding an order: the challenge a hold answers, the hold itself (`create`) and its release.
 *
 * `create` runs one transaction under admission control and a short `lock_timeout` (`holdOrder`).
 * `release` runs one under admission control: the order's row locked, then, as it expires, its
 * pools and its codes (`expireOrder`).
 */
import { randomUUID } from "node:crypto";
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  applyCode,
  minimumCharge,
  ORDER_LINES_MAX,
  orderCreateSchema,
  parseAccessToken,
  uuid,
  type AppliedCode,
  type HeldOrder,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { z } from "zod";
import { parse, ServiceError, pgConstraint, pgErrorCode } from "../../errors.ts";
import {
  checkFormChallenge,
  FORM_CHALLENGE_TTL_MS,
  issueFormChallenge,
  type FormChallenge,
} from "../../forms/challenge.ts";
import { truncateIp } from "../../forms/limits.ts";
import type { WindowLimiter } from "../../rate.ts";
import type { Admission } from "../admission.ts";
import { codeTerms, lockCodes, takeCodeUses, usesLeft, type CodeRow } from "../codes.ts";
import { expireOrder, findOrder, lockOrder, orderLines, type OrderRow } from "../lifecycle.ts";
import {
  addNeeds,
  fitLines,
  knownSoldOut,
  lockOrder as poolLockOrder,
  poolsLeft,
  takeStock,
} from "../stock.ts";
import { claimCodeHash, newAccessSecret, newOrderCode, tokenMatches } from "../tokens.ts";
import { attachToCheckoutDevice } from "./attach.ts";
import { orderByToken, publicEvent, tokenOwner } from "./access.ts";
import {
  HOLD_MS,
  LOCK_TIMEOUT,
  ORDER_SENDER_LIMIT,
  ORDER_SENDER_WINDOW_MS,
  orderPowBits,
  SENDER_HELD_MAX,
} from "./limits.ts";
import {
  codeLines,
  codeRefusal,
  priceRequest,
  type PricedRequest,
  type PricedRequestLine,
} from "./price.ts";
import type { OrderSender } from "./types.ts";
import { defaultLocale, heldView, lineViews } from "./views.ts";

const POW_STATS_TTL_MS = 15_000;

/** What holding needs of the service. */
export interface HoldDeps {
  db: Db;
  /** The auth secret: challenges are signed with a key derived from it. */
  secret: string;
  /** The base bits of a hold's proof of work. */
  baseBits: number;
  now: () => number;
  limiter: WindowLimiter;
  admission: Admission;
  /** The bits a hold's challenge asks for now (`challengeBits`). */
  bitsFor: (orgId: string, eventId: string) => Promise<number>;
}

const challengeId = (eventId: string) => `orders-${eventId.toLowerCase()}`;

/**
 * The bits a hold's challenge asks for in an event, from its holds, read at most once per
 * `POW_STATS_TTL_MS` in this process.
 */
export function challengeBits(
  deps: Pick<HoldDeps, "db" | "baseBits" | "now">,
): (orgId: string, eventId: string) => Promise<number> {
  const powStats = new Map<string, { at: number; bits: Promise<number> }>();
  return function bitsFor(orgId: string, eventId: string): Promise<number> {
    const t = deps.now();
    const hit = powStats.get(eventId);
    if (hit && t - hit.at < POW_STATS_TTL_MS) return hit.bits;
    if (powStats.size > 10_000) powStats.clear();
    const bits = withOrg(deps.db, orgId, async (tx) => {
      const [r] = (
        await tx.execute(sql`SELECT
            count(*) FILTER (WHERE state = 'held' AND held_until > now())::int AS live,
            count(*) FILTER (WHERE state IN ('paid', 'expired') AND replaced_by IS NULL
              AND ended_at > now() - interval '30 minutes')::int AS ended,
            count(*) FILTER (WHERE state = 'paid' AND ended_at > now() - interval '30 minutes')::int
              AS paid
          FROM orders WHERE event_id = ${eventId} AND NOT test
            AND (state = 'held' OR ended_at > now() - interval '30 minutes')`)
      ).rows as { live: number; ended: number; paid: number }[];
      return orderPowBits(deps.baseBits, { liveHolds: r!.live, ended: r!.ended, paid: r!.paid });
    });
    powStats.set(eventId, { at: t, bits });
    bits.catch(() => powStats.delete(eventId));
    return bits;
  };
}

export async function challenge(
  deps: Pick<HoldDeps, "db" | "secret" | "now" | "bitsFor">,
  eventId: string,
): Promise<FormChallenge> {
  const ev = await publicEvent(deps.db, eventId);
  return issueFormChallenge(
    deps.secret,
    challengeId(ev.eventId),
    await deps.bitsFor(ev.orgId, ev.eventId),
    deps.now(),
  );
}

/** What a basket id already made, as the first request answered it. */
async function byBasket(
  db: Db,
  orgId: string,
  eventId: string,
  basket: string,
): Promise<HeldOrder | null> {
  return withOrg(db, orgId, async (tx) => {
    const [r] = (
      await tx.execute(sql`SELECT id FROM orders WHERE event_id = ${eventId}
        AND basket_id = ${basket}`)
    ).rows as { id: string }[];
    if (!r) return null;
    const order = (await findOrder(tx, r.id))!;
    const fallback = await defaultLocale(tx, eventId);
    return heldView(order, await lineViews(tx, order, order.locale ?? fallback, fallback), []);
  });
}

export async function create(
  deps: HoldDeps,
  eventId: string,
  input: unknown,
  sender: OrderSender,
): Promise<HeldOrder> {
  const ev = await publicEvent(deps.db, eventId);
  const body = parse(orderCreateSchema, input);
  if (body.lines.length > ORDER_LINES_MAX)
    throw new ServiceError("invalid_body", 400, { field: "lines" });
  const again = await byBasket(deps.db, ev.orgId, ev.eventId, body.basketId);
  if (again) return again;
  const prefix = truncateIp(sender.address);
  const rate = deps.limiter.hit(
    `o ${ev.eventId} ${prefix ?? ""}`,
    ORDER_SENDER_LIMIT,
    ORDER_SENDER_WINDOW_MS,
  );
  if (!rate.ok) throw new ServiceError("rate_limited", 429, { retryAfter: rate.retryAfter });
  const t = deps.now();
  const checked = await checkFormChallenge(deps.secret, challengeId(ev.eventId), body.pow, t);
  if (!checked || checked.bits < deps.baseBits) throw new ServiceError("challenge_invalid", 422);
  const test = body.test === true;

  try {
    return await deps.admission.run(ev.eventId, true, () =>
      withOrg(deps.db, ev.orgId, (tx) =>
        holdOrder(tx, deps.secret, { ev, body, test, prefix, checked, t }),
      ),
    );
  } catch (err) {
    // The same basket, created at the same moment by another request: its order.
    if (pgErrorCode(err) === "23505" && pgConstraint(err) === "orders_basket_key") {
      const first = await byBasket(deps.db, ev.orgId, ev.eventId, body.basketId);
      if (first) return first;
    }
    // A lock not granted within the timeout: as busy as a full semaphore.
    if (pgErrorCode(err) === "55P03") throw new ServiceError("sales_busy", 429, { retryAfter: 1 });
    throw err;
  }
}

/** What a hold's transaction is given: the request, checked up to its proof of work. */
interface HoldRequest {
  ev: { orgId: string; eventId: string };
  body: z.output<typeof orderCreateSchema>;
  test: boolean;
  /** The sender's address prefix. */
  prefix: string | null;
  /** The proof of work, spent with the order. */
  checked: NonNullable<Awaited<ReturnType<typeof checkFormChallenge>>>;
  t: number;
}

/**
 * A hold's transaction, under a short `lock_timeout`. Its row locks, in the lock order of
 * `stock.ts`: the replaced order (`replacedOrder`), the pools of both orders then their codes
 * (`releaseReplaced`), the new order's pools (`takeLines`), its code (`takeCode`).
 */
async function holdOrder(tx: Tx, secret: string, req: HoldRequest): Promise<HeldOrder> {
  const { ev, body, test, prefix, checked, t } = req;
  await tx.execute(sql.raw(`SET LOCAL lock_timeout = '${LOCK_TIMEOUT}'`));
  const priced = await priceRequest(tx, ev.eventId, body, test, secret, t);

  // The buyer's own held order this one replaces.
  const old = await replacedOrder(tx, ev.eventId, body.replaceOrderToken);

  // Without a code the price is known before stock: a total under the provider's
  // smallest charge is refused before anything is taken.
  const total = priced.lines.reduce((n, l) => n + l.price * l.quantity, 0);
  if (!priced.code && total > 0 && total < minimumCharge(priced.settings.currency)) {
    throw new ServiceError("total_below_minimum", 422);
  }

  // What one sender holds unpaid in the event.
  if (!test && prefix) {
    const asked = priced.lines.reduce((n, l) => n + l.quantity, 0);
    const [held] = (
      await tx.execute(sql`SELECT coalesce(sum(l.quantity), 0)::int AS n
        FROM orders o JOIN order_lines l ON l.order_id = o.id
        WHERE o.event_id = ${ev.eventId} AND o.state = 'held' AND NOT o.test
          AND o.sender_prefix = ${prefix} AND o.held_until > now()
          AND o.id <> ${old?.id ?? "00000000-0000-0000-0000-000000000000"}`)
    ).rows as { n: number }[];
    if (held!.n + asked > SENDER_HELD_MAX) {
      throw new ServiceError("too_many_held", 429, { retryAfter: 60 });
    }
  }

  // Stock: the old order's and the new one's pools locked in one order, then their
  // codes, the old order released (its stock and its codes' uses), then the new one
  // taken: a single-use code carries over. A line with nothing left is left out; a line
  // with fewer left than asked refuses the order.
  const orderId = randomUUID();
  if (old) await releaseReplaced(tx, old, priced, test);
  const { included, missing } = await takeLines(tx, priced.lines, t);

  const kept = priced.lines.filter((l) => included.includes(l));
  const applied = await takeCode(tx, priced.code, kept, test);
  const keptTotal = applied.lines.reduce((n, l) => n + l.price * l.quantity, 0);
  if (keptTotal > 0 && keptTotal < minimumCharge(priced.settings.currency)) {
    throw new ServiceError("total_below_minimum", 422);
  }
  const heldUntil = new Date(t + HOLD_MS).toISOString();
  // An app's claim code, as its hash; without one, the replaced order's carries over.
  const claim =
    body.source === "web"
      ? null
      : body.claimCode
        ? sql`${claimCodeHash(body.claimCode)}`
        : old
          ? sql`(SELECT claim_hash FROM orders WHERE id = ${old.id})`
          : null;
  let code = "";
  for (let i = 0; i < 5 && !code; i++) {
    const candidate = newOrderCode();
    const r = await tx.execute(sql`INSERT INTO orders (id, org_id, event_id, edition_id,
        code, basket_id, state, source, test, locale, currency, total, held_until,
        payment_account_id, sender_prefix, access_secret, claim_hash)
      VALUES (${orderId}, ${ev.orgId}, ${ev.eventId}, ${priced.editionId}, ${candidate},
        ${body.basketId}, 'held', ${body.source}, ${test}, ${body.locale ?? null},
        ${priced.settings.currency}, ${keptTotal}, ${heldUntil}::timestamptz,
        ${priced.accountId}, ${test ? null : prefix}, ${newAccessSecret()}, ${claim})
      ON CONFLICT (org_id, code) DO NOTHING`);
    if (r.rowCount) code = candidate;
  }
  if (!code) throw new ServiceError("sales_busy", 429, { retryAfter: 1 });
  let position = 0;
  for (const a of applied.lines) {
    const l = kept[a.index]!;
    await tx.execute(sql`INSERT INTO order_lines (org_id, order_id, position, ticket_type_id,
        session_id, quantity, list_price, discount, price, tax, tax_rate, code_id,
        allocation_ids)
      VALUES (${ev.orgId}, ${orderId}, ${position++}, ${l.ticketTypeId}, ${l.sessionId},
        ${a.quantity}, ${a.listPrice}, ${a.discount}, ${a.price}, ${a.tax}, ${a.taxRate},
        ${a.coded ? priced.code!.id : null}, ${`{${l.pools.join(",")}}`}::uuid[])`);
  }
  if (old) {
    // Its claim code moved to the new order: a code names one order at a time.
    await tx.execute(sql`UPDATE orders SET replaced_by = ${orderId}, claim_hash = NULL
      WHERE id = ${old.id}`);
  }
  // The install that opened this checkout holds the order from now on.
  if (claim) await attachToCheckoutDevice(tx, orderId);
  // The challenge is spent with the order it made, and only then.
  const spent = await tx.execute(sql`INSERT INTO form_challenges (org_id, nonce, expires_at)
    VALUES (${ev.orgId}, ${checked.nonce},
      ${new Date(checked.issuedAt + FORM_CHALLENGE_TTL_MS + 60_000).toISOString()}::timestamptz)
    ON CONFLICT DO NOTHING`);
  if (!spent.rowCount) throw new ServiceError("challenge_invalid", 422);
  const order = (await findOrder(tx, orderId))!;
  const fallback = await defaultLocale(tx, ev.eventId);
  return heldView(
    order,
    await lineViews(tx, order, order.locale ?? fallback, fallback),
    missing.sort((a, b) => a.index - b.index),
  );
}

/**
 * The buyer's own held order `token` opens, its row locked, for the hold that replaces it; null
 * for a token that opens none of the event's held orders.
 */
async function replacedOrder(
  tx: Tx,
  eventId: string,
  token: string | undefined,
): Promise<OrderRow | null> {
  if (token) {
    const p = parseAccessToken(token);
    if (p?.kind === "order" && uuid.safeParse(p.id).success) {
      const found = await lockOrder(tx, p.id);
      if (
        found &&
        found.event_id === eventId &&
        found.state === "held" &&
        tokenMatches(p, {
          id: found.id,
          accessSecret: found.access_secret,
          tokenVersion: found.token_version,
        })
      ) {
        return found;
      }
    }
  }
  return null;
}

/**
 * Releases the order a hold replaces: its pools and the new order's locked in one order, then
 * both orders' codes, then the old order expired, its stock and its codes' uses given back.
 */
async function releaseReplaced(
  tx: Tx,
  old: OrderRow,
  priced: PricedRequest,
  test: boolean,
): Promise<void> {
  const oldLines = await orderLines(tx, old.id);
  const union = poolLockOrder(
    new Set([
      ...oldLines.flatMap((l) => l.allocation_ids),
      ...priced.lines.flatMap((l) => l.pools),
    ]),
  );
  if (union.length) {
    await tx.execute(sql`SELECT id FROM allocations
      WHERE id = ANY(${`{${union.join(",")}}`}::uuid[]) ORDER BY id FOR UPDATE`);
  }
  await lockCodes(tx, [
    ...oldLines.flatMap((l) => (l.code_id ? [l.code_id] : [])),
    ...(priced.code && !test ? [priced.code.id] : []),
  ]);
  await expireOrder(tx, old.id, {});
}

/**
 * Takes the stock of `lines` from their pools. A line with nothing left is left out and named in
 * `missing`; a line with fewer left than asked refuses the order (409 `stock_short`); with nothing
 * left at all, 409 `sold_out`. A take that fails is rolled back to its savepoint and tried again
 * with the lines that fit, three times at most (429 `sales_busy`).
 */
async function takeLines(
  tx: Tx,
  lines: readonly PricedRequestLine[],
  t: number,
): Promise<{ included: PricedRequestLine[]; missing: { index: number; available: number }[] }> {
  let included = lines.filter((l) => !l.pools.some((p) => knownSoldOut(p, t)));
  const missing: { index: number; available: number }[] = lines
    .filter((l) => !included.includes(l))
    .map((l) => ({ index: l.index, available: 0 }));
  for (let pass = 0; ; pass++) {
    if (!included.length) {
      throw new ServiceError("sold_out", 409, {
        lines: lines.map((l) => ({ index: l.index, available: 0 })),
      });
    }
    const needs = new Map<string, number>();
    for (const l of included) addNeeds(needs, l.pools, l.quantity);
    await tx.execute(sql`SAVEPOINT take`);
    const taken = await takeStock(tx, needs);
    if (taken.ok) {
      await tx.execute(sql`RELEASE SAVEPOINT take`);
      break;
    }
    await tx.execute(sql`ROLLBACK TO SAVEPOINT take`);
    const left = await poolsLeft(tx, [...new Set(included.flatMap((l) => l.pools))]);
    const fit = fitLines(included, left);
    const short = included
      .map((l, i) => ({ index: l.index, available: fit[i]!, quantity: l.quantity }))
      .filter((x) => x.available > 0 && x.available < x.quantity);
    if (short.length) {
      throw new ServiceError("stock_short", 409, {
        lines: [
          ...missing,
          ...included.map((l, i) => ({
            index: l.index,
            available: Math.min(fit[i]!, l.quantity),
          })),
        ].sort((a, b) => a.index - b.index),
      });
    }
    const next = included.filter((_, i) => fit[i] === included[i]!.quantity);
    for (const l of included) {
      if (!next.includes(l)) missing.push({ index: l.index, available: 0 });
    }
    if (pass >= 2) throw new ServiceError("sales_busy", 429, { retryAfter: 1 });
    included = next;
  }

  return { included, missing };
}

/**
 * The code applied to the lines kept: its row locked after the pools, what is left of it read
 * under the lock, its uses taken for the tickets that take it. A test order takes none.
 */
async function takeCode(
  tx: Tx,
  code: CodeRow | null,
  kept: readonly PricedRequestLine[],
  test: boolean,
): Promise<Extract<AppliedCode, { ok: true }>> {
  let left: number | null = null;
  if (code) {
    if (test) left = usesLeft(code);
    else {
      const c = (await lockCodes(tx, [code.id])).get(code.id);
      left = !c ? 0 : usesLeft(c);
    }
    if (left === 0) throw new ServiceError("code_invalid", 422, { field: "code" });
  }
  const applied = applyCode(codeLines(kept), code ? codeTerms(code) : null, left);
  if (!applied.ok) throw codeRefusal(applied, kept);
  if (code && !test && applied.uses > 0) {
    if (!(await takeCodeUses(tx, code.id, applied.uses))) {
      throw new ServiceError("sales_busy", 429, { retryAfter: 1 });
    }
  }
  return applied;
}

/** Releases a held order no payment of which started: its stock and its codes' uses go back. */
export async function release(
  deps: Pick<HoldDeps, "db" | "admission">,
  eventId: string,
  token: string,
): Promise<void> {
  const who = await tokenOwner(deps.db, eventId, token, ["order"]);
  await deps.admission.run(eventId, false, () =>
    withOrg(deps.db, who.orgId, async (tx) => {
      const order = await orderByToken(tx, who.id, who.mac, true);
      if (order.state !== "held") return;
      const [open] = (
        await tx.execute(sql`SELECT 1 FROM payment_attempts WHERE order_id = ${order.id}
          AND state IN ('creating', 'open')`)
      ).rows;
      if (open) throw new ServiceError("payment_started", 409);
      await expireOrder(tx, order.id);
    }),
  );
}
