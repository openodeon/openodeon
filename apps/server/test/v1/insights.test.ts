/**
 * Insights through the API: `GET /v1/insights` reads the overview from the installs and the
 * counters, needs `insights:read`, and refuses a bad range, an unknown section and another
 * organization's event.
 */
import { addStatCounts, statsBodyHours } from "@openodeon/core";
import { withOrg } from "@openodeon/db";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let owner: pg.Pool;
let eventId: string;
let sessionId: string;
let participantId: string;
let acmeId: string;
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
  await post(`/v1/partners?event=${eventId}`, { name: { en: "Beta" } });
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
