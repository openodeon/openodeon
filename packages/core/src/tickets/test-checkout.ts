/**
 * The test checkout of an edition, for staff with `tickets:write`: its address with the test key
 * (`test-key.ts`), and a new key that revokes every address given before.
 */
import type { Db, Tx } from "@openodeon/db";
import { uuid, type TestCheckout } from "@openodeon/schema";
import { sql } from "drizzle-orm";
import type { CallerContext } from "../access/context.ts";
import { ServiceError } from "../errors.ts";
import { assertProduct } from "../products/index.ts";
import { runRead, runWrite } from "../write/path.ts";
import { notifyDraft } from "../app/store-app.ts";
import { orderPages } from "./orders.ts";
import { testKey } from "./test-key.ts";

export interface TestCheckoutOptions {
  db: Db;
  /** The auth secret the key is derived from. */
  secret: string;
  site: { baseDomain: string | null; siteUrl: string | null };
}

interface EditionSettings {
  event_id: string;
  test_account_id: string | null;
  test_key_version: number;
}

/**
 * The live edition `editionId`'s ticket settings. 404 `not_found` for no such edition of the
 * organization; 409 `test_mode_unavailable` for one without ticket settings naming a test account.
 */
async function settingsOf(tx: Tx, editionId: string): Promise<EditionSettings> {
  if (!uuid.safeParse(editionId).success) throw new ServiceError("not_found", 404);
  const [r] = (
    await tx.execute(sql`SELECT e.event_id, s.test_account_id, s.test_key_version
      FROM editions e LEFT JOIN ticket_settings s ON s.edition_id = e.id AND s.deleted_at IS NULL
      WHERE e.id = ${editionId} AND e.deleted_at IS NULL`)
  ).rows as { event_id: string; test_account_id: string | null; test_key_version: number | null }[];
  if (!r) throw new ServiceError("not_found", 404);
  if (!r.test_account_id || r.test_key_version === null) {
    throw new ServiceError("test_mode_unavailable", 409);
  }
  return { ...r, test_key_version: r.test_key_version };
}

async function checkout(
  o: TestCheckoutOptions,
  tx: Tx,
  editionId: string,
  s: EditionSettings,
): Promise<TestCheckout> {
  const key = testKey(o.secret, editionId, s.test_key_version);
  const pages = await orderPages(tx, o.site, s.event_id);
  return { key, url: pages ? `${pages.checkout}?test=${key}` : null };
}

/** The edition's test checkout. Needs `tickets:write`. */
export function readTestCheckout(
  o: TestCheckoutOptions,
  ctx: CallerContext,
  editionId: string,
): Promise<TestCheckout> {
  return runRead(
    o.db,
    ctx,
    async (tx) => checkout(o, tx, editionId, await settingsOf(tx, editionId)),
    "tickets:write",
  );
}

/**
 * A new test key for the edition: every test checkout address given before stops making test
 * orders. Needs `tickets:write` and the event's `tickets` product. Audited.
 */
export function rotateTestKey(
  o: TestCheckoutOptions,
  ctx: CallerContext,
  editionId: string,
): Promise<TestCheckout> {
  return runWrite(o.db, ctx, "tickets:write", async (w) => {
    const s = await settingsOf(w.tx, editionId);
    await assertProduct(w.tx, s.event_id, "tickets");
    const [r] = (
      await w.tx.execute(sql`UPDATE ticket_settings SET test_key_version = test_key_version + 1,
          updated_at = now()
        WHERE edition_id = ${editionId} AND deleted_at IS NULL
        RETURNING test_key_version`)
    ).rows as { test_key_version: number }[];
    w.audit({ action: "tickets.test_key_rotate", entityType: "edition", entityId: editionId });
    // openodeon Go's drafts carry the key: they compile again.
    await notifyDraft(w.tx, s.event_id);
    return checkout(o, w.tx, editionId, { ...s, test_key_version: r!.test_key_version });
  });
}

/** What a draft app snapshot sells in test mode: see `testSales`. */
export interface TestSales {
  /** The edition's test key, which the checkout's address carries (`?test={key}`). */
  key: string;
  currency: string;
  /** The published sessions of the edition with sales of their own that have not ended. */
  sessions: string[];
}

/**
 * The test sale of an event's edition, for a draft app snapshot that openodeon Go opens with a
 * preview link made by staff with `tickets:write`: the test key, the currency and the sessions
 * that sell, whether or not sales are open. Null while the event lacks `tickets`, or the edition's
 * ticket settings name no test account.
 */
export async function testSales(
  tx: Tx,
  secret: string,
  eventId: string,
  editionId: string,
  now = new Date(),
): Promise<TestSales | null> {
  const [s] = (
    await tx.execute(sql`SELECT s.currency, s.test_account_id, s.test_key_version,
        (odeon_event_products(${eventId}) ->> 'tickets')::boolean AS tickets
      FROM ticket_settings s WHERE s.edition_id = ${editionId} AND s.deleted_at IS NULL`)
  ).rows as {
    currency: string;
    test_account_id: string | null;
    test_key_version: number;
    tickets: boolean | null;
  }[];
  if (!s?.tickets || !s.test_account_id) return null;
  const sessions = (
    await tx.execute(sql`SELECT st.session_id
      FROM session_tickets st JOIN sessions x ON x.id = st.session_id
      WHERE st.edition_id = ${editionId} AND st.deleted_at IS NULL AND x.deleted_at IS NULL
        AND x.status = 'published' AND (x.published_at IS NULL OR x.published_at <= now())
        AND x.cancelled_at IS NULL
        AND (coalesce(x.ends_at, x.starts_at) IS NULL
          OR coalesce(x.ends_at, x.starts_at) > ${now.toISOString()}::timestamptz)
      ORDER BY x.starts_at NULLS LAST, x.id`)
  ).rows as { session_id: string }[];
  return {
    key: testKey(secret, editionId, s.test_key_version),
    currency: s.currency,
    sessions: sessions.map((r) => r.session_id),
  };
}
