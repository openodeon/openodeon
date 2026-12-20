/**
 * The stats call of an app install through the API: counts added to `stat_hours` by UTC hour,
 * whatever the current edition's time zone, sends that accumulate, and nothing kept that names the
 * install.
 */
import { solveFormChallenge, statHourAt } from "@openodeon/core";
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
});
