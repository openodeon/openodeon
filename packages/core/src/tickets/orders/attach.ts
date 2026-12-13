/**
 * An order made in a checkout an app install opened is that install's from the start.
 *
 * The app tells the server its claim code when it opens the checkout (`device_checkouts`,
 * `claims.ts`), and the checkout sends the code with the hold and with paying
 * (`orders.claim_hash`). An order whose code an install of its event named is tied to that install
 * at once (`claimed_by_device`, and a claim as its link makes, `device_orders`): held or paying it
 * serves nothing, and paid its tickets are among the install's at its next read, whether or not
 * the app ever asks with the code again.
 */
import type { Tx } from "@openodeon/db";
import { sql } from "drizzle-orm";

/**
 * Ties order `orderId` to the install that named its claim code, when one of its event did and no
 * install holds the order yet. Whether it did.
 */
export async function attachToCheckoutDevice(tx: Tx, orderId: string): Promise<boolean> {
  const [took] = (
    await tx.execute(sql`WITH owner AS (
        SELECT dc.device_id FROM orders o
        JOIN device_checkouts dc ON dc.org_id = o.org_id AND dc.claim_hash = o.claim_hash
        JOIN devices d ON d.org_id = dc.org_id AND d.id = dc.device_id AND d.event_id = o.event_id
        WHERE o.id = ${orderId} AND o.claimed_by_device IS NULL AND o.anonymized_at IS NULL
          AND o.state IN ('held', 'pending', 'paid')
      )
      UPDATE orders SET claimed_by_device = owner.device_id FROM owner
      WHERE orders.id = ${orderId} AND orders.claimed_by_device IS NULL
      RETURNING orders.org_id, owner.device_id, orders.token_version`)
  ).rows as { org_id: string; device_id: string; token_version: number }[];
  if (!took) return false;
  // As the order's link claims it; a claim the install already has stays as it is.
  await tx.execute(sql`INSERT INTO device_orders (org_id, device_id, order_id,
      claimed_token_version)
    VALUES (${took.org_id}, ${took.device_id}, ${orderId}, ${took.token_version})
    ON CONFLICT (device_id, order_id) DO NOTHING`);
  return true;
}

/** Deletes the claim codes installs named more than seven days ago. Answers how many. */
export async function deleteOldDeviceCheckouts(tx: Tx): Promise<number> {
  const r = await tx.execute(
    sql`DELETE FROM device_checkouts WHERE created_at < now() - interval '7 days'`,
  );
  return r.rowCount ?? 0;
}
