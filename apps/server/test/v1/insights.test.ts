/**
 * Insights through the API: `GET /v1/insights` reads each section from the installs and
 * the counters, joins the counters with the event's entities and leaves out ref ids that match
 * none, needs `insights:read`, and the MCP tool calls the same read. The counters are written with
 * `addStatCounts`, the helper the stats call and the website's hits use, which adds to what is
 * there.
 */
import {
  addStatCounts,
  statDayAt,
  statHourAt,
  statHourWindow,
  statsBodyHours,
  type StatAdd,
} from "@openodeon/core";
import { withOrg } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import toolList from "../../mcp/tools.json" with { type: "json" };
import { invokeTool, type McpTool, type ToolServices } from "../../src/mcp/tools.ts";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let owner: pg.Pool;
let eventId: string;
let sessionId: string;
let participantId: string;
let acmeId: string;
let betaId: string;
let pageId: string;
let pushId: string;
const cookies: Record<string, string> = {};
const GONE = "00000000-0000-4000-8000-00000000dead";

type Body = Record<string, any>;
const post = async (path: string, body: unknown) => {
  const res = await s.request(path, { method: "POST", cookie: s.cookie, json: body });
  expect(res.status, await res.clone().text()).toBe(201);
  return json<{ id: string }>(res);
};
async function read(query: string, cookie = s.cookie) {
  const res = await s.request(`/v1/insights?event=${eventId}&${query}`, { cookie });
  return { status: res.status, body: (await res.json()) as Body };
}
const range = "from=2026-07-03&to=2026-07-04";

