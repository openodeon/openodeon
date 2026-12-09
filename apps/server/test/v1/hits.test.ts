/**
 * The website's hits: `POST /v1/hits` adds a hit to the event's web counters, counts the
 * day's visitors by a salted hash and never stores the address or the user agent, keeps 200
 * referrers a day and counts the rest as `other`, drops bots and hits of a site that does not
 * measure; counts each page view by its path and locale, keeping 1,000 paths a day; counts each
 * new daily visitor once by country, device, browser and operating system; keeps 2,000 ids of a
 * metric and kind a day; adds hits up in memory and writes them on a flush, so that several
 * processes sum, a visitor still counts once and no cap is passed; `insights.cleanup` deletes the hashes of every
 * day before yesterday.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  createCountryLookup,
  createHitService,
  createWindowLimiter,
  HIT_ADDRESS_LIMIT,
  HIT_IDS_MAX,
  HIT_PATHS_MAX,
  HIT_REFERRERS_MAX,
  isBotAgent,
  referrerRefId,
  ServiceError,
  statDayAt,
} from "@openodeon/core";
import { createDb } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { insightsCleanupTask } from "../../src/jobs/tasks/insights.ts";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let owner: pg.Pool;
let eventId: string;
let pageId: string;
let participantId: string;
let partnerId: string;
const ZONE = "Europe/Paris";
const BROWSER = "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0";

const ok = async (method: string, path: string, body?: unknown) => {
  const res = await s.request(path, { method, cookie: s.cookie, json: body });
  expect(res.status, await res.clone().text()).toBeLessThan(300);
  return json<{ id: string }>(res);
};
const hit = (
  body: Record<string, unknown>,
  headers: Record<string, string> = {},
  event: string = eventId,
) =>
  s.request(`/v1/hits?event=${event}`, {
    method: "POST",
    json: { v: 1, ...body },
    headers: { "user-agent": BROWSER, "x-forwarded-for": "203.0.113.7", ...headers },
  });
const pageView = (extra: Record<string, unknown> = {}, headers: Record<string, string> = {}) =>
  hit({ m: "page_view", k: "page", id: pageId, ...extra }, headers);

const today = () => statDayAt(ZONE);
/** The counters by local day of `ZONE`, as the insights read sums their UTC hours. */
const DAYS = `(SELECT event_id, surface, (hour AT TIME ZONE '${ZONE}')::date AS day, metric, kind,
  ref_id, sum(count) AS count, sum(daily_uniques) AS daily_uniques
  FROM stat_hours GROUP BY 1, 2, 3, 4, 5, 6) d`;
/** Waits for the server's own hit service to write what it took (about once a second). */
const written = <T>(read: () => Promise<T>, expected: T) =>
  expect.poll(read, { timeout: 10_000, interval: 100 }).toEqual(expected);
async function counts(metric: string, kind = "", refId = "") {
  const r = await owner.query(
    `SELECT count::int, daily_uniques::int FROM ${DAYS} WHERE event_id = $1 AND surface = 'web'
      AND day = $2 AND metric = $3 AND kind = $4 AND ref_id = $5`,
    [eventId, today(), metric, kind, refId],
  );
  return r.rows[0] ?? { count: 0, daily_uniques: 0 };
}
const referrers = async () =>
  (
    await owner.query(
      `SELECT kind, ref_id, count::int FROM ${DAYS} WHERE event_id = $1 AND surface = 'web'
        AND metric = 'referrer' ORDER BY kind, ref_id`,
      [eventId],
    )
  ).rows;

