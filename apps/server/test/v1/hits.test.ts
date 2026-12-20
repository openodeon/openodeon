import { createHitService, statDayAt } from "@openodeon/core";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { insightsCleanupTask } from "../../src/jobs/tasks/insights.ts";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let owner: pg.Pool;
let eventId: string;
let pageId: string;
let participantId: string;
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
  await ok("POST", `/v1/partners?event=${eventId}`, { name: { en: "Acme" } });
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
