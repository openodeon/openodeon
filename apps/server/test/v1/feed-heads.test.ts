/**
 * Feed heads in the snapshot pointer, against Postgres: every feed's head is the cursor a read of
 * that feed to its end answers, in any locale; it moves with a change and with nothing else; it
 * never names a row a read cannot serve yet. That a pointer is never answered with heads older
 * than its request is feed-share.test.ts's.
 */
import { FEED_COLLECTIONS } from "@openodeon/schema";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { feedSettled, json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let eventId: string;
let edition: string;
let other: string;
const sessions: string[] = [];

interface Pointer {
  name: string;
  heads?: Record<string, string>;
}
interface Feed {
  cursor: string;
  upserts: { id: string }[];
  tombstones: { id: string }[];
}

const post = (path: string, body: unknown) =>
  s.request(path, { method: "POST", cookie: s.cookie, json: body });

const pointer = async (q = "") =>
  json<Pointer>(await s.request(`/v1/snapshots/current?event=${eventId}${q}`));

/** Reads a feed to its end, a few items a page, and answers the last cursor. */
async function readToEnd(feed: string, editionId: string, locale?: string, since?: string) {
  const path = feed.startsWith("collection:")
    ? `/v1/feeds/collections/${feed.slice("collection:".length)}`
    : `/v1/feeds/${feed}`;
  let cursor = since;
  let items = 0;
  for (;;) {
    const q = new URLSearchParams({ edition: editionId, limit: "2" });
    if (locale) q.set("locale", locale);
    if (cursor) q.set("since", cursor);
    const res = await s.request(`${path}?${q}`);
    expect(res.status).toBe(200);
    const page = await json<Feed>(res);
    cursor = page.cursor;
    const n = page.upserts.length + page.tombstones.length;
    items += n;
    if (n < 2) return { cursor, items };
  }
}

beforeAll(async () => {
  s = await sliceServer("heads-a");
  const ev = await post("/v1/events", {
    name: { en: "Heads" },
    slug: "heads-fest",
    perpetual: false,
    locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
  });
  expect(ev.status).toBe(201);
  eventId = (await json<{ id: string }>(ev)).id;
  const mk = async (name: string, startsOn: string, endsOn: string) => {
    const res = await post(`/v1/editions?event=${eventId}`, {
      timeZone: "Europe/Paris",
      name: { en: name },
      startsOn,
      endsOn,
    });
    expect(res.status).toBe(201);
    return (await json<{ id: string }>(res)).id;
  };
  // The first is the event's current edition: the one the pointer's snapshot reads.
  edition = await mk("2027", "2027-07-09", "2027-07-11");
  other = await mk("2028", "2028-07-09", "2028-07-11");
  for (const [editionId, n] of [
    [edition, 5],
    [other, 3],
  ] as const) {
    for (let i = 0; i < n; i++) {
      const res = await post("/v1/sessions", {
        editionId,
        label: { en: `Set ${i}`, fr: `Concert ${i}` },
        status: "published",
      });
      expect(res.status).toBe(201);
      if (editionId === edition) sessions.push((await json<{ id: string }>(res)).id);
    }
  }
  const tag = await post(`/v1/tags?event=${eventId}`, { kind: "genre", name: { en: "Jazz" } });
  expect(tag.status).toBe(201);
  const col = await post(`/v1/collections?event=${eventId}`, {
    key: "stalls",
    name: { en: "Stalls" },
    jsonSchema: { type: "object", properties: { name: { type: "string" } } },
  });
  expect(col.status).toBe(201);
  await feedSettled(s.pool);
});

afterAll(async () => {
  await s?.close();
});

describe("the pointer's feed heads", () => {
  it("name every feed, and each is the cursor a read to the end answers, in any locale", async () => {
    const { heads } = await pointer();
    expect(heads).toBeDefined();
    expect(Object.keys(heads!).sort()).toEqual([...FEED_COLLECTIONS, "collection:stalls"].sort());
    for (const feed of Object.keys(heads!)) {
      const en = await readToEnd(feed, edition);
      expect(heads![feed], feed).toBe(en.cursor);
      expect((await readToEnd(feed, edition, "fr")).cursor, `${feed} fr`).toBe(en.cursor);
    }
    // The sessions of the other edition do not move this one's head.
    expect((await readToEnd("sessions", edition)).items).toBe(5);
    expect((await readToEnd("sessions", other)).cursor).not.toBe(heads!.sessions);
  });

  it("are the same for every locale and absent from a web pointer", async () => {
    const en = await pointer("&locale=en");
    expect((await pointer("&locale=fr")).heads).toEqual(en.heads);
    const web = await s.request(`/v1/snapshots/current?event=${eventId}&surface=web`);
    if (web.status === 200) expect((await json<Pointer>(web)).heads).toBeUndefined();
  });

  it("move with a change of the feed and with nothing else", async () => {
    const before = (await pointer()).heads!;
    const res = await s.request(`/v1/sessions/${sessions[0]}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { label: { en: "Moved", fr: "Deplace" } },
    });
    expect(res.status).toBe(200);
    await feedSettled(s.pool);
    const after = (await pointer()).heads!;
    for (const feed of Object.keys(before)) {
      if (feed === "sessions") continue;
      expect(after[feed], feed).toBe(before[feed]);
    }
    expect(after.sessions).not.toBe(before.sessions);
    // An app at the old head reads one item and ends at the new one.
    const delta = await readToEnd("sessions", edition, undefined, before.sessions);
    expect(delta.items).toBe(1);
    expect(delta.cursor).toBe(after.sessions);
  });

  it("never name a row a feed read cannot serve yet", async () => {
    const older = new pg.Client({ connectionString: s.ownerUrl });
    await older.connect();
    const before = (await pointer()).heads!;
    try {
      // A transaction older than the write holds the horizon back.
      await older.query("BEGIN");
      await older.query("SELECT pg_current_xact_id()");
      const res = await s.request(`/v1/sessions/${sessions[1]}`, {
        method: "PATCH",
        cookie: s.cookie,
        json: { label: { en: "Behind", fr: "Derriere" } },
      });
      expect(res.status).toBe(200);
      const held = (await pointer()).heads!;
      expect(held.sessions).toBe(before.sessions);
      expect((await readToEnd("sessions", edition, undefined, before.sessions)).items).toBe(0);
      await older.query("COMMIT");
    } finally {
      await older.end();
    }
    await feedSettled(s.pool);
    const after = (await pointer()).heads!;
    expect(after.sessions).not.toBe(before.sessions);
    expect((await readToEnd("sessions", edition, undefined, before.sessions)).cursor).toBe(
      after.sessions,
    );
  });
});
