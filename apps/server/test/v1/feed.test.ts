import { gunzipSync } from "node:zlib";
import {
  decodeCursor,
  encodeCursor,
  loadCore,
  seedFixtures,
  type SeedResult,
} from "@openodeon/core";
import {
  fixtureActivities,
  fixtureActivityEntries,
  fixtureParticipants,
  fixturePlaces,
  fixtureSessions,
  type SessionsFeed,
} from "@openodeon/schema";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { appClient, json, sliceServer, type SliceServer } from "./helpers.ts";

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

  it("follows the locale chain: fr-CA, fr, then the event default", async () => {
    const byId = (f: SessionsFeed) => Object.fromEntries(f.upserts.map((u) => [u.id, u]));
    const frCA = byId(await feed({ locale: "fr-CA" }));
    expect(frCA[fixtureSessions[0]!.id]!.title).toBe("Ouverture des portes");
    expect(frCA[fixtureSessions[3]!.id]!.title).toBe("Night Shift");
    const en = byId(await feed({ locale: "en" }));
    expect(en[fixtureSessions[0]!.id]!.title).toBe("Doors open");
    // A headliner's name only in French: the title still arrives, from another enabled locale.
    expect(en[fixtureSessions[2]!.id]!.title).toBe("Les Étoiles");
    // No locale: the event's default.
    expect(byId(await feed())[fixtureSessions[0]!.id]!.title).toBe("Doors open");
  });

  it("derives a session's title and picture from its activities, its headliners and its label", async () => {
    const byId = (f: SessionsFeed) => Object.fromEntries(f.upserts.map((u) => [u.id, u]));
    const [, talk, stars, , aurore, , , choir, closing, , , , billed] = fixtureSessions.map(
      (x) => x.id,
    );
    const fr = byId(await feed({ locale: "fr" }));
    // Its activity's title; without a picture of the activity, none.
    expect(fr[talk!]).toMatchObject({ title: "Les coulisses du festival" });
    expect(fr[talk!]).not.toHaveProperty("imageId");
    expect(fr[talk!]!.activityIds).toEqual([fixtureActivities[0]!.id]);
    // Its headliner's name and picture.
    expect(fr[stars!]).toMatchObject({
      title: "Les Étoiles",
      imageId: fixtureParticipants[0]!.imageId,
    });
    expect(fr[aurore!]!.title).toBe("Aurore");
    // The activity's title and picture, and the tags of the activity and of its entry.
    expect(fr[choir!]).toMatchObject({
      title: "Chœur de minuit",
      imageId: fixtureActivities[2]!.imageId,
      tagIds: [...fixtureActivities[2]!.tagIds!, ...fixtureActivityEntries[2]!.tagIds!],
    });
    // Its activity titles it, its label is beside it and its support act is listed.
    expect(fr[closing!]).toMatchObject({
      title: "Chœur de minuit",
      label: "Concert de clôture",
      imageId: fixtureActivities[2]!.imageId,
      participants: [{ participantId: fixtureParticipants[0]!.id, billing: "support" }],
    });
    // Named after its headliner, not its support act.
    expect(fr[billed!]!.title).toBe("Les Étoiles");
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

  it("pages with a limit and a cursor that only moves forward", async () => {
    const pages = await syncAll(undefined, 3);
    expect(pages.length).toBeGreaterThan(2);
    const ids = pages.flatMap((p) => p.upserts.map((u) => u.id));
    expect(new Set(ids).size).toBe(ids.length);
    const whole = await feed();
    expect(ids.length).toBe(whole.upserts.length);
    // Only the last page does not say `more`, and a page that holds exactly the rest is the last.
    expect(pages.map((p) => p.more)).toEqual(pages.map((_, i) => i < pages.length - 1));
    const records = whole.upserts.length + whole.tombstones.length;
    expect(whole.more).toBe(false);
    expect((await feed({ limit: records })).more).toBe(false);
    expect((await feed({ limit: records - 1 })).more).toBe(true);
    const cursors = pages.map((p) => BigInt(p.cursor));
    for (let i = 1; i < cursors.length; i++) expect(cursors[i]! >= cursors[i - 1]!).toBe(true);
    expect((await s.request(feedUrl({ limit: 0 }))).status).toBe(400);
    expect((await s.request(feedUrl({ limit: 5000 }))).status).toBe(400);
  });

  it("answers 304 to a matching If-None-Match, and gzips", async () => {
    const res = await s.request(feedUrl({ locale: "en" }));
    const etag = res.headers.get("etag")!;
    expect(etag).toMatch(/^W\/"/);
    expect(res.headers.get("cache-control")).toBe("public, no-cache");
    expect(res.headers.get("vary")).toContain("X-Odeon-Client");
    const again = await s.request(feedUrl({ locale: "en" }), {
      headers: { "if-none-match": etag },
    });
    expect(again.status).toBe(304);
    expect(again.headers.get("etag")).toBe(etag);
    const fr = await s.request(feedUrl({ locale: "fr" }), { headers: { "if-none-match": etag } });
    expect(fr.status).toBe(200);

    const gz = await s.request(feedUrl({ locale: "en" }), {
      headers: { "accept-encoding": "gzip" },
    });
    expect(gz.headers.get("content-encoding")).toBe("gzip");
    const body = JSON.parse(gunzipSync(Buffer.from(await gz.arrayBuffer())).toString("utf8"));
    expect(body.collection).toBe("sessions");
  });

  it("serves sessions without both times", async () => {
    const untimed = fixtureSessions.filter((x) => x.label && (!x.startsAt || !x.endsAt));
    expect(untimed.length).toBeGreaterThan(0);
    const current = await feed({}, appClient(1));
    for (const x of untimed) expect(current.upserts.some((u) => u.id === x.id)).toBe(true);
  });

  it("rejects bad input with codes", async () => {
    const code = async (url: string) =>
      (await json<{ error: { code: string } }>(await s.request(url))).error.code;
    expect(await code(feedUrl({ since: "abc" }))).toBe("invalid_cursor");
    expect(await code(feedUrl({ locale: "not a tag" }))).toBe("invalid_locale");
    expect(await code(`/v1/feeds/sessions?edition=${fixtureSessions[0]!.id}`)).toBe(
      "edition_not_found",
    );
    expect(await code("/v1/feeds/sessions?edition=nope")).toBe("edition_not_found");
    expect(await code("/v1/feeds/sessions")).toBe("invalid_query");
    expect(await code(`/v1/feeds/collections/nope?edition=${seed.editionId}`)).toBe(
      "feed_not_found",
    );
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

  it("never skips a row of an older transaction that takes its seq late", async () => {
    const start = (await feed()).cursor;
    // C holds the older transaction id, D the newer one; D's seq is lower, and C commits first.
    const c = await orgTx(s.pool, s.orgId);
    await c.query("SELECT pg_current_xact_id()");
    const d = await orgTx(s.pool, s.orgId);
    const rowD = (await d.query(insertSql, [s.orgId, seed.editionId, { en: "Newer D" }])).rows[0];
    const rowC = (await c.query(insertSql, [s.orgId, seed.editionId, { en: "Older C" }])).rows[0];
    await c.query("COMMIT");
    c.release();
    expect(BigInt(rowD.seq)).toBeLessThan(BigInt(rowC.seq));

    const during = await eventually(
      () => feed({ since: start }),
      (f) => f.upserts.some((u) => u.id === rowC.id),
    );
    expect(during.upserts.map((u) => u.id)).toContain(rowC.id);
    expect(during.upserts.map((u) => u.id)).not.toContain(rowD.id);

    await d.query("COMMIT");
    d.release();
    const after = await eventually(
      () => syncAll(during.cursor),
      (pages) => pages.flatMap((p) => p.upserts).length >= 1,
    );
    expect(after.flatMap((p) => p.upserts.map((u) => u.id))).toContain(rowD.id);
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

describe("translatable lists", () => {
  type Item = { id: string; links?: unknown; details?: unknown; data?: unknown };
  const item = async (name: string, id: string, locale: string) => {
    const url = `/v1/feeds/${name}?edition=${seed.editionId}&locale=${locale}`;
    const f = await eventually(
      async () => json<{ upserts: Item[] }>(await s.request(url)),
      (page) => page.upserts.some((u) => u.id === id),
    );
    return f.upserts.find((u) => u.id === id)!;
  };

  it("serves links and details as one whole list, along the locale chain", async () => {
    const stored = fixtureParticipants[0]!;
    const fr = await item("participants", stored.id, "fr-CA");
    expect(fr.details).toEqual(stored.details!.fr);
    // No French list: the default locale's.
    expect(fr.links).toEqual(stored.links!.en);
    const en = await item("participants", stored.id, "en");
    expect(en.details).toEqual(stored.details!.en);
    expect(en.links).toEqual(stored.links!.en);
    // A participant without them has neither key.
    const plain = await item("participants", fixtureParticipants[3]!.id, "fr");
    expect(plain).not.toHaveProperty("links");
    expect(plain).not.toHaveProperty("details");
  });

  it("does so in every feed that has them", async () => {
    const talk = fixtureActivities[1]!;
    expect((await item("activities", talk.id, "fr")).links).toEqual(talk.links!.en);
    const grounds = fixturePlaces[0]!;
    expect((await item("places", grounds.id, "fr")).links).toEqual(grounds.links!.en);
  });

  it("serves an activity's translatable credits as the locale's whole list", async () => {
    const choir = fixtureActivities[2]!;
    const credits = (choir.data as { credits: Record<string, unknown> }).credits;
    const data = async (locale: string) =>
      (await item("activities", choir.id, locale)).data as Record<string, unknown>;
    expect((await data("fr-CA")).credits).toEqual(credits.fr);
    expect(await data("en")).toEqual({ country: "France", credits: credits.en });
  });
});