beforeAll(async () => {
  s = await sliceServer("hits-org");
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  eventId = (
    await ok("POST", "/v1/events", {
      name: { en: "Fest" },
      slug: "hits-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en"] },
    })
  ).id;
  await ok("POST", `/v1/editions?event=${eventId}`, {
    timeZone: ZONE,
    name: { en: "2026" },
    startsOn: "2026-07-03",
    endsOn: "2026-07-05",
  });
  participantId = (
    await ok("POST", `/v1/participants?event=${eventId}`, { kind: "person", name: { en: "Nina" } })
  ).id;
  partnerId = (await ok("POST", `/v1/partners?event=${eventId}`, { name: { en: "Acme" } })).id;
  pageId = (
    await ok("POST", `/v1/pages?event=${eventId}`, {
      slug: { en: "home" },
      title: { en: "Home" },
      status: "published",
    })
  ).id;
  await ok("PATCH", `/v1/site?event=${eventId}`, { title: { en: "Fest" }, homePageId: pageId });
  await ok("POST", `/v1/site/publish?event=${eventId}`, {});
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("a page view", () => {
  it("counts the page, the whole site, the entity and the day's visitor once", async () => {
    expect((await pageView({ view: { k: "participant", id: participantId } })).status).toBe(204);
    expect((await pageView()).status).toBe(204);
    // Another browser at the same address is another visitor.
    expect((await pageView({}, { "user-agent": `${BROWSER} Other` })).status).toBe(204);
    await written(() => counts("page_view"), { count: 3, daily_uniques: 2 });
    expect(await counts("page_view", "page", pageId)).toEqual({ count: 3, daily_uniques: 0 });
    expect(await counts("view", "participant", participantId)).toEqual({
      count: 1,
      daily_uniques: 0,
    });
    const hours = await owner.query(
      `SELECT count::int FROM stat_hours WHERE event_id = $1 AND surface = 'web'
        AND metric = 'page_view' AND kind = ''`,
      [eventId],
    );
    expect(hours.rows).toEqual([{ count: 3 }]);
    // Hashes only: nothing of the address or the user agent is stored.
    const visitors = await owner.query("SELECT day::text, hash FROM stat_visitors");
    expect(visitors.rows).toHaveLength(2);
    for (const v of visitors.rows) {
      expect(v.day).toBe(today());
      expect(v.hash).toMatch(/^[0-9a-f]{64}$/);
    }
    const dump = JSON.stringify(
      (await owner.query("SELECT * FROM stat_hours")).rows.concat(visitors.rows),
    );
    expect(dump).not.toContain("203.0.113");
    expect(dump).not.toContain("Firefox");
  });

  it("counts a visitor again on another day, under another salt", async () => {
    let now = new Date("2026-07-03T10:00:00Z");
    const hits = createHitService(s.db, { secretsKey: "k".repeat(32), now: () => now });
    const visitor = { address: "198.51.100.9", userAgent: BROWSER };
    const view = { v: 1 as const, m: "page_view" as const, k: "page" as const };
    await hits.record(eventId, { ...view, id: pageId }, visitor);
    await hits.record(eventId, { ...view, id: pageId }, visitor);
    now = new Date("2026-07-04T10:00:00Z");
    await hits.record(eventId, { ...view, id: pageId }, visitor);
    await hits.flush();
    const days = await owner.query(
      `SELECT day::text, count::int, daily_uniques::int FROM ${DAYS} WHERE event_id = $1
        AND surface = 'web' AND metric = 'page_view' AND kind = '' AND day < '2026-07-05'
        ORDER BY day`,
      [eventId],
    );
    expect(days.rows).toEqual([
      { day: "2026-07-03", count: 2, daily_uniques: 1 },
      { day: "2026-07-04", count: 1, daily_uniques: 1 },
    ]);
    const hashes = await owner.query(
      "SELECT hash FROM stat_visitors WHERE day IN ('2026-07-03', '2026-07-04')",
    );
    expect(new Set(hashes.rows.map((r) => r.hash)).size).toBe(2);
  });

  it("is dropped when the user agent names a bot, or there is none", async () => {
    const before = await counts("page_view");
    for (const ua of [
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko; compatible; bingbot/2.0)",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 HeadlessChrome/120.0 Safari/537.36",
      "curl/8.4.0",
    ]) {
      expect((await pageView({}, { "user-agent": ua })).status, ua).toBe(204);
    }
    // A browser's page view after them is the only one written.
    expect((await pageView()).status).toBe(204);
    await written(() => counts("page_view").then((c) => c.count), before.count + 1);
    expect(isBotAgent("")).toBe(true);
    expect(isBotAgent(null)).toBe(true);
    // A phone whose maker's name ends in "bot" is a browser.
    expect(isBotAgent("Mozilla/5.0 (Linux; Android 9; CUBOT X19) Chrome/120.0 Mobile")).toBe(false);
  });
});

