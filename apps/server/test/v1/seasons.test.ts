/**
 * Seasons through /v1: only a venue has them and two never overlap; the feed and the snapshot
 * serve them; the sessions list filters by days, by season, by whether a session is over and by
 * how far it is scheduled.
 */
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { feedSettled, json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let venueId: string;
let editionId: string;

const req = (path: string, method = "GET", body?: unknown) =>
  s.request(path, { method, cookie: s.cookie, ...(body ? { json: body } : {}) });

async function created<T = { id: string; updatedAt: string }>(path: string, body: unknown) {
  const res = await req(path, "POST", body);
  expect(res.status, await res.clone().text()).toBe(201);
  return json<T & { id: string; updatedAt: string }>(res);
}

const locales = { defaultLocale: "en", enabledLocales: ["en"] };

beforeAll(async () => {
  s = await sliceServer("seasons-org");
  const venue = await created<{ resolvedEditionId: string }>("/v1/events", {
    name: { en: "The Hall" },
    slug: "the-hall",
    perpetual: true,
    locales,
    edition: { timeZone: "Europe/Paris", dayStartsAt: "06:00" },
  });
  venueId = venue.id;
  editionId = venue.resolvedEditionId;
});
afterAll(() => s?.close());

describe("seasons", () => {
  it("exist only on a venue, and two live seasons of an event never overlap", async () => {
    const fest = await created("/v1/events", {
      name: { en: "Fest" },
      slug: "a-fest",
      perpetual: false,
      locales,
    });
    const onFest = await req(`/v1/seasons?event=${fest.id}`, "POST", {
      name: { en: "2026/27" },
      startsOn: "2026-09-01",
      endsOn: "2027-06-30",
    });
    expect(onFest.status).toBe(422);
    expect(await json(onFest)).toEqual({ error: { code: "season_venue_only", field: "eventId" } });

    const backwards = await req(`/v1/seasons?event=${venueId}`, "POST", {
      name: { en: "Backwards" },
      startsOn: "2027-06-30",
      endsOn: "2026-09-01",
    });
    expect(backwards.status).toBe(400);
    expect(await json(backwards)).toMatchObject({
      error: { code: "invalid_body", field: "endsOn" },
    });

    const season = await created(`/v1/seasons?event=${venueId}`, {
      name: { en: "2026/27" },
      startsOn: "2026-09-01",
      endsOn: "2027-06-30",
    });
    const overlapping = await req(`/v1/seasons?event=${venueId}`, "POST", {
      name: { en: "Summer" },
      startsOn: "2027-06-30",
      endsOn: "2027-08-31",
    });
    expect(overlapping.status).toBe(409);
    expect(await json(overlapping)).toEqual({
      error: { code: "season_overlap", field: "startsOn" },
    });
    const summer = await created(`/v1/seasons?event=${venueId}`, {
      name: { en: "Summer" },
      startsOn: "2027-07-01",
      endsOn: "2027-08-31",
    });
    // Moving a season onto another one is refused too; its own days are not an overlap.
    const moved = await req(`/v1/seasons/${summer.id}`, "PATCH", { startsOn: "2027-06-01" });
    expect(moved.status).toBe(409);
    expect((await req(`/v1/seasons/${season.id}`, "PATCH", { name: { en: "26/27" } })).status).toBe(
      200,
    );

    // A deleted season leaves its days free; restoring it over a new one is refused.
    expect((await req(`/v1/seasons/${summer.id}`, "DELETE")).status).toBe(204);
    const late = await created(`/v1/seasons?event=${venueId}`, {
      name: { en: "Late summer" },
      startsOn: "2027-08-01",
      endsOn: "2027-08-31",
    });
    const restored = await req(`/v1/seasons/${summer.id}/restore`, "POST");
    expect(restored.status).toBe(409);
    expect((await req(`/v1/seasons/${late.id}`, "DELETE")).status).toBe(204);

    const list = await json<{ items: { name: Record<string, string> }[] }>(
      await req(`/v1/seasons?event=${venueId}`),
    );
    expect(list.items.map((x) => x.name.en)).toEqual(["26/27"]);

    // The feed serves the event's seasons to every edition, and the snapshot lists them.
    await feedSettled(s.pool);
    const feed = await json<{ upserts: Record<string, unknown>[] }>(
      await s.request(`/v1/feeds/seasons?edition=${editionId}`),
    );
    expect(feed.upserts).toEqual([
      expect.objectContaining({
        id: season.id,
        name: "26/27",
        startsOn: "2026-09-01",
        endsOn: "2027-06-30",
      }),
    ]);
    const pointer = await json<{ name: string }>(
      await s.request(`/v1/snapshots/current?event=${venueId}`),
    );
    const snapshot = await json<{ event: { seasons?: unknown } }>(
      await s.request(`/v1/snapshots/${pointer.name}`),
    );
    expect(snapshot.event.seasons).toEqual({
      [season.id]: { name: "26/27", startsOn: "2026-09-01", endsOn: "2027-06-30" },
    });
  });

  it("filter the sessions list with the days, the season, whether they are over, their timing, place and category", async () => {
    const session = (title: string, timing: Record<string, string>) =>
      created(`/v1/sessions`, { editionId, label: { en: title }, ...timing });
    // Paris, days starting at 06:00.
    await session("Old", {
      startsAt: "2020-03-05T19:00:00Z",
      endsAt: "2020-03-05T21:00:00Z",
    });
    await session("Night", { startsAt: "2098-05-02T02:00:00Z" });
    await session("May", { startsAt: "2098-05-02T18:00:00Z" });
    await session("Day only", { day: "2098-05-03" });
    await session("Unscheduled", {});
    const season = await created(`/v1/seasons?event=${venueId}`, {
      name: { en: "2097/98" },
      startsOn: "2097-09-01",
      endsOn: "2098-05-01",
    });

    const titles = async (q: string) => {
      const res = await req(`/v1/sessions?edition=${editionId}&sort=startsAt&${q}`);
      expect(res.status, await res.clone().text()).toBe(200);
      return (await json<{ items: { label: { en: string } }[] }>(res)).items.map((x) => x.label.en);
    };
    // 04:00 in Paris on 2 May belongs to 1 May.
    expect(await titles("from=2098-05-02")).toEqual(["May", "Day only"]);
    expect(await titles("to=2098-05-01")).toEqual(["Old", "Night"]);
    expect(await titles("from=2098-05-01&to=2098-05-02")).toEqual(["Night", "May"]);
    expect(await titles(`season=${season.id}`)).toEqual(["Night"]);
    expect(await titles("season=00000000-0000-4000-8000-000000000000")).toEqual([]);
    expect(await titles("when=past")).toEqual(["Old"]);
    // Upcoming is everything not over, a session still to be scheduled included.
    expect(await titles("when=upcoming")).toEqual(["Night", "May", "Day only", "Unscheduled"]);
    expect(await titles("timing=timed")).toEqual(["Old", "Night", "May"]);
    expect(await titles("timing=day")).toEqual(["Day only"]);
    expect(await titles("timing=none")).toEqual(["Unscheduled"]);

    const room = await created(`/v1/places?event=${venueId}`, {
      name: { en: "Studio" },
      kind: "room",
    });
    const jazz = await created(`/v1/categories?event=${venueId}`, { name: { en: "Jazz" } });
    await session("In the studio", { day: "2098-05-04", placeId: room.id });
    await session("Jazz night", { day: "2098-05-04", categoryId: jazz.id });
    expect(await titles(`place=${room.id}`)).toEqual(["In the studio"]);
    expect(await titles(`category=${jazz.id}`)).toEqual(["Jazz night"]);
    expect(await titles("place=00000000-0000-4000-8000-000000000000")).toEqual([]);

    for (const bad of ["from=2098-5-1", "to=2098-02-30", "when=soon", "timing=later"]) {
      const res = await req(`/v1/sessions?edition=${editionId}&${bad}`);
      expect(res.status, bad).toBe(400);
      expect(await json(res)).toEqual({
        error: { code: "invalid_query", field: bad.split("=")[0] },
      });
    }
  });
});
