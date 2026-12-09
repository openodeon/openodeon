/**
 * The maps' styles: the `maps` feed names a `web` and an `app` style per map and locale,
 * each readable by name at `/v1/map-styles/<name>` as canonical JSON whose sha256 is the name;
 * what a style depends on (the map, its tiles, the live themes, the locale) changes the name, and
 * a change of a live theme's colours moves the event's maps up the feed.
 */
import { createHash } from "node:crypto";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { feedSettled, json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let eventId: string;
let editionId: string;
let mapId: string;

const TILES = "7a11e5000000000000000000000000000000000000000000000000000000c0de";

function request(method: string, path: string, body?: unknown) {
  return s.request(path, { method, cookie: s.cookie, ...(body ? { json: body } : {}) });
}
async function ok<T = Record<string, any>>(res: Response | Promise<Response>): Promise<T> {
  const r = await res;
  expect(r.status, await r.clone().text()).toBeLessThan(300);
  return json<T>(r);
}

async function owner(text: string, values: unknown[] = []): Promise<void> {
  const c = new pg.Client({ connectionString: s.ownerUrl });
  await c.connect();
  try {
    await c.query(text, values);
  } finally {
    await c.end();
  }
}

type MapItem = { id: string; updatedAt: string; styles?: { web?: string; app?: string } };
type Page = { upserts: MapItem[]; cursor: string };

async function maps(locale = "en", since?: string): Promise<Page> {
  await feedSettled(s.pool);
  const q = new URLSearchParams({ edition: editionId, locale, ...(since ? { since } : {}) });
  const res = await s.request(`/v1/feeds/maps?${q}`);
  expect(res.status).toBe(200);
  return json<Page>(res);
}
const item = (page: Page) => page.upserts.find((u) => u.id === mapId);

async function style(name: string) {
  const res = await s.request(`/v1/map-styles/${name}`);
  expect(res.status).toBe(200);
  const text = await res.text();
  return { res, text, style: JSON.parse(text) as Record<string, any> };
}

beforeAll(async () => {
  s = await sliceServer("map-styles-org");
  eventId = (
    await ok(
      request("POST", "/v1/events", {
        name: { en: "Fest" },
        slug: "styled-fest",
        perpetual: false,
        locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
      }),
    )
  ).id;
  editionId = (
    await ok(
      request("POST", `/v1/editions?event=${eventId}`, {
        timeZone: "Europe/Paris",
        name: { en: "2027" },
        startsOn: "2027-07-09",
        endsOn: "2027-07-11",
      }),
    )
  ).id;
  mapId = (
    await ok(
      request("POST", "/v1/maps", {
        editionId,
        name: { en: "Ground" },
        basemap: "streets",
        bounds: { west: 4.826, south: 45.754, east: 4.838, north: 45.762 },
        center: { latitude: 45.7578, longitude: 4.832 },
        zoom: 16,
        status: "published",
      }),
    )
  ).id;
  const home = await ok(
    request("POST", `/v1/pages?event=${eventId}`, {
      slug: { en: "home" },
      title: { en: "Home" },
      status: "published",
    }),
  );
  await ok(
    request("PATCH", `/v1/site?event=${eventId}`, { title: { en: "Fest" }, homePageId: home.id }),
  );
  await ok(request("POST", `/v1/site/publish?event=${eventId}`, {}));
});
afterAll(() => s?.close());

describe("map styles", () => {
  it("names a web and an app style for each map, each readable by its name", async () => {
    const m = item(await maps())!;
    expect(m.styles?.web).toMatch(/^[0-9a-f]{64}$/);
    expect(m.styles?.app).toMatch(/^[0-9a-f]{64}$/);
    expect(m.styles!.web).not.toBe(m.styles!.app);

    const web = await style(m.styles!.web!);
    expect(createHash("sha256").update(web.text).digest("hex")).toBe(m.styles!.web);
    expect(web.res.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(web.res.headers.get("access-control-allow-origin")).toBe("*");
    expect(web.res.headers.get("etag")).toBe(`"${m.styles!.web}"`);
    expect(web.style.glyphs).toMatch(/^\/_\/assets\/map\/[0-9a-f]{10}\/glyphs\/\{fontstack\}/);
    expect(web.style.sprite).toMatch(/^\/_\/assets\/map\/[0-9a-f]{10}\/sprite\/sprite$/);
    expect(web.style.center).toEqual([4.832, 45.7578]);
    // No tile file yet: no streets.
    expect(web.style.sources.basemap).toBeUndefined();

    const app = await style(m.styles!.app!);
    expect(createHash("sha256").update(app.text).digest("hex")).toBe(m.styles!.app);
    expect(app.style.glyphs).toBe("odeon://map/glyphs/{fontstack}/{range}.pbf");
    expect(app.style.sprite).toBe("odeon://map/sprite/sprite");

    const again = await s.request(`/v1/map-styles/${m.styles!.web}`, {
      headers: { "if-none-match": `"${m.styles!.web}"` },
    });
    expect(again.status).toBe(304);
    expect((await s.request(`/v1/map-styles/${"0".repeat(64)}`)).status).toBe(404);
    expect((await s.request("/v1/map-styles/nope")).status).toBe(404);
  });

  it("draws streets once the tile file is ready, with each surface's URL, and labels in the feed's locale", async () => {
    const before = item(await maps())!;
    await owner(`UPDATE maps SET tiles = $1 WHERE id = $2`, [
      JSON.stringify({ state: "ready", name: TILES, attribution: "© OpenStreetMap contributors" }),
      mapId,
    ]);
    const en = item(await maps())!;
    expect(en.updatedAt > before.updatedAt).toBe(true);
    expect(en.styles!.web).not.toBe(before.styles!.web);
    const web = (await style(en.styles!.web!)).style;
    expect(web.sources.basemap).toMatchObject({
      type: "vector",
      url: `pmtiles:///_/map/${s.orgId}/${TILES}.pmtiles`,
      attribution: "© OpenStreetMap contributors",
    });
    const app = (await style(en.styles!.app!)).style;
    expect(app.sources.basemap.url).toBe(`pmtiles://odeon://map-tiles/${s.orgId}/${TILES}.pmtiles`);

    // Each locale's feed names its own styles; the item's time is the row's.
    const fr = item(await maps("fr"))!;
    expect(fr.updatedAt).toBe(en.updatedAt);
    expect(fr.styles!.web).not.toBe(en.styles!.web);
    expect(JSON.stringify((await style(fr.styles!.web!)).style)).toContain("name:fr");
  });

  it("serves the maps again under new names when a live theme's colours change", async () => {
    const { cursor } = await maps();
    const start = item(await maps())!;

    // A publish that keeps the colours touches nothing.
    await ok(request("PATCH", `/v1/site?event=${eventId}`, { title: { en: "Styled fest" } }));
    await ok(request("POST", `/v1/site/publish?event=${eventId}`, {}));
    expect(item(await maps("en", cursor))).toBeUndefined();

    // The site's primary colour: the web style changes, the app's does not.
    const site = await ok<{ theme: Record<string, any> }>(
      request("GET", `/v1/site?event=${eventId}`),
    );
    await ok(
      request("PATCH", `/v1/site?event=${eventId}`, {
        theme: { ...site.theme, colors: { ...site.theme.colors, primary: "#2255ee" } },
      }),
    );
    await ok(request("POST", `/v1/site/publish?event=${eventId}`, {}));
    const published = await maps("en", cursor);
    const after = item(published)!;
    expect(after.updatedAt > start.updatedAt).toBe(true);
    expect(after.styles!.web).not.toBe(start.styles!.web);
    expect(after.styles!.app).toBe(start.styles!.app);
    expect(JSON.stringify((await style(after.styles!.web!)).style)).toContain("#2255ee");

    // Rolling back brings the first colours, and the first name, back.
    const versions = await ok<{ items: { version: number }[] }>(
      request("GET", `/v1/site-versions?event=${eventId}`),
    );
    const first = Math.min(...versions.items.map((v) => v.version));
    await ok(request("POST", `/v1/site/rollback?event=${eventId}`, { version: first }));
    const back = item(await maps("en", published.cursor))!;
    expect(back.styles!.web).toBe(start.styles!.web);

    // The app's palette: the app style changes.
    const app = await ok<{ theme: Record<string, any> }>(
      request("GET", `/v1/app?event=${eventId}`),
    );
    await ok(
      request("PATCH", `/v1/app?event=${eventId}`, {
        theme: { ...app.theme, colors: { ...app.theme.colors, primary: "#117733" } },
      }),
    );
    await ok(request("POST", `/v1/app/publish?event=${eventId}`, {}));
    const appStyled = item(await maps("en", published.cursor))!;
    expect(appStyled.styles!.app).not.toBe(start.styles!.app);
    expect(JSON.stringify((await style(appStyled.styles!.app!)).style)).toContain("#117733");
  });
});
