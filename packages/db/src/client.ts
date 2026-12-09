import { sql } from "drizzle-orm";
import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as schema from "./schema.ts";

export type Db = NodePgDatabase<typeof schema>;
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

/** A Drizzle database over a pg pool. The server passes a pool connected as its app role. */
export function createDb(pool: pg.Pool): Db {
  return drizzle({ client: pool, schema });
}

/**
 * Runs `fn` in a transaction scoped to one organization. Sets `odeon.org_id` with set_config(..., true),
 * so the setting ends with the transaction and never leaks to the next user of the pooled connection.
 * Every RLS policy on a tenant table compares org_id with this setting.
 */
export async function withOrg<T>(db: Db, orgId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (!orgId) throw new Error("withOrg: orgId is required");
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('odeon.org_id', ${orgId}, true)`);
    return fn(tx);
  });
}
