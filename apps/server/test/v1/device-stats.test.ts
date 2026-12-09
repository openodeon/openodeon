/**
 * The stats call of an app install through the API: counts added to `stat_hours` by UTC
 * hour, whatever the current edition's time zone, sends that accumulate, every limit refused with its
 * `field`, the secret, the install's rate limit, nothing kept that names the install, and an app
 * whose `measurement` is `off` adding nothing.
 */
import { solveFormChallenge, statHourAt } from "@openodeon/core";
import { STAT_COUNT_MAX, STAT_SECONDS_MAX } from "@openodeon/schema";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fakeTransport } from "../../src/push/index.ts";
import { localFiles, testServer } from "../helpers.ts";

// Fourteen hours ahead of UTC: a server that read hours in the edition's zone would refuse the
// current UTC hour.
const TIME_ZONE = "Pacific/Kiritimati";
const PARTNER = "00000000-0000-4000-8000-0000000000b1";

type Server = Awaited<ReturnType<typeof testServer>>;
let s: Server;
let owner: pg.Pool;
let cookie: string;
let eventId: string;

type Body = Record<string, any>;
async function call(
  method: string,
  path: string,
  o: { json?: unknown; as?: string; secret?: string; body?: string } = {},
) {
  const headers: Record<string, string> = {};
  if (o.secret) headers.authorization = `Bearer ${o.secret}`;
  if (o.body !== undefined) headers["content-type"] = "application/json";
  const res = await s.request(path, {
    method,
    headers,
    ...(o.as !== undefined ? { cookie: o.as } : {}),
    ...(o.json !== undefined ? { json: o.json } : {}),
    ...(o.body !== undefined ? { body: o.body } : {}),
  });
  const text = await res.text();
  return { status: res.status, res, body: (text ? JSON.parse(text) : {}) as Body };
}
const rows = async (q: string, v: unknown[] = []) => (await owner.query(q, v)).rows as Body[];

async function register() {
  const ch = await call("GET", `/v1/devices/challenge?event=${eventId}`);
  const pow = await solveFormChallenge(ch.body.challenge, ch.body.bits);
  const r = await call("POST", `/v1/devices?event=${eventId}`, {
    json: { pow, platform: "android", appVersion: "1.0.0", locale: "en" },
  });
  expect(r.status, JSON.stringify(r.body)).toBe(201);
  return { id: r.body.id as string, secret: r.body.secret as string };
}

/** The UTC hour `delta` hours from now. */
function hourFrom(delta: number): string {
  const now = Date.parse(`${statHourAt()}:00:00Z`);
  return new Date(now + delta * 3_600_000).toISOString().slice(0, 13);
}

const stats = (d: { id: string; secret: string }, json: unknown) =>
  call("POST", `/v1/devices/${d.id}/stats`, { secret: d.secret, json });

async function counters() {
  return rows(
    `
    SELECT to_char(hour AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24') AS hour, metric, kind, ref_id,
      count::int, daily_uniques::int, new_uniques::int
    FROM stat_hours WHERE event_id = $1 AND surface = 'app'
    ORDER BY hour, metric, kind, ref_id`,
    [eventId],
  );
}

beforeAll(async () => {
  s = await testServer(localFiles(), {
    config: { authSecret: "stats-test-secret-stats-test-secret-0123", push: { powBits: 8 } },
    pushTransport: fakeTransport(),
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  cookie = await s.signIn("owner@stats.test");
  await s.createOrg(cookie, "stats-org");
  const ev = await call("POST", "/v1/events", {
    as: cookie,
    json: {
      name: { en: "Fest" },
      slug: "stats-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en"] },
    },
  });
  eventId = ev.body.id;
  // Hours are counted in the zone of the event's current edition.
  await call("POST", `/v1/editions?event=${eventId}`, {
    as: cookie,
    json: {
      name: { en: "Now" },
      timeZone: TIME_ZONE,
      startsOn: "2020-01-01",
      endsOn: "2999-12-31",
    },
  });
});
afterAll(async () => {
  await owner?.end();
  await s?.close();
});