describe("other hits", () => {
  it("count impressions, clicks, ticket clicks and map opens", async () => {
    for (const body of [
      { m: "impression", k: "partner", id: partnerId },
      { m: "click", k: "partner", id: partnerId },
      { m: "ticket_click" },
      { m: "map_open" },
    ]) {
      expect((await hit(body)).status, body.m).toBe(204);
    }
    await written(async () => (await counts("map_open")).count, 1);
    expect((await counts("impression", "partner", partnerId)).count).toBe(1);
    expect((await counts("click", "partner", partnerId)).count).toBe(1);
    expect((await counts("ticket_click")).count).toBe(1);
    expect((await counts("map_open")).count).toBe(1);
  });

  it("count a promo by its id and by its slot", async () => {
    const promo = "9b0a0000-0000-4000-8000-0000000000aa";
    for (const body of [
      { m: "impression", k: "promo", id: promo },
      { m: "impression", k: "promo_slot", id: `${promo}:lineup` },
      { m: "click", k: "promo", id: promo },
      { m: "click", k: "promo_slot", id: `${promo}:lineup` },
    ]) {
      expect((await hit(body)).status, JSON.stringify(body)).toBe(204);
    }
    await written(async () => (await counts("click", "promo_slot", `${promo}:lineup`)).count, 1);
    expect((await counts("impression", "promo", promo)).count).toBe(1);
    expect((await counts("impression", "promo_slot", `${promo}:lineup`)).count).toBe(1);
    expect((await counts("click", "promo", promo)).count).toBe(1);
    // The slots of the apps' own screens fit the vocabulary as every slot does.
    for (const slot of ["search", "favorites", "more"]) {
      for (const m of ["impression", "click"]) {
        const res = await hit({ m, k: "promo_slot", id: `${promo}:${slot}` });
        expect(res.status, `${m} ${slot}`).toBe(204);
      }
    }
    await written(async () => (await counts("click", "promo_slot", `${promo}:more`)).count, 1);
    expect((await counts("impression", "promo_slot", `${promo}:search`)).count).toBe(1);
    expect((await counts("impression", "promo_slot", `${promo}:favorites`)).count).toBe(1);
    for (const id of [promo, `${promo}:banner`, `${promo.toUpperCase()}:lineup`, "x:lineup"]) {
      const res = await hit({ m: "impression", k: "promo_slot", id });
      expect(res.status, id).toBe(400);
      expect(await res.json()).toEqual({ error: { code: "invalid_body", field: "id" } });
    }
    const colon = await hit({ m: "impression", k: "promo", id: `${promo}:lineup` });
    expect(await colon.json()).toEqual({ error: { code: "invalid_body", field: "id" } });
  });

  it("are refused when they do not fit the web's vocabulary", async () => {
    for (const [body, field] of [
      [{ m: "referrer", k: "host", id: "x" }, "k"],
      [{ m: "session" }, "m"],
      [{ m: "impression" }, "m"],
      [{ m: "impression", k: "page", id: pageId }, "k"],
      [{ m: "impression", k: "partner" }, "id"],
      [{ m: "click", k: "partner", id: partnerId, ref: { k: "host", id: "a.example" } }, "ref"],
      [{ m: "page_view", k: "page", id: "not an id" }, "id"],
      [{ m: "page_view", k: "path", id: "x" }, "k"],
      [{ m: "visitor", k: "country", id: "FR" }, "k"],
      [{ m: "map_open", path: "/" }, "path"],
    ] as const) {
      const res = await hit(body);
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(await res.json()).toEqual({ error: { code: "invalid_body", field } });
    }
    const unknown = await hit({ m: "map_open" }, {}, "00000000-0000-4000-8000-00000000dead");
    expect(unknown.status).toBe(404);
    const big = await hit({ m: "map_open", pad: "x".repeat(2000) });
    expect(big.status).toBe(413);
  });
});

