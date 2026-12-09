/**
 * What every feed serves, row for row: the whole response of each feed over the fixtures, in two
 * locales, as serialized (field names and the order of keys included), then the same after an
 * item of each feed stopped being public. The expected responses are the files of
 * `__snapshots__/feed-rows`. Times, cursors and ids made by the run are replaced by names; the
 * order of records, which is the order of their positions, is kept.
 */
import { seedFixtures, type SeedResult } from "@openodeon/core";
import {
  fixtureActivityEntries,
  fixtureArticles,
  fixtureCategories,
  fixtureCollection,
  fixtureCollectionItems,
  fixtureFaqs,
  fixtureForm,
  fixtureLineup,
  fixtureMapFeatures,
  fixturePartnerEntries,
  fixturePlaceEntries,
  fixturePromoEntries,
  fixtureSessions,
} from "@openodeon/schema";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { BASE_URL, localFiles } from "../helpers.ts";
import { feedSettled, json, sliceServer, type SliceServer } from "./helpers.ts";

/** Every feed, by its path under `/v1/feeds`. Written out: the names are part of what is pinned. */
const FEEDS = [
  "sessions",
  "participants",
  "activities",
  "activity-types",
  "places",
  "categories",
  "seasons",
  "tags",
  "partners",
  "articles",
  "faqs",
  "pages",
  "media",
  "forms",
  "promos",
  "maps",
  "map-features",
  "collections",
  `collections/${fixtureCollection.key}`,
] as const;

let s: SliceServer;
let seed: SeedResult;
/** The venue's edition: only a venue has seasons. */
let venueEdition: string;
/** Ids the run made, by the name the expected files give them. */
const made = new Map<string, string>();

async function created(path: string, body: unknown, name: string) {
  const res = await s.request(path, { method: "POST", cookie: s.cookie, json: body });
  expect(res.status, await res.clone().text()).toBe(201);
  const doc = await json<{ id: string; resolvedEditionId?: string }>(res);
  made.set(doc.id, name);
  return doc;
}

beforeAll(async () => {
  s = await sliceServer("feed-rows-org", localFiles(), { media: { baseUrl: BASE_URL } });
  seed = await seedFixtures(s.db, s.orgId);
  // The fixture articles are scheduled by dates of their own: one is public from here on, the
  // other never, whatever the day the test runs.
  for (const [article, publishedAt] of [
    [fixtureArticles[0]!, "2026-01-01T00:00:00Z"],
    [fixtureArticles[1]!, "2999-01-01T00:00:00Z"],
  ] as const) {
    const res = await s.request(`/v1/articles/${article.id}`, {
      method: "PATCH",
      cookie: s.cookie,
      json: { status: "published", publishedAt },
    });
    expect(res.status, await res.clone().text()).toBe(200);
  }
  const { id: _id, schemaVersion: _v, ...form } = fixtureForm;
  await created(`/v1/forms?event=${seed.eventId}`, { ...form, status: "published" }, "form");
  await created(`/v1/tags?event=${seed.eventId}`, { name: { en: "Spare" }, kind: "spare" }, "tag");
  const venue = await created(
    "/v1/events",
    {
      name: { en: "The Hall" },
      slug: "feed-rows-hall",
      perpetual: true,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
      edition: { timeZone: "Europe/Paris", dayStartsAt: "06:00" },
    },
    "venue",
  );
  venueEdition = venue.resolvedEditionId!;
  await created(
    `/v1/seasons?event=${venue.id}`,
    { name: { en: "2026/27", fr: "Saison 2026/27" }, startsOn: "2026-09-01", endsOn: "2027-06-30" },
    "season-1",
  );
  await created(
    `/v1/seasons?event=${venue.id}`,
    { name: { en: "Summer" }, startsOn: "2027-07-01", endsOn: "2027-08-31" },
    "season-2",
  );
});
afterAll(() => s?.close());

const editionOf = (feed: string) => (feed === "seasons" ? venueEdition : seed.editionId);

async function read(feed: string, q: Record<string, string | undefined> = {}) {
  await feedSettled(s.pool);
  const p = new URLSearchParams({ edition: editionOf(feed) });
  for (const [k, v] of Object.entries(q)) if (v !== undefined) p.set(k, v);
  const res = await s.request(`/v1/feeds/${feed}?${p}`);
  expect(res.status, `${feed}: ${await res.clone().text()}`).toBe(200);
  return res.text();
}

type Page = {
  cursor: string;
  more: boolean;
  upserts: { id: string }[];
  tombstones: { id: string }[];
};

