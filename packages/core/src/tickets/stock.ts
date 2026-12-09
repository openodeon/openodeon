/**
 * Stock (B1, B2): what is taken from pools of stock, and the cache of pools sold out.
 *
 * The lock order. Every ticketing write takes its row locks in this one order, so two
 * transactions never wait on each other in a circle:
 *
 *   1. orders, by id when there are several (`lockOrder`; the sweeper's `FOR UPDATE ... SKIP
 *      LOCKED`, staff's removal of test orders);
 *   2. tickets of those orders, by position (`lockTickets`; a pass's row before its bookings are
 *      counted, `passes.ts`). A ticket row is locked only under its order's lock, so how two
 *      writes order tickets among themselves never matters;
 *   3. pools (`allocations`), by id: `takeStock`, `releaseStock`, a replacement's pools of both
 *      orders at once, bulk apply's sizes;
 *   4. codes, by id (`lockCodes`, `takeCodeUses`, `releaseCodeUses`);
 *   5. the receipt counter of a payment account (`org_counters`), last, as the transaction's
 *      last statement.
 *
 * A transaction that ends several tickets or orders gathers what goes back (`Release` of
 * `lifecycle.ts`) and gives it back once, every pool then every code: giving back per ticket
 * would lock a later ticket's pool after an earlier one's code. A write that skips a level skips
 * it (a hold takes no order lock before its pools; a catalog write locks one pool or one code).
 * Check-in takes no lock of these: it reads the ticket `FOR KEY SHARE`, then takes a
 * transaction-scoped advisory lock on (ticket, list) (`checkin/decide.ts`), and nothing that locks tickets takes
 * that advisory lock. Each write also sets `lock_timeout` where buyers wait (2 s), which bounds a
 * wait and is not what keeps the order.
 *
 * An allocation's `taken` counts the tickets of its paid and pending orders, its live holds, and
 * stock that codes reserve (not built). Taking is one statement per pool,
 * `UPDATE ... SET taken = taken + n WHERE id = $ AND (size IS NULL OR taken + n <= size)`, run as
 * late in the order's transaction as it can be. Releasing (`taken - n`) runs only after a guarded
 * state transition in the same transaction succeeded (an order leaving `held` or `pending`, a
 * ticket's `stock_released` turning true), so a duplicate run releases nothing.
 *
 * An unlimited pool (`size` null) counts what is taken too, under the same row lock: a size staff
 * give it later then holds at once, and the reconciliation checks every pool.
 *
 * The sold-out cache: a pool a take found with nothing left is answered sold out from this process's memory
 * for `SOLD_OUT_TTL_MS`, without touching its row; any release of it or change of its size in
 * this process forgets it. Another process learns of a release when its own entry lapses.
 */
import type { Tx } from "@openodeon/db";
import { sql } from "drizzle-orm";

/** How long a pool found full is answered sold out without reading it. */
export const SOLD_OUT_TTL_MS = 1_500;

const soldOut = new Map<string, number>();

/** Whether pool `id` was found full in the last `SOLD_OUT_TTL_MS`. */
export function knownSoldOut(id: string, now = Date.now()): boolean {
  const until = soldOut.get(id);
  if (until === undefined) return false;
  if (until <= now) {
    soldOut.delete(id);
    return false;
  }
  return true;
}

function markSoldOut(id: string, now = Date.now()): void {
  if (soldOut.size > 50_000) soldOut.clear();
  soldOut.set(id, now + SOLD_OUT_TTL_MS);
}

/** Forgets that pools were found full: stock went back, or their size changed. */
export function forgetSoldOut(ids: Iterable<string>): void {
  for (const id of ids) soldOut.delete(id);
}

/** What a set of lines needs of each pool, by pool id. */
export type PoolNeeds = Map<string, number>;

/** Adds `n` of every pool of `pools` to `needs`. */
export function addNeeds(needs: PoolNeeds, pools: readonly string[], n: number): void {
  for (const p of pools) needs.set(p, (needs.get(p) ?? 0) + n);
}

/** Pool ids in the global lock order. */
export const lockOrder = (ids: Iterable<string>) => [...ids].sort();

/**
 * Takes `needs` from their pools, in lock order, one conditional update each. Stops at the first
 * pool without room and answers it: the caller rolls the takes back (a savepoint, or its
 * transaction) and reads what is left (`poolsLeft`).
 */
export async function takeStock(
  tx: Tx,
  needs: PoolNeeds,
): Promise<{ ok: true } | { ok: false; pool: string }> {
  for (const id of lockOrder(needs.keys())) {
    const n = needs.get(id)!;
    if (n <= 0) continue;
    const r = await tx.execute(sql`UPDATE allocations SET taken = taken + ${n}
      WHERE id = ${id} AND (size IS NULL OR taken + ${n} <= size)`);
    if (!r.rowCount) {
      // Sold out only when nothing is left: a pool short of `n` still sells fewer.
      const [r2] = (
        await tx.execute(sql`SELECT size - taken AS room FROM allocations WHERE id = ${id}`)
      ).rows as { room: number | null }[];
      if (r2 && r2.room !== null && r2.room <= 0) markSoldOut(id);
      return { ok: false, pool: id };
    }
  }
  return { ok: true };
}

/**
 * Gives `needs` back to their pools, in lock order. Only after a guarded transition in the same
 * transaction: never twice for the same stock.
 */
export async function releaseStock(tx: Tx, needs: PoolNeeds): Promise<void> {
  const ids = lockOrder(needs.keys());
  for (const id of ids) {
    const n = needs.get(id)!;
    if (n <= 0) continue;
    await tx.execute(sql`UPDATE allocations SET taken = taken - ${n} WHERE id = ${id}`);
  }
  forgetSoldOut(ids);
}

/** What is left of each pool of `ids` (null: unlimited), read without a lock. */
export async function poolsLeft(
  tx: Tx,
  ids: readonly string[],
): Promise<Map<string, number | null>> {
  if (!ids.length) return new Map();
  const rows = (
    await tx.execute(sql`SELECT id, size, taken FROM allocations
      WHERE id = ANY(${`{${ids.join(",")}}`}::uuid[])`)
  ).rows as { id: string; size: number | null; taken: number }[];
  return new Map(rows.map((r) => [r.id, r.size === null ? null : Math.max(0, r.size - r.taken)]));
}

/**
 * Which lines fit what is left, in line order, each taking what it fits from the pools it shares
 * with the lines before it: for each line, `available`, the most of it that fits (its own
 * quantity when it fits whole).
 */
export function fitLines(
  lines: readonly { pools: readonly string[]; quantity: number }[],
  left: ReadonlyMap<string, number | null>,
): number[] {
  const rest = new Map(left);
  return lines.map((l) => {
    let available = l.quantity;
    for (const p of l.pools) {
      const r = rest.get(p);
      if (r !== null && r !== undefined) available = Math.min(available, r);
      if (r === undefined) available = 0;
    }
    if (available === l.quantity) {
      for (const p of l.pools) {
        const r = rest.get(p);
        if (r !== null && r !== undefined) rest.set(p, r - l.quantity);
      }
    }
    return Math.max(0, available);
  });
}