describe("referrers", () => {
  it("are counted by host, or by utm_source, and never the site's own names", async () => {
    const hits = createHitService(s.db, {
      secretsKey: "k".repeat(32),
      baseDomain: "sites.test",
      now: () => new Date("2026-08-01T10:00:00Z"),
    });
    const label = (
      await owner.query("SELECT hostname FROM site_domains WHERE event_id = $1", [eventId])
    ).rows[0]!.hostname as string;
    const visitor = { address: "198.51.100.10", userAgent: BROWSER };
    const view = (ref: { k: "host" | "utm"; id: string }) =>
      hits.record(eventId, { v: 1, m: "page_view", k: "page", id: pageId, ref }, visitor);
    await view({ k: "host", id: "News.Example.org" });
    await view({ k: "host", id: "news.example.org" });
    await view({ k: "utm", id: "newsletter" });
    await view({ k: "host", id: `${label}.sites.test` });
    await view({ k: "host", id: `${"a".repeat(60)}.example` });
    await view({ k: "host", id: "bad host/!" });
    await hits.flush();
    expect(await referrers()).toEqual([
      { kind: "host", ref_id: "news.example.org", count: 2 },
      { kind: "host", ref_id: "other", count: 2 },
      { kind: "utm", ref_id: "newsletter", count: 1 },
    ]);
    expect(referrerRefId("host", "Example.ORG.")).toBe("example.org");
    expect(referrerRefId("utm", "spring sale")).toBe("other");
  });

  it(`keeps ${HIT_REFERRERS_MAX} a day and counts the rest as other`, async () => {
    const day = "2026-08-05";
    await owner.query(
      `INSERT INTO stat_hours (org_id, event_id, surface, hour, metric, kind, ref_id, count)
        SELECT $1, $2, 'web', ($3::date + time '10:00') AT TIME ZONE 'UTC', 'referrer', 'host', 'r' || i || '.example', 1
        FROM generate_series(1, $4::int) i`,
      [s.orgId, eventId, day, HIT_REFERRERS_MAX],
    );
    const hits = createHitService(s.db, {
      secretsKey: "k".repeat(32),
      now: () => new Date(`${day}T10:00:00Z`),
    });
    const visitor = { address: "198.51.100.11", userAgent: BROWSER };
    const view = (id: string) =>
      hits.record(
        eventId,
        { v: 1, m: "page_view", k: "page", id: pageId, ref: { k: "host", id } },
        visitor,
      );
    await view("new.example");
    await view("r7.example");
    await hits.flush();
    const rows = await owner.query(
      `SELECT ref_id, count::int FROM ${DAYS} WHERE event_id = $1 AND day = $2
        AND metric = 'referrer' AND ref_id IN ('new.example', 'r7.example', 'other')
        ORDER BY ref_id`,
      [eventId, day],
    );
    expect(rows.rows).toEqual([
      { ref_id: "other", count: 1 },
      { ref_id: "r7.example", count: 2 },
    ]);
  });
});

