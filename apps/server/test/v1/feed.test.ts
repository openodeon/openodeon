import {
  decodeCursor,
  encodeCursor,
  loadCore,
  seedFixtures,
  type SeedResult,
} from "@openodeon/core";
import { fixtureSessions, type SessionsFeed } from "@openodeon/schema";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let seed: SeedResult;
const core = loadCore();

beforeAll(async () => {
  s = await sliceServer();
  seed = await seedFixtures(s.db, s.orgId);
  await eventually(
    () => feed(),
    (f) => f.upserts.length === seed.sessions,
  );
});
afterAll(() => s?.close());

/**
 * A committed write is served once every transaction that started before it has ended, on the
 * whole cluster (other test files run in parallel), so tests wait for what they expect.
 */
async function eventually<T>(get: () => Promise<T>, ok: (t: T) => boolean, ms = 10_000) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await get();
    if (ok(v) || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
}

const feedUrl = (q: Record<string, string | number | undefined>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries({ edition: seed.editionId, ...q })) {
    if (v !== undefined) p.set(k, String(v));
  }
  return `/v1/feeds/sessions?${p}`;
};

async function feed(q: Record<string, string | number | undefined> = {}, headers = {}) {
  const res = await s.request(feedUrl(q), { headers });
  expect(res.status, await res.clone().text()).toBe(200);
  return json<SessionsFeed>(res);
}

/** Follows the cursor while a page says `more`. */
async function syncAll(since: string | undefined, limit = 1000, locale = "en") {
  const pages: SessionsFeed[] = [];
  let cursor = since;
  for (;;) {
    const page = await feed({ since: cursor, limit, locale });
    pages.push(page);
    cursor = page.cursor;
    if (!page.more) return pages;
  }
}

const apply = (state: string, pages: SessionsFeed[]) =>
  pages.reduce((st, p) => core.applyFeed(st, JSON.stringify(p)), state);

type State = { collections: { sessions?: { cursor?: string; items: Record<string, unknown> } } };
const items = (state: string) => (JSON.parse(state) as State).collections.sessions?.items ?? {};

/** A transaction as the app role, scoped to the organization. */
async function orgTx(pool: pg.Pool, orgId: string) {
  const c = await pool.connect();
  await c.query("BEGIN");
  await c.query("SELECT set_config('odeon.org_id', $1, true)", [orgId]);
  return c;
}

const insertSql = `INSERT INTO sessions (org_id, event_id, edition_id, label, starts_at, ends_at, position, status, schema_version)
  VALUES ($1, (SELECT event_id FROM editions WHERE id = $2), $2, $3, '2027-07-10T08:00:00Z', '2027-07-10T09:00:00Z', 0, 'published', 1)
  RETURNING id, seq::text AS seq`;

