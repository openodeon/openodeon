/**
 * Erasing buyers' and holders' data: an order is anonymized, never deleted.
 *
 * Anonymizing removes the buyer's address, name, answers and consent, the address prefix a hold
 * kept, and the holders' names and addresses of its lines and tickets; the order keeps its code,
 * amounts and states, and its ledger, payments and refunds stay as they are. Nothing of a buyer is
 * in the audit log. Staff erase an address's orders (`erase` of the staff's orders), as they delete
 * a form's submissions; nothing erases them otherwise. It deletes the order's claims by app
 * installs (`device_orders`, `device_tickets`, `claims.ts`): a claim ties a phone to the buyer's
 * order, and an anonymized order is claimed no more. Its links keep opening the order's page,
 * without its buyer's data. An install that verified the buyer's address (`device-email.ts`) shows
 * the order no more, since it no longer has one; erasing an address also removes the installs'
 * links to it.
 */
import type { Tx } from "@openodeon/db";
import { sql } from "drizzle-orm";

/** Erases the buyers' and holders' data of orders `ids` (not anonymized yet). Answers how many. */
export async function anonymizeOrders(tx: Tx, ids: readonly string[]): Promise<number> {
  if (!ids.length) return 0;
  const list = `{${ids.join(",")}}`;
  const r = await tx.execute(sql`UPDATE orders SET email = NULL, name = NULL, answers = '{}',
      consent = NULL, sender_prefix = NULL, basket_id = NULL, claim_hash = NULL,
      claimed_by_device = NULL, anonymized_at = now(),
      updated_at = now()
    WHERE id = ANY(${list}::uuid[]) AND anonymized_at IS NULL`);
  await tx.execute(sql`UPDATE order_lines
    SET holders = (SELECT coalesce(jsonb_agg(NULL::text), '[]') FROM jsonb_array_elements(holders))
    WHERE order_id = ANY(${list}::uuid[])`);
  await tx.execute(sql`DELETE FROM device_orders WHERE order_id = ANY(${list}::uuid[])`);
  await tx.execute(sql`DELETE FROM device_tickets WHERE order_id = ANY(${list}::uuid[])`);
  await tx.execute(sql`UPDATE tickets SET holder_name = NULL, holder_email = NULL,
      updated_at = now()
    WHERE order_id = ANY(${list}::uuid[])
      AND (holder_name IS NOT NULL OR holder_email IS NOT NULL)`);
  return r.rowCount ?? 0;
}