describe("paths and locales", () => {
  it("count each page view by its path and its locale, folding what is not a path", async () => {
    await owner.query("UPDATE events SET enabled_locales = '{en,fr}' WHERE id = $1", [eventId]);
    const hits = createHitService(s.db, {
      secretsKey: "k".repeat(32),
      now: () => new Date("2026-08-20T10:00:00Z"),
    });
    const visitor = { address: "198.51.100.30", userAgent: BROWSER };
    const view = (path: string) =>
      hits.record(eventId, { v: 1, m: "page_view", k: "page", id: pageId, path }, visitor);
    for (const path of ["/programme", "/programme/", "/fr/programme?day=1", "/fr", "/a b"]) {
      await view(path);
    }
    await hits.flush();
    const rows = await owner.query(
      `SELECT kind, ref_id, count::int FROM ${DAYS} WHERE event_id = $1 AND day = '2026-08-20'
        AND metric = 'page_view' AND kind IN ('path', 'locale') ORDER BY kind, ref_id COLLATE "C"`,
      [eventId],
    );
    expect(rows.rows).toEqual([
      { kind: "locale", ref_id: "en", count: 3 },
      { kind: "locale", ref_id: "fr", count: 2 },
      { kind: "path", ref_id: "/fr/", count: 1 },
      { kind: "path", ref_id: "/fr/programme", count: 1 },
      { kind: "path", ref_id: "/programme", count: 2 },
      { kind: "path", ref_id: "other", count: 1 },
    ]);
    // The per-page and whole-site rows are as before.
    const page = await owner.query(
      `SELECT kind, count::int FROM ${DAYS} WHERE event_id = $1 AND day = '2026-08-20'
        AND metric = 'page_view' AND kind IN ('', 'page') ORDER BY kind`,
      [eventId],
    );
    expect(page.rows).toEqual([
      { kind: "", count: 5 },
      { kind: "page", count: 5 },
    ]);
  });

  it(`keep ${HIT_PATHS_MAX} paths a day and count the rest as other`, async () => {
    const day = "2026-08-21";
    await owner.query(
      `INSERT INTO stat_hours (org_id, event_id, surface, hour, metric, kind, ref_id, count)
        SELECT $1, $2, 'web', ($3::date + time '10:00') AT TIME ZONE 'UTC', 'page_view', 'path', '/p' || i, 1
        FROM generate_series(1, $4::int) i`,
      [s.orgId, eventId, day, HIT_PATHS_MAX],
    );
    const hits = createHitService(s.db, {
      secretsKey: "k".repeat(32),
      now: () => new Date(`${day}T10:00:00Z`),
    });
    const visitor = { address: "198.51.100.31", userAgent: BROWSER };
    const view = (path: string) =>
      hits.record(eventId, { v: 1, m: "page_view", k: "page", id: pageId, path }, visitor);
    await view("/new");
    await view("/p7");
    await hits.flush();
    const rows = await owner.query(
      `SELECT ref_id, count::int FROM ${DAYS} WHERE event_id = $1 AND day = $2
        AND metric = 'page_view' AND kind = 'path' AND ref_id IN ('/new', '/p7', 'other')
        ORDER BY ref_id COLLATE "C"`,
      [eventId, day],
    );
    expect(rows.rows).toEqual([
      { ref_id: "/p7", count: 2 },
      { ref_id: "other", count: 1 },
    ]);
  });

  it("are refused by the database past 200 characters, and ids past 64", async () => {
    const insert = (kind: string, ref: string) =>
      owner.query(
        `INSERT INTO stat_hours (org_id, event_id, surface, hour, metric, kind, ref_id, count)
          VALUES ($1, $2, 'web', '2026-08-22 10:00Z', 'page_view', $3, $4, 1)`,
        [s.orgId, eventId, kind, ref],
      );
    await insert("path", `/${"a".repeat(199)}`);
    await expect(insert("path", `/${"a".repeat(200)}`)).rejects.toThrow(/check/);
    await expect(insert("page", "a".repeat(65))).rejects.toThrow(/check/);
  });
});