beforeAll(async () => {
  s = await sliceServer("ins-org");
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  eventId = (
    await post("/v1/events", {
      name: { en: "Fest" },
      slug: "ins-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
    })
  ).id;
  const editionId = (
    await post(`/v1/editions?event=${eventId}`, {
      timeZone: "Europe/Paris",
      name: { en: "2026" },
      startsOn: "2026-07-03",
      endsOn: "2026-07-05",
    })
  ).id;
  sessionId = (
    await post("/v1/sessions", {
      editionId,
      label: { fr: "Ouverture", en: "Opening" },
    })
  ).id;
  participantId = (
    await post(`/v1/participants?event=${eventId}`, { kind: "person", name: { en: "Nina" } })
  ).id;
  acmeId = (await post(`/v1/partners?event=${eventId}`, { name: { en: "Acme" } })).id;
  betaId = (await post(`/v1/partners?event=${eventId}`, { name: { en: "Beta" } })).id;
  pageId = (
    await post(`/v1/pages?event=${eventId}`, {
      slug: { en: "home", fr: "accueil" },
      title: { en: "Home" },
    })
  ).id;
  // The page is the home and holds the participants' detail pages; Nina's slugs are known.
  const site = await s.request(`/v1/site?event=${eventId}`, {
    method: "PATCH",
    cookie: s.cookie,
    json: { title: { en: "Fest" }, homePageId: pageId, detailPages: { participants: pageId } },
  });
  expect(site.status, await site.clone().text()).toBeLessThan(300);
  await owner.query(`UPDATE participants SET slug = '{"en":"nina","fr":"nina-fr"}' WHERE id = $1`, [
    participantId,
  ]);
  for (const role of ["editor", "translator", "viewer"]) {
    cookies[role] = await s.memberWithRole(`${role}@ins.test`, s.orgId, role);
  }

  // Installs, as the device calls leave them; created in Paris on the 3rd, one long before.
  const devices: string[] = [];
  for (const [platform, version, locale, token, created] of [
    ["ios", "1.2.0", "en", "t1", "2026-07-03 08:00+00"],
    ["ios", "1.2.0", "fr", null, "2026-07-03 21:30+00"],
    ["android", "1.1.0", "en", "t3", "2026-06-01 10:00+00"],
  ] as const) {
    const r = await owner.query(
      `INSERT INTO devices (org_id, event_id, secret_hash, platform, app_version, locale, push_token,
          notifications_enabled, created_at)
        VALUES ($1, $2, 'h', $3, $4, $5, $6::text, $6::text IS NOT NULL, $7) RETURNING id`,
      [s.orgId, eventId, platform, version, locale, token, created],
    );
    devices.push(r.rows[0].id);
  }
  for (const [device, item, kind, ref, on] of [
    [devices[0], `session:${sessionId}`, "session", sessionId, true],
    [devices[1], `session:${sessionId}`, "session", sessionId, true],
    [devices[2], `session:${sessionId}`, "session", sessionId, false],
    [devices[0], `participant:${GONE}`, "participant", GONE, true],
  ] as const) {
    await owner.query(
      `INSERT INTO device_favorites (org_id, device_id, event_id, item_id, kind, ref_id, favorite,
          updated_at_ms, writer) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      // Turned on at 18:00 in Paris on the 3rd, but the first: long before.
      [
        s.orgId,
        device,
        eventId,
        item,
        kind,
        ref,
        on,
        device === devices[1] ? Date.parse("2026-07-03T16:00:00Z") : 1,
        device,
      ],
    );
  }
  // A notification sent at 18:30 in Paris to two installs.
  pushId = (
    await owner.query(
      `INSERT INTO push_notifications (org_id, event_id, title, state, sent, started_at,
          schema_version) VALUES ($1, $2, '{"en":"Doors open"}', 'sent', 2,
          '2026-07-03 16:30+00', 1) RETURNING id`,
      [s.orgId, eventId],
    )
  ).rows[0].id;

  const app = { orgId: s.orgId, eventId, surface: "app" as const };
  const web = { orgId: s.orgId, eventId, surface: "web" as const };
  await withOrg(s.db, s.orgId, async (tx) => {
    await addStatCounts(
      tx,
      app,
      statsBodyHours({
        v: 1,
        hours: [
          {
            hour: "2026-07-03T15",
            counts: [{ m: "session", n: 1, d: 1, f: 1 }],
          },
          {
            hour: "2026-07-03T16",
            counts: [
              { m: "session", n: 2, d: 1, f: 1 },
              { m: "session_seconds", n: 540 },
              { m: "view", k: "session", id: sessionId, n: 3, d: 1, f: 1 },
              { m: "view", k: "session", id: sessionId, n: 1 },
              { m: "view", k: "participant", id: participantId, n: 1, d: 1, f: 1 },
              { m: "view", k: "session", id: GONE, n: 7 },
              { m: "impression", k: "partner", id: acmeId, n: 5, d: 1, f: 1 },
              { m: "click", k: "partner", id: acmeId, n: 1, d: 1, f: 1 },
              { m: "impression", k: "partner", id: GONE, n: 9 },
              { m: "push_open", k: "push", id: pushId, n: 2, d: 1, f: 1 },
              { m: "screen_view", k: "screen", id: "schedule", n: 4 },
              { m: "screen_view", k: "screen", id: "gone", n: 1 },
              { m: "ticket_click", n: 1 },
              { m: "map_open", n: 2 },
              { m: "push_ask_shown", n: 4 },
              { m: "push_ask_allow", n: 1 },
              { m: "push_ask_later", n: 3 },
            ],
          },
          {
            hour: "2026-07-03T17",
            counts: [{ m: "session", n: 1 }],
          },
        ],
      }),
    );
    // A second install: adds to the same rows.
    await addStatCounts(tx, app, [
      {
        hour: "2026-07-04T08",
        counts: [
          { metric: "session", kind: "", refId: "", count: 1, dailyUniques: 1, newUniques: 1 },
          { metric: "session_seconds", kind: "", refId: "", count: 60 },
          {
            metric: "impression",
            kind: "partner",
            refId: acmeId,
            count: 2,
            dailyUniques: 1,
            newUniques: 1,
          },
        ],
      },
      {
        hour: "2026-07-03T16",
        counts: [{ metric: "session", kind: "", refId: "", count: 1, dailyUniques: 1 }],
      },
    ]);
    // Outside the range.
    await addStatCounts(tx, app, [
      { hour: "2026-07-05T08", counts: [{ metric: "session", kind: "", refId: "", count: 50 }] },
    ]);
    await addStatCounts(tx, web, [
      {
        hour: "2026-07-03T16",
        counts: [
          { metric: "page_view", kind: "page", refId: pageId, count: 3 },
          { metric: "page_view", kind: "", refId: "", count: 3, dailyUniques: 2 },
          { metric: "referrer", kind: "host", refId: "example.com", count: 2 },
          { metric: "referrer", kind: "utm", refId: "newsletter", count: 1 },
          { metric: "ticket_click", kind: "", refId: "", count: 1 },
          { metric: "impression", kind: "partner", refId: acmeId, count: 4 },
          { metric: "click", kind: "partner", refId: acmeId, count: 1 },
          { metric: "view", kind: "session", refId: sessionId, count: 2 },
          { metric: "page_view", kind: "path", refId: "/", count: 1 },
          { metric: "page_view", kind: "path", refId: "/home/nina", count: 1 },
          { metric: "page_view", kind: "path", refId: "/fr/accueil/nina-fr", count: 1 },
          { metric: "page_view", kind: "path", refId: "/nowhere", count: 1 },
          { metric: "page_view", kind: "path", refId: "other", count: 1 },
          { metric: "page_view", kind: "locale", refId: "en", count: 3 },
          { metric: "page_view", kind: "locale", refId: "fr", count: 1 },
          { metric: "visitor", kind: "country", refId: "FR", count: 1 },
          { metric: "visitor", kind: "country", refId: "ZZ", count: 1 },
          { metric: "visitor", kind: "device", refId: "mobile", count: 2 },
          { metric: "visitor", kind: "browser", refId: "safari", count: 1 },
          { metric: "visitor", kind: "browser", refId: "firefox", count: 1 },
          { metric: "visitor", kind: "os", refId: "ios", count: 2 },
        ],
      },
      {
        hour: "2026-07-04T07",
        counts: [
          { metric: "page_view", kind: "", refId: "", count: 1, dailyUniques: 1 },
          { metric: "page_view", kind: "path", refId: "/", count: 1 },
          { metric: "visitor", kind: "country", refId: "FR", count: 1 },
        ],
      },
    ]);
  });
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("the counters", () => {
  it("are added per UTC hour, metric, kind and ref id", async () => {
    const hours = (
      await owner.query(
        `SELECT to_char(hour AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24') AS hour, metric, count,
          daily_uniques, new_uniques
        FROM stat_hours
        WHERE event_id = $1 AND surface = 'app' AND kind = '' AND hour < '2026-07-04Z'
        ORDER BY hour, metric`,
        [eventId],
      )
    ).rows;
    const row = (hour: string, metric: string, count: number, d = 0, f = 0) => ({
      hour,
      metric,
      count: String(count),
      daily_uniques: String(d),
      new_uniques: String(f),
    });
    expect(hours).toEqual([
      row("2026-07-03T15", "session", 1, 1, 1),
      row("2026-07-03T16", "map_open", 2),
      row("2026-07-03T16", "push_ask_allow", 1),
      row("2026-07-03T16", "push_ask_later", 3),
      row("2026-07-03T16", "push_ask_shown", 4),
      row("2026-07-03T16", "session", 3, 2, 1),
      row("2026-07-03T16", "session_seconds", 540),
      row("2026-07-03T16", "ticket_click", 1),
      row("2026-07-03T17", "session", 1),
    ]);
  });

  it("name UTC hours and local days, and take the ADR's window", () => {
    const at = new Date("2026-07-03T22:30:00Z");
    expect(statHourAt(at)).toBe("2026-07-03T22");
    expect(statDayAt("Europe/Paris", at)).toBe("2026-07-04");
    expect(statDayAt("America/New_York", at)).toBe("2026-07-03");
    expect(statHourWindow(at)).toEqual({
      earliest: "2026-06-26T22",
      latest: "2026-07-03T23",
    });
  });

  it("read in the time zone of the edition the query names", async () => {
    const edition = (
      await owner.query(
        `INSERT INTO editions (org_id, event_id, name, starts_on, ends_on, time_zone, schema_version)
          VALUES ($1, $2, '{"en":"NY"}', '2025-07-03', '2025-07-05', 'America/New_York', 1)
          RETURNING id`,
        [s.orgId, eventId],
      )
    ).rows[0].id;
    try {
      const r = await read(`section=overview&${range}&edition=${edition}`);
      expect(r.status, JSON.stringify(r.body)).toBe(200);
      expect(r.body.timeZone).toBe("America/New_York");
      // 15:00 to 17:00 UTC on the 3rd are 11:00 to 13:00 in New York.
      expect(r.body.overview.hours.slice(0, 3)).toEqual([
        { hour: "2026-07-03T11", sessions: 1, sessionSeconds: 0 },
        { hour: "2026-07-03T12", sessions: 3, sessionSeconds: 540 },
        { hour: "2026-07-03T13", sessions: 1, sessionSeconds: 0 },
      ]);
      const other = await read(`section=overview&${range}&edition=${GONE}`);
      expect(other.status).toBe(404);
    } finally {
      await owner.query("DELETE FROM editions WHERE id = $1", [edition]);
    }
  });
});

describe("GET /v1/insights", () => {
  it("overview: installs and their splits, active installs, sessions and the hourly curve", async () => {
    const r = await read(`section=overview&${range}`);
    expect(r.status, JSON.stringify(r.body)).toBe(200);
    expect(r.body).toMatchObject({
      event: eventId,
      section: "overview",
      from: "2026-07-03",
      to: "2026-07-04",
      timeZone: "Europe/Paris",
    });
    expect(r.body.content).toBeUndefined();
    const o = r.body.overview;
    expect(o.installs).toEqual({
      total: 3,
      // Registered on the 3rd in Paris, the second at 23:30 there.
      new: 2,
      notificationsEnabled: 2,
      platforms: { ios: 2, android: 1 },
      versions: [
        { value: "1.2.0", installs: 2 },
        { value: "1.1.0", installs: 1 },
      ],
      locales: [
        { value: "en", installs: 2 },
        { value: "fr", installs: 1 },
      ],
    });
    expect(o.days).toEqual([
      {
        day: "2026-07-03",
        newInstalls: 2,
        activeInstalls: 3,
        sessions: 5,
        sessionSeconds: 540,
      },
      { day: "2026-07-04", newInstalls: 0, activeInstalls: 1, sessions: 1, sessionSeconds: 60 },
    ]);
    expect(o).toMatchObject({
      reach: 3,
      sessions: 6,
      sessionSeconds: 600,
      averageSessionSeconds: 100,
      sessionsPerActiveInstall: 1.5,
      ticketClicks: 1,
      mapOpens: 2,
      notificationAsks: { shown: 4, allowed: 1, later: 3, allowedShare: 0.25 },
    });
    expect(o.hours).toEqual([
      { hour: "2026-07-03T17", sessions: 1, sessionSeconds: 0 },
      { hour: "2026-07-03T18", sessions: 3, sessionSeconds: 540 },
      { hour: "2026-07-03T19", sessions: 1, sessionSeconds: 0 },
      { hour: "2026-07-04T10", sessions: 1, sessionSeconds: 60 },
    ]);
  });

  it("content: views and favorites of live entities, screens and pages, the rest left out", async () => {
    const c = (await read(`section=content&${range}`)).body.content;
    expect(c.items).toEqual([
      {
        kind: "session",
        id: sessionId,
        title: "Opening",
        views: 6,
        appViews: 4,
        webViews: 2,
        favorites: 2,
      },
      {
        kind: "participant",
        id: participantId,
        title: "Nina",
        views: 1,
        appViews: 1,
        webViews: 0,
        favorites: 0,
      },
    ]);
    // Before the app document's first write, the screens are the default document's.
    expect(c.screens).toEqual([{ id: "schedule", title: "Schedule", views: 4 }]);
    expect(c.pages).toEqual([{ id: pageId, title: "Home", views: 3 }]);
    // Favorites on now by the day they were last turned on: one on the 3rd in Paris.
    expect(c.favoriteDays).toEqual([
      { day: "2026-07-03", favorites: 1 },
      { day: "2026-07-04", favorites: 0 },
    ]);
  });

  it("partners: by surface and by day, with the apps' reach, for every partner or one", async () => {
    const p = (await read(`section=partners&${range}`)).body.partners.partners;
    expect(p.map((x: Body) => x.name)).toEqual(["Acme", "Beta"]);
    const [acme, beta] = p;
    expect(acme.total).toEqual({
      impressions: 11,
      views: 0,
      clicks: 2,
      clickRate: 2 / 11,
      reach: 2,
    });
    expect(acme.app).toEqual({ impressions: 7, views: 0, clicks: 1, clickRate: 1 / 7, reach: 2 });
    expect(acme.web).toEqual({ impressions: 4, views: 0, clicks: 1, clickRate: 0.25, reach: null });
    expect(acme.days).toEqual([
      {
        day: "2026-07-03",
        app: { impressions: 5, views: 0, clicks: 1, clickRate: 0.2, reach: 1 },
        web: { impressions: 4, views: 0, clicks: 1, clickRate: 0.25, reach: null },
      },
      {
        day: "2026-07-04",
        app: { impressions: 2, views: 0, clicks: 0, clickRate: 0, reach: 1 },
        web: { impressions: 0, views: 0, clicks: 0, clickRate: null, reach: null },
      },
    ]);
    expect(beta.total).toEqual({ impressions: 0, views: 0, clicks: 0, clickRate: null, reach: 0 });

    const one = (await read(`section=partners&${range}&partner=${betaId}`)).body.partners.partners;
    expect(one.map((x: Body) => x.id)).toEqual([betaId]);
    const missing = await read(`section=partners&${range}&partner=${GONE}`);
    expect(missing).toMatchObject({
      status: 404,
      body: { error: { code: "partner_not_found", field: "partner" } },
    });
  });

  it("push: recipients, opens and the sessions around each send", async () => {
    const p = (await read(`section=push&${range}`)).body.push;
    expect(p).toEqual({
      installs: 3,
      notificationsEnabled: 2,
      notificationsShare: 2 / 3,
      notifications: [
        {
          id: pushId,
          title: "Doors open",
          state: "sent",
          startedAt: "2026-07-03T16:30:00.000Z",
          recipients: 2,
          opens: 2,
          openedInstalls: 1,
          openRate: 0.5,
          sessionsHourBefore: 1,
          sessionsHourOf: 3,
          sessionsHourAfter: 1,
        },
      ],
    });
    const before = (await read("section=push&from=2026-07-01&to=2026-07-02")).body.push;
    expect(before.notifications).toEqual([]);
  });

  it("website: page views, daily visitors, ticket clicks, referrers, paths and visitors' traits", async () => {
    const w = (await read(`section=website&${range}`)).body.website;
    expect(w).toEqual({
      pageViews: 4,
      visitors: 3,
      ticketClicks: 1,
      mapOpens: 0,
      days: [
        { day: "2026-07-03", pageViews: 3, visitors: 2, ticketClicks: 1, mapOpens: 0 },
        { day: "2026-07-04", pageViews: 1, visitors: 1, ticketClicks: 0, mapOpens: 0 },
      ],
      referrers: [
        { kind: "host", value: "example.com", visits: 2 },
        { kind: "utm", value: "newsletter", visits: 1 },
      ],
      // Titled by what each path leads to now, in its locale.
      paths: [
        { path: "/", title: "Home", views: 2 },
        { path: "/fr/accueil/nina-fr", title: "Nina", views: 1 },
        { path: "/home/nina", title: "Nina", views: 1 },
        { path: "/nowhere", title: null, views: 1 },
        { path: "other", title: null, views: 1 },
      ],
      locales: [
        { locale: "en", views: 3 },
        { locale: "fr", views: 1 },
      ],
      countries: [
        { code: "FR", visitors: 2 },
        { code: "ZZ", visitors: 1 },
      ],
      devices: [{ value: "mobile", visitors: 2 }],
      browsers: [
        { value: "firefox", visitors: 1 },
        { value: "safari", visitors: 1 },
      ],
      operatingSystems: [{ value: "ios", visitors: 2 }],
    });
  });

  it("needs insights:read: owners, admins and editors", async () => {
    expect((await read(`section=overview&${range}`, cookies.editor)).status).toBe(200);
    for (const role of ["translator", "viewer"]) {
      const r = await read(`section=overview&${range}`, cookies[role]);
      expect(r, role).toMatchObject({
        status: 403,
        body: { error: { code: "forbidden", permission: "insights:read" } },
      });
    }
    expect(
      (await s.request(`/v1/insights?event=${eventId}&section=overview&${range}`)).status,
    ).toBe(401);
  });

  it("refuses a bad range, an unknown section and another organization's event", async () => {
    expect(await read("section=overview&from=2026-07-04&to=2026-07-03")).toMatchObject({
      status: 400,
      body: { error: { code: "invalid_query", field: "to" } },
    });
    expect((await read("section=overview&from=2025-01-01&to=2026-07-03")).status).toBe(400);
    expect(await read(`section=funnels&${range}`)).toMatchObject({
      status: 400,
      body: { error: { field: "section" } },
    });
    const other = await s.signIn("owner@ins-b.test");
    await s.createOrg(other, "ins-b");
    expect(await read(`section=overview&${range}`, other)).toMatchObject({
      status: 404,
      body: { error: { code: "event_not_found" } },
    });
  });
});

describe("promos", () => {
  let editionId: string;
  let otherEdition: string;
  let promo: string;
  let elsewhere: string;
  const promoCounts = (impressions: number, clicks: number) => ({
    impressions,
    clicks,
    clickRate: impressions ? clicks / impressions : null,
  });

  beforeAll(async () => {
    [editionId, otherEdition] = (
      await owner.query(
        `WITH e AS (SELECT id FROM editions WHERE event_id = $1),
          n AS (INSERT INTO editions (org_id, event_id, time_zone, schema_version)
            VALUES ($2, $1, 'Europe/Paris', 1) RETURNING id)
         SELECT (SELECT id FROM e LIMIT 1) AS a, (SELECT id FROM n) AS b`,
        [eventId, s.orgId],
      )
    ).rows.map((r) => [r.a, r.b])[0]!;
    // Written as rows: the counters are what this reads, not the promo's image.
    const insert = async (name: string, partner: string | null, edition: string) => {
      const id = (
        await owner.query(
          `INSERT INTO promos (org_id, event_id, name, partner_id, image_id, schema_version)
           VALUES ($1, $2, $3, $4, '{"en":"3ed1a000-0000-4000-8000-000000000001"}', 1) RETURNING id`,
          [s.orgId, eventId, name, partner],
        )
      ).rows[0].id as string;
      await owner.query(
        `INSERT INTO promo_entries (org_id, event_id, edition_id, promo_id, status, schema_version)
         VALUES ($1, $2, $3, $4, 'published', 1)`,
        [s.orgId, eventId, edition, id],
      );
      return id;
    };
    promo = await insert("Acme all weekend", acmeId, editionId);
    elsewhere = await insert("Acme next year", acmeId, otherEdition);
    const app = { orgId: s.orgId, eventId, surface: "app" as const };
    const web = { orgId: s.orgId, eventId, surface: "web" as const };
    const c = (metric: StatAdd["metric"], kind: StatAdd["kind"], refId: string, count: number) => ({
      metric,
      kind,
      refId,
      count,
    });
    await withOrg(s.db, s.orgId, async (tx) => {
      await addStatCounts(tx, app, [
        {
          hour: "2026-07-03T16",
          counts: [
            c("impression", "promo", promo, 10),
            c("impression", "promo_slot", `${promo}:lineup`, 6),
            c("impression", "promo_slot", `${promo}:block`, 4),
            c("click", "promo", promo, 2),
            c("click", "promo_slot", `${promo}:lineup`, 2),
            c("impression", "promo", GONE, 50),
            c("impression", "promo_slot", `${GONE}:block`, 50),
            c("impression", "promo", elsewhere, 1),
          ],
        },
      ]);
      await addStatCounts(tx, web, [
        {
          hour: "2026-07-04T07",
          counts: [
            c("impression", "promo", promo, 5),
            c("impression", "promo_slot", `${promo}:block`, 5),
            c("click", "promo", promo, 1),
            c("click", "promo_slot", `${promo}:block`, 1),
          ],
        },
      ]);
    });
  });

  it("are read by surface, by slot and by day, for an edition or one promo", async () => {
    const { status, body } = await read(`section=promos&${range}&edition=${editionId}`);
    expect(status).toBe(200);
    expect(body.promos.promos).toEqual([
      {
        id: promo,
        name: "Acme all weekend",
        partnerId: acmeId,
        total: promoCounts(15, 3),
        app: promoCounts(10, 2),
        web: promoCounts(5, 1),
        slots: [
          {
            slot: "block",
            total: promoCounts(9, 1),
            app: promoCounts(4, 0),
            web: promoCounts(5, 1),
          },
          {
            slot: "lineup",
            total: promoCounts(6, 2),
            app: promoCounts(6, 2),
            web: promoCounts(0, 0),
          },
        ],
        days: [
          { day: "2026-07-03", total: promoCounts(10, 2) },
          { day: "2026-07-04", total: promoCounts(5, 1) },
        ],
      },
    ]);
    const all = (await read(`section=promos&${range}`)).body.promos.promos;
    expect(all.map((p: Body) => p.id)).toEqual([promo, elsewhere]);
    const one = (await read(`section=promos&${range}&promo=${elsewhere}`)).body.promos.promos;
    expect(one.map((p: Body) => [p.id, p.total])).toEqual([[elsewhere, promoCounts(1, 0)]]);
    expect(await read(`section=promos&${range}&promo=${GONE}`)).toMatchObject({
      status: 404,
      body: { error: { code: "promo_not_found", field: "promo" } },
    });
    expect((await read(`section=promos&${range}`, cookies.translator!)).status).toBe(403);
  });

  it("that name a partner are lines of its report beside its logo's numbers", async () => {
    const [acme, beta] = (await read(`section=partners&${range}`)).body.partners.partners;
    expect(acme.total.impressions).toBe(11);
    expect(acme.promos).toEqual([
      {
        id: promo,
        name: "Acme all weekend",
        total: promoCounts(15, 3),
        app: promoCounts(10, 2),
        web: promoCounts(5, 1),
      },
      {
        id: elsewhere,
        name: "Acme next year",
        total: promoCounts(1, 0),
        app: promoCounts(1, 0),
        web: promoCounts(0, 0),
      },
    ]);
    expect(beta.promos).toEqual([]);
  });

  it("split the apps' search, favorites and More screens by slot, after the slots before them", async () => {
    await withOrg(s.db, s.orgId, async (tx) => {
      await addStatCounts(tx, { orgId: s.orgId, eventId, surface: "app" }, [
        {
          hour: "2026-07-03T18",
          counts: [
            { metric: "impression", kind: "promo_slot", refId: `${elsewhere}:more`, count: 3 },
            { metric: "click", kind: "promo_slot", refId: `${elsewhere}:more`, count: 1 },
            { metric: "impression", kind: "promo_slot", refId: `${elsewhere}:search`, count: 3 },
            { metric: "impression", kind: "promo_slot", refId: `${elsewhere}:favorites`, count: 3 },
            { metric: "impression", kind: "promo_slot", refId: `${elsewhere}:block`, count: 3 },
          ],
        },
      ]);
    });
    const [line] = (await read(`section=promos&${range}&promo=${elsewhere}`)).body.promos.promos;
    expect(line.slots.map((x: Body) => [x.slot, x.app])).toEqual([
      ["block", promoCounts(3, 0)],
      ["search", promoCounts(3, 0)],
      ["favorites", promoCounts(3, 0)],
      ["more", promoCounts(3, 1)],
    ]);
    // The slots' counts are a split: the promo's own total is its `promo` counters'.
    expect(line.total).toEqual(promoCounts(1, 0));
  });
});

describe("MCP", () => {
  it("has insights_get, read-only, needing insights:read, calling the same read", async () => {
    const tool = (toolList.tools as unknown as McpTool[]).find((t) => t.name === "insights_get")!;
    expect(tool).toMatchObject({
      permission: "insights:read",
      operation: { kind: "insights", name: "insights.get" },
      annotations: { readOnlyHint: true, destructiveHint: false },
    });
    expect(toolList.scopes).toContain("insights:read");
    const out = (await invokeTool(
      { db: s.db } as unknown as ToolServices,
      tool,
      { orgId: s.orgId, userId: "u", role: "editor", source: "mcp" },
      { event: eventId, section: "website", from: "2026-07-03", to: "2026-07-03" },
    )) as Body;
    expect(out.website.pageViews).toBe(3);
  });
});
