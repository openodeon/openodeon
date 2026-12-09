/**
 * What the previews of confirmed operations share: how an item is summed up for the user, and the
 * refusal of a publish whose product is off.
 */
import { withOrg, type Db } from "@openodeon/db";
import { uuid } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { CallerContext } from "./access/context.ts";
import { assertProduct } from "./products/index.ts";

const LABEL_FIELDS = ["title", "name", "question", "term", "label", "key", "alt"];

/** A short label of an item: its title or name in the first locale it has. */
function labelOf(item: Record<string, unknown>): string | null {
  for (const f of LABEL_FIELDS) {
    const v = item[f];
    if (typeof v === "string" && v) return v;
    if (v && typeof v === "object") {
      const first = Object.values(v as Record<string, unknown>).find(
        (x) => typeof x === "string" && x,
      );
      if (typeof first === "string") return first;
    }
  }
  return null;
}

export function itemSummary(r: Record<string, unknown>) {
  return {
    id: r.id,
    label: labelOf(r),
    ...("status" in r ? { status: r.status } : {}),
    ...("publishedAt" in r ? { publishedAt: r.publishedAt ?? null } : {}),
    updatedAt: r.updatedAt,
  };
}

/**
 * Refuses the preview of a publish or rollback whose product is off for the event, as applying it
 * would be: no token is issued for a change that cannot apply. An event the caller cannot see is
 * left to the service's own answer.
 */
export async function productOn(
  db: Db,
  ctx: CallerContext,
  eventId: string,
  product: "site" | "app",
): Promise<void> {
  if (!uuid.safeParse(eventId).success) return;
  await withOrg(db, ctx.orgId, async (tx) => {
    const [found] = (
      await tx.execute(sql`SELECT 1 FROM events WHERE id = ${eventId} AND deleted_at IS NULL`)
    ).rows;
    if (found) await assertProduct(tx, eventId, product);
  });
}