describe("a visitor's traits", () => {
  const IPHONE =
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1";
  const WINDOWS =
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  const dir = mkdtempSync(join(tmpdir(), "odeon-hits-"));
  const db = join(dir, "user-country.csv");
  writeFileSync(
    db,
    "203.0.113.0,203.0.113.255,FR\n2001:db8::,2001:db8:ffff:ffff:ffff:ffff:ffff:ffff,DE\n",
  );
  const traits = async (day: string) =>
    (
      await owner.query(
        `SELECT kind, ref_id, count::int FROM ${DAYS} WHERE event_id = $1 AND day = $2
          AND metric = 'visitor' ORDER BY kind, ref_id`,
        [eventId, day],
      )
    ).rows;

  it("are counted once per daily visitor: country, device, browser and system", async () => {
    const day = "2026-08-25";
    const hits = createHitService(s.db, {
      secretsKey: "k".repeat(32),
      countries: createCountryLookup(db),
      now: () => new Date(`${day}T10:00:00Z`),
    });
    const view = (address: string, userAgent: string) =>
      hits.record(
        eventId,
        { v: 1, m: "page_view", k: "page", id: pageId },
        {
          address,
          userAgent,
        },
      );
    await view("203.0.113.40", IPHONE);
    await view("203.0.113.40", IPHONE);
    await view("2001:db8::7", BROWSER);
    // A private address names no country.
    await view("10.1.2.3", WINDOWS);
    // Not a page view: no visitor.
    await hits.record(
      eventId,
      { v: 1, m: "map_open" },
      { address: "203.0.113.41", userAgent: IPHONE },
    );
    await hits.flush();
    expect(await traits(day)).toEqual([
      { kind: "browser", ref_id: "chrome", count: 1 },
      { kind: "browser", ref_id: "firefox", count: 1 },
      { kind: "browser", ref_id: "safari", count: 1 },
      { kind: "country", ref_id: "DE", count: 1 },
      { kind: "country", ref_id: "FR", count: 1 },
      { kind: "country", ref_id: "ZZ", count: 1 },
      { kind: "device", ref_id: "desktop", count: 2 },
      { kind: "device", ref_id: "mobile", count: 1 },
      { kind: "os", ref_id: "ios", count: 1 },
      { kind: "os", ref_id: "linux", count: 1 },
      { kind: "os", ref_id: "windows", count: 1 },
    ]);
    // Each trait's rows add up to the day's visitors.
    const visitors = await owner.query(
      `SELECT daily_uniques::int FROM ${DAYS} WHERE event_id = $1 AND day = $2
        AND metric = 'page_view' AND kind = ''`,
      [eventId, day],
    );
    expect(visitors.rows).toEqual([{ daily_uniques: 3 }]);
    // Nothing of the addresses is stored.
    const dump = JSON.stringify((await owner.query("SELECT * FROM stat_hours")).rows);
    for (const a of ["203.0.113.40", "2001:db8::7", "10.1.2.3"]) expect(dump).not.toContain(a);
  });

  it("leave the country out when there is no database, or it cannot be read", async () => {
    for (const [day, countries] of [
      ["2026-08-26", null],
      ["2026-08-27", createCountryLookup(join(dir, "missing.csv"))],
    ] as const) {
      const hits = createHitService(s.db, {
        secretsKey: "k".repeat(32),
        countries,
        now: () => new Date(`${day}T10:00:00Z`),
      });
      await hits.record(
        eventId,
        { v: 1, m: "page_view", k: "page", id: pageId },
        { address: "203.0.113.50", userAgent: IPHONE },
      );
      await hits.flush();
      expect((await traits(day)).map((r) => r.kind)).toEqual(["browser", "device", "os"]);
    }
  });
});

describe("limits", () => {
  it("bound the hits of one address", async () => {
    const hits = createHitService(s.db, {
      secretsKey: "k".repeat(32),
      limiter: createWindowLimiter(() => 0),
    });
    const visitor = { address: "198.51.100.12", userAgent: BROWSER };
    const body = { v: 1 as const, m: "map_open" as const };
    for (let i = 0; i < HIT_ADDRESS_LIMIT; i++) await hits.record(eventId, body, visitor);
    const refused = await hits.record(eventId, body, visitor).catch((e: unknown) => e);
    expect(refused).toBeInstanceOf(ServiceError);
    expect((refused as ServiceError).code).toBe("rate_limited");
    expect((refused as ServiceError).details.retryAfter).toBe(600);
    // Another address is not held back.
    await hits.record(eventId, body, { ...visitor, address: "198.51.100.13" });
    await hits.flush();
  }, 60_000);

  it(`keep ${HIT_IDS_MAX} ids of a metric and kind a day and count the rest as other`, async () => {
    const day = "2026-08-23";
    await owner.query(
      `INSERT INTO stat_hours (org_id, event_id, surface, hour, metric, kind, ref_id, count)
        SELECT $1, $2, 'web', ($3::date + time '10:00') AT TIME ZONE 'UTC', m.metric, m.kind, 'id-' || i, 1
        FROM generate_series(1, $4::int) i,
          (VALUES ('view', 'participant'), ('page_view', 'page')) m(metric, kind)`,
      [s.orgId, eventId, day, HIT_IDS_MAX],
    );
    const hits = createHitService(s.db, {
      secretsKey: "k".repeat(32),
      now: () => new Date(`${day}T10:00:00Z`),
    });
    const visitor = { address: "198.51.100.32", userAgent: BROWSER };
    const view = (page: string, participant: string) =>
      hits.record(
        eventId,
        {
          v: 1,
          m: "page_view",
          k: "page",
          id: page,
          view: { k: "participant", id: participant },
        },
        visitor,
      );
    await view("junk-1", "junk-a");
    await view("junk-2", "id-7");
    await view("id-9", "junk-b");
    // Another kind of the same metric has its own allowance.
    await hits.record(
      eventId,
      { v: 1, m: "view", k: "place", id: "a-place" },
      { ...visitor, address: "198.51.100.33" },
    );
    await hits.flush();
    const rows = await owner.query(
      `SELECT metric, kind, ref_id, count::int FROM ${DAYS} WHERE event_id = $1 AND day = $2
        AND ref_id NOT LIKE 'id-%' AND kind IN ('page', 'participant', 'place')
        ORDER BY metric, kind, ref_id`,
      [eventId, day],
    );
    expect(rows.rows).toEqual([
      { metric: "page_view", kind: "page", ref_id: "other", count: 2 },
      { metric: "view", kind: "participant", ref_id: "other", count: 2 },
      { metric: "view", kind: "place", ref_id: "a-place", count: 1 },
    ]);
    const known = await owner.query(
      `SELECT metric, ref_id, count::int FROM ${DAYS} WHERE event_id = $1 AND day = $2
        AND ((metric = 'page_view' AND ref_id = 'id-9') OR (metric = 'view' AND ref_id = 'id-7'))
        ORDER BY metric`,
      [eventId, day],
    );
    expect(known.rows).toEqual([
      { metric: "page_view", ref_id: "id-9", count: 2 },
      { metric: "view", ref_id: "id-7", count: 2 },
    ]);
  });
});