describe("sessions feed", () => {
  it("first sync: every live session, flattened, each with updatedAt", async () => {
    const f = await feed({ locale: "fr" });
    expect(f).toMatchObject({ proto: 1, collection: "sessions", tombstones: [] });
    expect(f.upserts).toHaveLength(seed.sessions);
    for (const u of f.upserts) expect(u.updatedAt).toMatch(/^\d{4}-.*Z$/);
    const doors = f.upserts.find((u) => u.id === fixtureSessions[0]!.id)!;
    expect(doors.title).toBe("Ouverture des portes");
    expect(f.cursor).toMatch(/^[1-9][0-9]*$/);
  });

  it("serves deltas and tombstones after a cursor", async () => {
    const start = (await feed()).cursor;
    expect(await feed({ since: start })).toMatchObject({ upserts: [], tombstones: [] });

    const target = fixtureSessions[1]!.id;
    await s.request(`/v1/sessions/${target}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { label: { en: "Behind the scenes", fr: "Les coulisses" } },
    });
    const gone = fixtureSessions[9]!.id;
    await s.request(`/v1/sessions/${gone}`, { method: "DELETE", cookie: s.cookie });

    const delta = await eventually(
      () => feed({ since: start, locale: "fr" }),
      (f) => f.upserts.length + f.tombstones.length === 2,
    );
    // A label beside the activity's title.
    expect(delta.upserts.map((u) => [u.id, u.title, u.label])).toEqual([
      [target, "Les coulisses du festival", "Les coulisses"],
    ]);
    expect(delta.tombstones).toEqual([{ id: gone, deletedAt: expect.stringMatching(/Z$/) }]);
    expect(BigInt(delta.cursor) > BigInt(start)).toBe(true);
    // First and resumed syncs both carry the tombstone, so a client retrying a cursorless
    // request across the delete never brings the session back.
    const first = await feed();
    expect(first.upserts.map((u) => u.id)).not.toContain(gone);
    expect(first.tombstones.map((t) => t.id)).toContain(gone);
    expect((await feed({ since: "0" })).tombstones.map((t) => t.id)).toContain(gone);
  });

  it("never skips a row committed after a higher sequence value was served", async () => {
    const start = (await feed()).cursor;
    // A takes its seq first but commits last.
    const a = await orgTx(s.pool, s.orgId);
    const rowA = (await a.query(insertSql, [s.orgId, seed.editionId, { en: "Late A" }])).rows[0];
    const b = await orgTx(s.pool, s.orgId);
    const rowB = (await b.query(insertSql, [s.orgId, seed.editionId, { en: "Early B" }])).rows[0];
    await b.query("COMMIT");
    b.release();
    expect(BigInt(rowA.seq)).toBeLessThan(BigInt(rowB.seq));

    // While A is open, B is committed but not served: A's transaction is still running.
    const during = await feed({ since: start });
    expect(during.upserts.map((u) => u.id)).not.toContain(rowB.id);

    await a.query("COMMIT");
    a.release();
    const after = await eventually(
      () => syncAll(during.cursor),
      (pages) => pages.flatMap((p) => p.upserts).length >= 2,
    );
    const ids = after.flatMap((p) => p.upserts.map((u) => u.id));
    expect(ids).toEqual(expect.arrayContaining([rowA.id, rowB.id]));
  });

  it("applied with the Rust applyFeed, deltas converge to a fresh full sync", async () => {
    let state = apply("", await syncAll(undefined, 4));
    const before = await syncAll(JSON.parse(state).collections.sessions.cursor, 4);
    state = apply(state, before);

    // A burst of changes: edits, a delete, a new session, an edit of the new one.
    const ids = fixtureSessions.map((x) => x.id);
    await s.request(`/v1/sessions/${ids[4]}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { minimumAge: 12 },
    });
    await s.request(`/v1/sessions/${ids[5]}`, { method: "DELETE", cookie: s.cookie });
    const created = await json<{ id: string }>(
      await s.request("/v1/sessions", {
        method: "POST",
        cookie: s.cookie,
        json: {
          editionId: seed.editionId,
          label: { en: "Encore" },
          status: "published",
          startsAt: "2027-07-11T20:00:00Z",
          endsAt: "2027-07-11T20:30:00Z",
        },
      }),
    );
    await s.request(`/v1/sessions/${created.id}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { label: { en: "Encore!" } },
    });

    const cursor = (JSON.parse(state) as State).collections.sessions!.cursor;
    const delta = await eventually(
      () => syncAll(cursor, 2),
      (pages) =>
        pages.some((p) => p.tombstones.length) &&
        pages.some((p) => p.upserts.some((u) => u.title === "Encore!")),
    );
    state = apply(state, delta);
    // Retries and late, out-of-order deliveries change nothing.
    state = apply(state, [...delta].reverse());
    state = apply(state, before);

    const fresh = apply("", await syncAll(undefined, 1000));
    expect(items(state)).toEqual(items(fresh));
    expect(Object.keys(items(state))).not.toContain(ids[5]);
    expect((items(state)[created.id] as { title: string }).title).toBe("Encore!");
  });

  it("after a restore into another cluster, a rebase serves every row and old cursors resync", async () => {
    const byLengthThenBytes = (x: string, y: string) =>
      x.length - y.length || (x < y ? -1 : x > y ? 1 : 0);
    const owner = new pg.Client({ connectionString: s.ownerUrl });
    await owner.connect();
    try {
      // An app synced against the old cluster, whose transaction ids were far ahead of this one's.
      const first = await syncAll(undefined, 1000);
      expect(first[0]).toMatchObject({ epoch: 0, full: true });
      let state = apply("", first);
      const live = Object.keys(items(state)).length;
      const ahead = BigInt((await owner.query("SELECT pg_current_xact_id()::text AS x")).rows[0].x);
      const oldCursor = encodeCursor({ epoch: 0n, xid: ahead + 2_000_000_000n, seq: 10n ** 12n });
      state = JSON.stringify({
        ...JSON.parse(state),
        collections: { sessions: { ...JSON.parse(state).collections.sessions, cursor: oldCursor } },
      });

      // What pg_restore leaves: rows carrying the old cluster's transaction ids.
      await owner.query(`BEGIN;
        ALTER TABLE sessions DISABLE TRIGGER sessions_touch;
        UPDATE sessions SET xid = (pg_current_xact_id()::text::numeric + 1000000000)::text::xid8;
        ALTER TABLE sessions ENABLE TRIGGER sessions_touch;
        COMMIT`);
      expect((await feed()).upserts).toHaveLength(0);

      await owner.query("SELECT odeon_feed_rebase()");
      expect((await feed()).upserts).toHaveLength(live);

      // The old cursor is answered from the start, tombstones included, in the new epoch.
      const resync = await syncAll(oldCursor, 4);
      const tombstones = resync.flatMap((p) => p.tombstones.map((t) => t.id));
      expect(tombstones).toContain(fixtureSessions[9]!.id);
      expect(resync.flatMap((p) => p.upserts)).toHaveLength(live);
      const newCursor = resync.at(-1)!.cursor;
      expect(decodeCursor(newCursor)!.epoch).toBeGreaterThan(0n);
      // The response states its epoch and that it reads from the start; later pages resume.
      expect(resync[0]!.full).toBe(true);
      expect(resync.slice(1).every((p) => !p.full)).toBe(true);
      expect(resync.every((p) => BigInt(p.epoch) === decodeCursor(newCursor)!.epoch)).toBe(true);
      expect([newCursor, oldCursor].sort(byLengthThenBytes)).toEqual([oldCursor, newCursor]);
      state = apply(state, resync);
      expect((JSON.parse(state) as State).collections.sessions!.cursor).toBe(newCursor);

      // Writes after the rebase reach the app through its new cursor.
      const ids = fixtureSessions.map((x) => x.id);
      // A session named by its label alone.
      await s.request(`/v1/sessions/${ids[0]}`, {
        method: "PATCH",
        cookie: s.cookie,
        json: { label: { en: "After the restore" } },
      });
      await s.request(`/v1/sessions/${ids[3]}`, { method: "DELETE", cookie: s.cookie });
      const delta = await eventually(
        () => syncAll(newCursor, 2),
        (pages) =>
          pages.some((p) => p.tombstones.some((t) => t.id === ids[3])) &&
          pages.some((p) => p.upserts.some((u) => u.title === "After the restore")),
      );
      state = apply(state, delta);

      const fresh = apply("", await syncAll(undefined, 1000));
      expect(items(state)).toEqual(items(fresh));
      expect((items(state)[ids[0]!] as { title: string }).title).toBe("After the restore");
      expect(Object.keys(items(state))).not.toContain(ids[3]);
    } finally {
      await owner.end();
    }
  });
});
