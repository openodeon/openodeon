import { createDb } from "@openodeon/db";
import { capsHash, CLIENT_HEADER, formatClientHeader } from "@openodeon/schema";
import { testServer } from "../helpers.ts";

export type SliceServer = Awaited<ReturnType<typeof sliceServer>>;

/** A test server with one signed-in user whose active organization is `orgId`. */
export async function sliceServer(slug = "org-a", ...server: Parameters<typeof testServer>) {
  const s = await testServer(...server);
  const cookie = await s.signIn(`${slug}@example.test`);
  const orgId = await s.createOrg(cookie, slug);
  return { ...s, db: createDb(s.pool), cookie, orgId };
}

/** An app's `X-Odeon-Client` header at a protocol version. */
export function appClient(proto: number, caps: string[] = ["schedule@1"]) {
  return {
    [CLIENT_HEADER]: formatClientHeader({
      platform: "ios",
      appVersion: "1.0.0",
      build: 1,
      proto,
      capsHash: capsHash(caps),
    }),
  };
}

export async function json<T = Record<string, unknown>>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

/**
 * Waits until every write made so far is served by feeds. A feed only serves rows written by
 * transactions older than the oldest one still running anywhere in the Postgres cluster
 * (packages/core/src/feed.ts), and test files share one cluster, so a read right after a write can
 * miss rows while another file's transaction or a background job is open.
 */
export async function feedSettled(pool: {
  query: (sql: string, values?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>;
}): Promise<void> {
  const mark = (await pool.query("SELECT pg_current_xact_id()::text AS mark")).rows[0]!.mark;
  const deadline = Date.now() + 15_000;
  for (;;) {
    const r = await pool.query("SELECT pg_snapshot_xmin(pg_current_snapshot()) > $1::xid8 AS ok", [
      mark,
    ]);
    if (r.rows[0]!.ok === true) return;
    if (Date.now() > deadline) throw new Error("feeds did not settle within 15 s");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

/** A session's `participants`, each billed `headliner`: the session is named after them. */
export const headliners = (...ids: string[]) =>
  ids.map((participantId) => ({ participantId, billing: "headliner" as const }));