describe("writing", () => {
  it("adds hits up until a flush, in one write per event", async () => {
    const day = "2026-09-01";
    const hits = createHitService(s.db, {
      secretsKey: "k".repeat(32),
      flushMs: 60_000,
      now: () => new Date(`${day}T10:00:00Z`),
    });
    const visitor = { address: "198.51.100.40", userAgent: BROWSER };
    for (let i = 0; i < 20; i++) {
      await hits.record(eventId, { v: 1, m: "page_view", k: "page", id: pageId }, visitor);
    }
    const read = async () =>
      (
        await owner.query(
          `SELECT kind, count::int, daily_uniques::int FROM ${DAYS} WHERE event_id = $1
            AND day = $2 AND metric = 'page_view' AND kind IN ('', 'page') ORDER BY kind`,
          [eventId, day],
        )
      ).rows;
    expect(await read()).toEqual([]);
    await hits.flush();
    expect(await read()).toEqual([
      { kind: "", count: 20, daily_uniques: 1 },
      { kind: "page", count: 20, daily_uniques: 0 },
    ]);
    const hours = await owner.query(
      `SELECT count::int FROM stat_hours WHERE event_id = $1 AND surface = 'web'
        AND metric = 'page_view' AND kind = '' AND (hour AT TIME ZONE 'UTC')::date = $2`,
      [eventId, day],
    );
    expect(hours.rows).toEqual([{ count: 20 }]);
  });

  it("sums the hits of several processes and counts a visitor once across them", async () => {
    const day = "2026-09-02";
    const make = () =>
      createHitService(s.db, {
        secretsKey: "k".repeat(32),
        flushMs: 60_000,
        now: () => new Date(`${day}T10:00:00Z`),
      });
    const [a, b] = [make(), make()];
    const visitor = { address: "198.51.100.41", userAgent: BROWSER };
    const view = { v: 1 as const, m: "page_view" as const, k: "page" as const };
    await a.record(eventId, { ...view, id: pageId }, visitor);
    await b.record(eventId, { ...view, id: pageId }, visitor);
    await b.record(eventId, { ...view, id: pageId }, { ...visitor, address: "198.51.100.42" });
    await Promise.all([a.flush(), b.flush()]);
    // A visitor seen by one process after another wrote its hash is not new.
    await a.record(eventId, { ...view, id: pageId }, visitor);
    await a.flush();
    const whole = await owner.query(
      `SELECT count::int, daily_uniques::int FROM ${DAYS} WHERE event_id = $1 AND day = $2
        AND metric = 'page_view' AND kind = ''`,
      [eventId, day],
    );
    expect(whole.rows).toEqual([{ count: 4, daily_uniques: 2 }]);
    const devices = await owner.query(
      `SELECT sum(count)::int AS n FROM ${DAYS} WHERE event_id = $1 AND day = $2
        AND metric = 'visitor' AND kind = 'device'`,
      [eventId, day],
    );
    expect(devices.rows).toEqual([{ n: 2 }]);
  });

  it("never passes a cap when processes flush new ids at once", async () => {
    const other = new pg.Pool({ connectionString: s.appUrl });
    try {
      for (const day of ["2026-09-10", "2026-09-11", "2026-09-12"]) {
        await owner.query(
          `INSERT INTO stat_hours (org_id, event_id, surface, hour, metric, kind, ref_id, count)
            SELECT $1, $2, 'web', ($3::date + time '10:00') AT TIME ZONE 'UTC', 'view', 'place', 'id-' || i, 1
            FROM generate_series(1, $4::int) i`,
          [s.orgId, eventId, day, HIT_IDS_MAX - 5],
        );
        const make = (db: typeof s.db) =>
          createHitService(db, {
            secretsKey: "k".repeat(32),
            flushMs: 60_000,
            now: () => new Date(`${day}T10:00:00Z`),
          });
        const [a, b] = [make(s.db), make(createDb(other))];
        const visitor = { address: "198.51.100.43", userAgent: BROWSER };
        const view = { v: 1 as const, m: "view" as const, k: "place" as const };
        for (let i = 0; i < 5; i++) {
          await a.record(eventId, { ...view, id: `a-${i}` }, visitor);
          await b.record(eventId, { ...view, id: `b-${i}` }, visitor);
        }
        await Promise.all([a.flush(), b.flush()]);
        const kept = await owner.query(
          `SELECT count(*)::int AS n FROM ${DAYS} WHERE event_id = $1 AND surface = 'web'
            AND day = $2 AND metric = 'view' AND kind = 'place' AND ref_id <> 'other'`,
          [eventId, day],
        );
        expect(kept.rows, day).toEqual([{ n: HIT_IDS_MAX }]);
      }
    } finally {
      await other.end();
    }
  });
});