describe("the stats call", () => {
  it("adds counts by UTC hour, accumulating over sends, and keeps no install id", async () => {
    const d = await register();
    const now = hourFrom(0);
    const body = {
      v: 1,
      hours: [
        {
          hour: now,
          counts: [
            { m: "session", n: 2, d: 1, f: 1 },
            { m: "session_seconds", n: 540 },
            { m: "impression", k: "partner", id: PARTNER, n: 3, d: 1, f: 1 },
            { m: "screen_view", k: "screen", id: "schedule", n: 4 },
          ],
        },
      ],
    };
    const first = await stats(d, body);
    expect(first.status, JSON.stringify(first.body)).toBe(204);
    const second = await stats(d, {
      v: 1,
      hours: [
        {
          hour: now,
          counts: [
            { m: "session", n: 1, d: 0, f: 0 },
            { m: "impression", k: "partner", id: PARTNER, n: 2 },
          ],
        },
      ],
    });
    expect(second.status).toBe(204);
    // A second install's first session of the day.
    expect((await stats(await register(), body)).status).toBe(204);

    expect(await counters()).toEqual([
      {
        hour: now,
        metric: "impression",
        kind: "partner",
        ref_id: PARTNER,
        count: 8,
        daily_uniques: 2,
        new_uniques: 2,
      },
      {
        hour: now,
        metric: "screen_view",
        kind: "screen",
        ref_id: "schedule",
        count: 8,
        daily_uniques: 0,
        new_uniques: 0,
      },
      {
        hour: now,
        metric: "session",
        kind: "",
        ref_id: "",
        count: 5,
        daily_uniques: 2,
        new_uniques: 2,
      },
      {
        hour: now,
        metric: "session_seconds",
        kind: "",
        ref_id: "",
        count: 1080,
        daily_uniques: 0,
        new_uniques: 0,
      },
    ]);

    // Nothing that names the install, and no log line with the counts.
    const stored = JSON.stringify(
      await rows("SELECT * FROM stat_hours WHERE event_id = $1", [eventId]),
    );
    expect(stored).not.toContain(d.id);
    const columns = await rows(
      "SELECT table_name, column_name FROM information_schema.columns WHERE table_name = 'stat_hours' AND column_name LIKE '%device%'",
    );
    expect(columns).toEqual([]);
    const logged = JSON.stringify(s.logs);
    expect(logged).not.toContain("session_seconds");
    expect(logged).not.toContain(PARTNER);
  });

  it("takes the UTC hours of the last seven days up to one hour ahead", async () => {
    const d = await register();
    const at = (hour: string) => ({ v: 1, hours: [{ hour, counts: [{ m: "map_open", n: 1 }] }] });
    expect((await stats(d, at(hourFrom(1)))).status).toBe(204);
    expect((await stats(d, at(hourFrom(-7 * 24)))).status).toBe(204);
    for (const hour of [hourFrom(2), hourFrom(-7 * 24 - 1)]) {
      const r = await stats(d, {
        v: 1,
        hours: [
          { hour: hourFrom(0), counts: [{ m: "map_open", n: 1 }] },
          { hour, counts: [{ m: "map_open", n: 1 }] },
        ],
      });
      expect(r.status).toBe(400);
      expect(r.body.error).toEqual({ code: "invalid_body", field: "hours.1.hour" });
    }
    // A refused call adds nothing, not even its hours that were in the window.
    const [row] = await rows(
      "SELECT sum(count)::int AS n FROM stat_hours WHERE event_id = $1 AND metric = 'map_open'",
      [eventId],
    );
    expect(row!.n).toBe(2);
  });

  it("refuses each limit with its field", async () => {
    const d = await register();
    const hour = hourFrom(0);
    const one = (c: Record<string, unknown>) => ({ v: 1, hours: [{ hour, counts: [c] }] });
    const cases: [unknown, string][] = [
      [{ v: 2, hours: [{ hour, counts: [{ m: "session", n: 1 }] }] }, "v"],
      [{ v: 1, hours: [] }, "hours"],
      [
        { v: 1, hours: [{ hour: "2026-02-30T10", counts: [{ m: "session", n: 1 }] }] },
        "hours.0.hour",
      ],
      [
        { v: 1, hours: [{ hour: "2026-07-03T24", counts: [{ m: "session", n: 1 }] }] },
        "hours.0.hour",
      ],
      [one({ m: "session", n: STAT_COUNT_MAX + 1 }), "hours.0.counts.0.n"],
      [one({ m: "session", n: -1 }), "hours.0.counts.0.n"],
      [one({ m: "session", n: 1.5 }), "hours.0.counts.0.n"],
      [one({ m: "session_seconds", n: STAT_SECONDS_MAX + 1 }), "hours.0.counts.0.n"],
      [one({ m: "view", k: "session", id: "x".repeat(65), n: 1 }), "hours.0.counts.0.id"],
      [one({ m: "view", k: "session", id: "a b", n: 1 }), "hours.0.counts.0.id"],
      [one({ m: "view", k: "session", n: 1 }), "hours.0.counts.0.id"],
      [one({ m: "session", id: "x", n: 1 }), "hours.0.counts.0.id"],
      [one({ m: "impression", k: "promo_slot", id: PARTNER, n: 1 }), "hours.0.counts.0.id"],
      [one({ m: "click", k: "promo_slot", id: `${PARTNER}:stage`, n: 1 }), "hours.0.counts.0.id"],
      [one({ m: "impression", k: "promo", id: `${PARTNER}:lineup`, n: 1 }), "hours.0.counts.0.id"],
      [one({ m: "view", k: "promo", id: PARTNER, n: 1 }), "hours.0.counts.0.k"],
      [one({ m: "view", k: "screen", id: "x", n: 1 }), "hours.0.counts.0.k"],
      [one({ m: "page_view", k: "page", id: "x", n: 1 }), "hours.0.counts.0.k"],
      [one({ m: "referrer", n: 1 }), "hours.0.counts.0.m"],
      [one({ m: "nope", n: 1 }), "hours.0.counts.0.m"],
      [one({ m: "session", n: 1, d: 2 }), "hours.0.counts.0.d"],
      [one({ m: "session", n: 1, f: 2 }), "hours.0.counts.0.f"],
      [
        {
          v: 1,
          hours: [
            { hour, counts: Array.from({ length: 150 }, () => ({ m: "session", n: 1 })) },
            {
              hour: hourFrom(-1),
              counts: Array.from({ length: 51 }, () => ({ m: "session", n: 1 })),
            },
          ],
        },
        "hours",
      ],
    ];
    for (const [json, field] of cases) {
      const r = await stats(d, json);
      expect(r.status, JSON.stringify(json).slice(0, 200)).toBe(400);
      expect(r.body.error).toEqual({ code: "invalid_body", field });
    }
    // 200 counts are taken.
    const full = await stats(d, {
      v: 1,
      hours: [{ hour, counts: Array.from({ length: 200 }, () => ({ m: "ticket_click", n: 1 })) }],
    });
    expect(full.status).toBe(204);
    // Over 16 KB is refused before it is read.
    const big = await call("POST", `/v1/devices/${d.id}/stats`, {
      secret: d.secret,
      body: JSON.stringify({ v: 1, hours: [], pad: "x".repeat(16 * 1024) }),
    });
    expect(big.status).toBe(413);
    expect(big.body.error.code).toBe("payload_too_large");
  });

  it("takes a promo's counts by its id and by its slot", async () => {
    const d = await register();
    const hour = hourFrom(0);
    const promo = "9b0a0000-0000-4000-8000-0000000000b2";
    const r = await stats(d, {
      v: 1,
      hours: [
        {
          hour,
          counts: [
            { m: "impression", k: "promo", id: promo, n: 3, d: 1, f: 1 },
            { m: "impression", k: "promo_slot", id: `${promo}:session`, n: 3, d: 1, f: 1 },
            { m: "click", k: "promo", id: promo, n: 1 },
            { m: "click", k: "promo_slot", id: `${promo}:session`, n: 1 },
          ],
        },
      ],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(204);
    const got = await rows(
      `SELECT metric, kind, ref_id, count::int AS count FROM stat_hours
       WHERE event_id = $1 AND kind LIKE 'promo%' ORDER BY metric, kind`,
      [eventId],
    );
    expect(got).toEqual([
      { metric: "click", kind: "promo", ref_id: promo, count: 1 },
      { metric: "click", kind: "promo_slot", ref_id: `${promo}:session`, count: 1 },
      { metric: "impression", kind: "promo", ref_id: promo, count: 3 },
      { metric: "impression", kind: "promo_slot", ref_id: `${promo}:session`, count: 3 },
    ]);
  });

  it("takes a promo's counts on the search, favorites and More screens", async () => {
    const d = await register();
    const promo = "9b0a0000-0000-4000-8000-0000000000b3";
    const slots = ["search", "favorites", "more"];
    const r = await stats(d, {
      v: 1,
      hours: [
        {
          hour: hourFrom(0),
          counts: slots.flatMap((slot) => [
            { m: "impression", k: "promo_slot", id: `${promo}:${slot}`, n: 2 },
            { m: "click", k: "promo_slot", id: `${promo}:${slot}`, n: 1 },
          ]),
        },
      ],
    });
    expect(r.status, JSON.stringify(r.body)).toBe(204);
    const got = await rows(
      `SELECT metric, ref_id, count::int AS count FROM stat_hours
       WHERE event_id = $1 AND kind = 'promo_slot' AND ref_id LIKE $2 ORDER BY metric, ref_id`,
      [eventId, `${promo}:%`],
    );
    expect(got).toEqual([
      { metric: "click", ref_id: `${promo}:favorites`, count: 1 },
      { metric: "click", ref_id: `${promo}:more`, count: 1 },
      { metric: "click", ref_id: `${promo}:search`, count: 1 },
      { metric: "impression", ref_id: `${promo}:favorites`, count: 2 },
      { metric: "impression", ref_id: `${promo}:more`, count: 2 },
      { metric: "impression", ref_id: `${promo}:search`, count: 2 },
    ]);
  });

  it("needs the install's secret", async () => {
    const d = await register();
    const body = { v: 1, hours: [{ hour: hourFrom(0), counts: [{ m: "session", n: 1 }] }] };
    for (const secret of [undefined, "wrong", d.secret + "x"]) {
      const r = await call("POST", `/v1/devices/${d.id}/stats`, { secret, json: body });
      expect(r.status).toBe(401);
      expect(r.body.error.code).toBe("device_unauthorized");
    }
    const other = await register();
    const r = await call("POST", `/v1/devices/${d.id}/stats`, { secret: other.secret, json: body });
    expect(r.status).toBe(401);
  });

  it("counts against the install's 120 calls in 10 minutes", async () => {
    const d = await register();
    const body = {
      v: 1,
      hours: [{ hour: hourFrom(0), counts: [{ m: "push_open", k: "push", id: "n1", n: 1 }] }],
    };
    expect((await stats(d, body)).status).toBe(204);
    for (let i = 0; i < 119; i++) {
      expect((await call("GET", `/v1/devices/${d.id}`, { secret: d.secret })).status).toBe(200);
    }
    const r = await stats(d, body);
    expect(r.status).toBe(429);
    expect(r.body.error.code).toBe("rate_limited");
    expect(Number(r.res.headers.get("retry-after"))).toBeGreaterThan(0);
    const [row] = await rows(
      "SELECT sum(count)::int AS n FROM stat_hours WHERE event_id = $1 AND metric = 'push_open'",
      [eventId],
    );
    expect(row!.n).toBe(1);
  });

  it("counts calls of installs that exist only: an unknown id is 401, never 429", async () => {
    const id = crypto.randomUUID();
    for (let i = 0; i < 125; i++) {
      const r = await call("GET", `/v1/devices/${id}`, { secret: "x".repeat(43) });
      expect(r.status).toBe(401);
      expect(r.body.error.code).toBe("device_unauthorized");
    }
  });

  it("answers 204 and adds nothing while the live app's measurement is off", async () => {
    const d = await register();
    const patched = await call("PATCH", `/v1/app?event=${eventId}`, {
      as: cookie,
      json: { measurement: "off" },
    });
    expect(patched.status, JSON.stringify(patched.body)).toBe(200);
    // The draft alone changes nothing: installs run the live version.
    const body = {
      v: 1,
      hours: [{ hour: hourFrom(0), counts: [{ m: "click", k: "partner", id: PARTNER, n: 1 }] }],
    };
    expect((await stats(d, body)).status).toBe(204);
    const published = await call("POST", `/v1/app/publish?event=${eventId}`, {
      as: cookie,
      json: {},
    });
    expect(published.status, JSON.stringify(published.body)).toBe(200);
    expect((await stats(d, body)).status).toBe(204);
    const [row] = await rows(
      "SELECT sum(count)::int AS n FROM stat_hours WHERE event_id = $1 AND metric = 'click' AND kind = 'partner'",
      [eventId],
    );
    expect(row!.n).toBe(1);
    // The hours are still checked.
    const late = await stats(d, {
      v: 1,
      hours: [{ hour: hourFrom(3), counts: [{ m: "session", n: 1 }] }],
    });
    expect(late.body.error).toEqual({ code: "invalid_body", field: "hours.0.hour" });
  });
});
