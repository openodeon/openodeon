/**
 * Suspended organizations are dark: every public read of their content (feeds, the live
 * channel, snapshots, the website's host lookup, forms, devices, media, map files) and every
 * management call answers `503 organization_suspended`, and the app's snapshot pointer names a
 * maintenance snapshot instead of their app.
 *
 * Public reads find the organization through a lookup function before they open withOrg.
 * `publicLookup` joins the organization to that lookup, so the check costs no extra round trip on
 * the hot paths (feeds, the pointer).
 */
import type { Db, Tx } from "@openodeon/db";
import { sql, type SQL } from "drizzle-orm";
import { ServiceError } from "../errors.ts";

export const ORGANIZATION_SUSPENDED = "organization_suspended";

export function suspendedError(): ServiceError {
  return new ServiceError(ORGANIZATION_SUSPENDED, 503);
}

/**
 * Runs a public lookup (`odeon_public_edition(...)` and the like, any set-returning call with an
 * `org_id` column) with the suspension of each row's organization. Rows of active organizations
 * are returned. When there are none and some row's organization is suspended, it throws
 * `organization_suspended` (503): a suspended organization's event never makes a slug ambiguous,
 * and never answers 404 either.
 */
export async function publicLookup<T extends { org_id: string }>(
  db: Db | Tx,
  lookup: SQL,
): Promise<T[]> {
  const rows = (
    await db.execute(sql`SELECT l.*, o.suspended_at IS NOT NULL AS org_suspended
      FROM ${lookup} l JOIN organizations o ON o.id = l.org_id`)
  ).rows as (T & { org_suspended: boolean })[];
  const active = rows.filter((r) => !r.org_suspended);
  if (active.length === 0 && rows.length > 0) throw suspendedError();
  return active.map(({ org_suspended: _s, ...r }) => r as unknown as T);
}

/** Whether an organization is suspended. False for one that does not exist. */
export async function isSuspended(db: Db | Tx, orgId: string): Promise<boolean> {
  const [row] = (
    await db.execute(
      sql`SELECT suspended_at IS NOT NULL AS suspended FROM organizations WHERE id = ${orgId}`,
    )
  ).rows as { suspended: boolean }[];
  return row?.suspended === true;
}

/** Throws `organization_suspended` (503) when the organization is suspended. */
export async function requireActive(db: Db | Tx, orgId: string): Promise<void> {
  if (await isSuspended(db, orgId)) throw suspendedError();
}