describe("a site that does not measure", () => {
  it("counts nothing", async () => {
    await ok("PATCH", `/v1/site?event=${eventId}`, { measurement: false });
    await ok("POST", `/v1/site/publish?event=${eventId}`, {});
    expect((await pageView({}, { "x-forwarded-for": "203.0.113.99" })).status).toBe(204);
    // A service that has not read the site before: the server's keeps it for a few seconds.
    const hits = createHitService(s.db, { secretsKey: "k".repeat(32) });
    expect(
      await hits.record(
        eventId,
        { v: 1, m: "page_view", k: "page", id: pageId },
        { address: "203.0.113.99", userAgent: BROWSER },
      ),
    ).toBe("dropped");
  });
});

describe("insights.cleanup", () => {
  it("deletes the visitor hashes of every day before yesterday", async () => {
    const siteId = (await owner.query("SELECT id FROM sites WHERE event_id = $1", [eventId]))
      .rows[0]!.id;
    await owner.query("DELETE FROM stat_visitors");
    await owner.query(
      `INSERT INTO stat_visitors (org_id, site_id, day, hash)
        SELECT $1, $2, (now() AT TIME ZONE 'UTC')::date - d, repeat(d::text, 64)
        FROM generate_series(0, 3) d`,
      [s.orgId, siteId],
    );
    await insightsCleanupTask.run(
      {},
      {
        db: s.db,
        log: s.log,
        deps: s.container.taskDeps,
        jobs: s.jobs,
        job: { id: "1", attempts: 1, maxAttempts: 1 },
        signal: new AbortController().signal,
      },
    );
    const left = await owner.query(
      "SELECT (now() AT TIME ZONE 'UTC')::date - day AS ago FROM stat_visitors ORDER BY 1",
    );
    expect(left.rows.map((r) => r.ago)).toEqual([0, 1]);
    // The counters stay.
    expect((await counts("page_view")).count).toBeGreaterThan(0);
  });
});