/** A response as text, keys in the order served, without what differs from one run to the next. */
function pinned(text: string): string {
  let out = text
    .replace(/"(updatedAt|deletedAt)":"[^"]*"/g, '"$1":"<time>"')
    .replace(/"cursor":"[^"]*"/, '"cursor":"<cursor>"')
    // A map's styles are named by the hash of what the run built.
    .replace(/"(web|app)":"[0-9a-f]{64}"/g, '"$1":"<style>"')
    // A media file's address ends with a signature of the run's key.
    .replace(/(\/v1\/media-files\/[^/"]+\/[^/"]+\/)[^/"]+/g, "$1<signature>")
    .replaceAll(s.orgId, "<org>");
  for (const [id, name] of made) out = out.replaceAll(id, `<${name}>`);
  return `${JSON.stringify(JSON.parse(out), null, 2)}\n`;
}

const file = (feed: string, what: string) =>
  `./__snapshots__/feed-rows/${feed.replace("/", "-")}.${what}.snap`;

describe("every feed, row for row", () => {
  const cursors = new Map<string, string>();

  it.each(FEEDS)("%s: a first sync in fr and in en", async (feed) => {
    const fr = await read(feed, { locale: "fr" });
    await expect(pinned(fr)).toMatchFileSnapshot(file(feed, "fr"));
    const en = await read(feed, { locale: "en" });
    await expect(pinned(en)).toMatchFileSnapshot(file(feed, "en"));
    // The cursor is the data's, whatever the locale, and a read from it brings nothing.
    const page = JSON.parse(fr) as Page;
    expect((JSON.parse(en) as Page).cursor).toBe(page.cursor);
    expect(page.more).toBe(false);
    cursors.set(feed, page.cursor);
    const after = JSON.parse(await read(feed, { since: page.cursor })) as Page;
    expect(after).toMatchObject({ cursor: page.cursor, upserts: [], tombstones: [], more: false });
  });

  it.each(FEEDS)("%s: pages of two hold the same records in the same order", async (feed) => {
    const whole = JSON.parse(await read(feed, { locale: "fr" })) as Page;
    const records = (p: Page) => [...p.upserts, ...p.tombstones];
    const paged: unknown[] = [];
    let since: string | undefined;
    for (;;) {
      const page = JSON.parse(await read(feed, { locale: "fr", limit: "2", since })) as Page;
      expect(records(page).length).toBeLessThanOrEqual(2);
      paged.push(...page.upserts);
      if (since !== undefined) expect(BigInt(page.cursor) >= BigInt(since)).toBe(true);
      since = page.cursor;
      if (!page.more) break;
    }
    expect(paged).toEqual(whole.upserts);
    expect(since).toBe(whole.cursor);
  });

  it("serves what stopped being public as tombstones, after a cursor and on a first sync", async () => {
    for (const feed of FEEDS) {
      if (!cursors.has(feed)) cursors.set(feed, (JSON.parse(await read(feed)) as Page).cursor);
    }
    const call = async (method: string, path: string, body?: unknown) => {
      const res = await s.request(path, {
        method,
        cookie: s.cookie,
        ...(body === undefined ? {} : { json: body }),
      });
      expect(res.status, `${method} ${path}: ${await res.clone().text()}`).toBeLessThan(300);
    };
    const spare = [...made].find(([, name]) => name === "tag")![0];
    const form = [...made].find(([, name]) => name === "form")![0];
    const season = [...made].find(([, name]) => name === "season-2")![0];
    // One change at a time, so the positions they take are in this order.
    await call("DELETE", `/v1/sessions/${fixtureSessions[0]!.id}`);
    await call("DELETE", `/v1/lineup-entries/${fixtureLineup.at(-1)!.id}`);
    await call("PATCH", `/v1/activity-entries/${fixtureActivityEntries[0]!.id}`, {
      status: "draft",
    });
    await call("PATCH", `/v1/place-entries/${fixturePlaceEntries[0]!.id}`, { status: "draft" });
    await call("DELETE", `/v1/partner-entries/${fixturePartnerEntries.at(-1)!.id}`);
    await call("DELETE", `/v1/promo-entries/${fixturePromoEntries.at(-1)!.id}`);
    await call("DELETE", `/v1/articles/${fixtureArticles[0]!.id}`);
    await call("DELETE", `/v1/faqs/${fixtureFaqs.at(-1)!.id}`);
    await call("DELETE", `/v1/tags/${spare}`);
    await call("PATCH", `/v1/categories/${fixtureCategories.at(-1)!.id}`, {
      name: { en: "Renamed", fr: "Renommée" },
    });
    await call("POST", `/v1/forms/${form}/unpublish`);
    await call("DELETE", `/v1/seasons/${season}`);
    await call("DELETE", `/v1/map-features/${fixtureMapFeatures.at(-1)!.id}`);
    await call("DELETE", `/v1/collection-items/${fixtureCollectionItems.at(-1)!.id}`);

    for (const feed of FEEDS) {
      const delta = await read(feed, { locale: "fr", since: cursors.get(feed)! });
      await expect(pinned(delta), feed).toMatchFileSnapshot(file(feed, "delta"));
      const first = await read(feed, { locale: "fr" });
      await expect(pinned(first), feed).toMatchFileSnapshot(file(feed, "after"));
      expect((JSON.parse(first) as Page).cursor, feed).toBe((JSON.parse(delta) as Page).cursor);
    }
  });
});
