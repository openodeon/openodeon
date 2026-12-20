import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let eventId: string;
let editionId: string;

beforeAll(async () => {
  s = await sliceServer("maps-org");
  eventId = (
    await created("/v1/events", {
      name: { en: "Fest" },
      slug: "map-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en", "fr"] },
    })
  ).id;
  editionId = await edition(2027);
  await edition(2028);
});
afterAll(() => s?.close());

function post(path: string, body: unknown) {
  return s.request(path, { method: "POST", cookie: s.cookie, json: body });
}
async function created<T = Record<string, any>>(path: string, body: unknown) {
  const res = await post(path, body);
  expect(res.status, await res.clone().text()).toBe(201);
  return json<T & { id: string; updatedAt: string }>(res);
}
const edition = async (year: number) =>
  (
    await created(`/v1/editions?event=${eventId}`, {
      timeZone: "Europe/Paris",
      name: { en: String(year) },
      startsOn: `${year}-07-09`,
      endsOn: `${year}-07-11`,
      dayStartsAt: "06:00",
    })
  ).id;
async function error(res: Response) {
  return { status: res.status, ...(await json<{ error: Record<string, unknown> }>(res)).error };
}

/** A committed write is served once every older transaction on the cluster has ended. */
async function eventually<T>(get: () => Promise<T>, ok: (t: T) => boolean, ms = 10_000) {
  const until = Date.now() + ms;
  for (;;) {
    const v = await get();
    if (ok(v) || Date.now() > until) return v;
    await new Promise((r) => setTimeout(r, 25));
  }
}

type Feed = {
  collection: string;
  upserts: Record<string, any>[];
  tombstones: { id: string; deletedAt: string }[];
};
/** A whole feed from the start, its pages merged (the limit test leaves 2000 tombstones). */
async function feed(name: string, edition = editionId): Promise<Feed> {
  const out: Feed = { collection: name, upserts: [], tombstones: [] };
  let since = "";
  for (;;) {
    const q = `edition=${edition}&limit=1000${since ? `&since=${since}` : ""}`;
    const res = await s.request(`/v1/feeds/${name}?${q}`);
    expect(res.status, await res.clone().text()).toBe(200);
    const page = await json<Feed & { cursor: string }>(res);
    out.collection = page.collection;
    // A later record of an item replaces an earlier one.
    for (const u of page.upserts) {
      out.tombstones = out.tombstones.filter((t) => t.id !== u.id);
      out.upserts = [...out.upserts.filter((x) => x.id !== u.id), u];
    }
    for (const t of page.tombstones) {
      out.upserts = out.upserts.filter((x) => x.id !== t.id);
      out.tombstones = [...out.tombstones.filter((x) => x.id !== t.id), t];
    }
    since = page.cursor;
    if (page.upserts.length + page.tombstones.length < 1000) return out;
  }
}

/** A published place of the event, in `edition` (null: in none) with a published entry. */
async function place(
  name: string,
  edition: string | null = editionId,
  extra: Record<string, unknown> = {},
  event = eventId,
) {
  const p = await created(`/v1/places?event=${event}`, {
    kind: "stage",
    name: { en: name },
    ...extra,
  });
  if (edition) await enter(p.id, edition);
  return p;
}
const enter = (placeId: string, edition = editionId) =>
  created("/v1/place-entries", { editionId: edition, placeId, status: "published" });
/** Another event of the organization, with one edition. */
async function otherEvent(slug: string) {
  const event = (
    await created("/v1/events", {
      name: { en: "Elsewhere" },
      slug,
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en"] },
    })
  ).id;
  const edition = (
    await created(`/v1/editions?event=${event}`, {
      timeZone: "Europe/Paris",
      name: { en: "2027" },
      startsOn: "2027-07-09",
      endsOn: "2027-07-11",
    })
  ).id;
  return { event, edition };
}
const newMap = (extra: Record<string, unknown> = {}, edition = editionId) =>
  created("/v1/maps", {
    editionId: edition,
    name: { en: "Site" },
    basemap: "none",
    status: "published",
    ...extra,
  });
const point = (lng = 4.83, lat = 45.75) => ({ type: "Point", coordinates: [lng, lat] });

describe("feeds", () => {
  it("serves maps, and a feature only while it, its map and its target are public", async () => {
    const m = await newMap({ name: { en: "Ground", fr: "Terrain" } });
    const stage = await place("Big top", null);
    const f = await created("/v1/map-features", {
      editionId,
      mapId: m.id,
      geometry: point(),
      target: { entity: "place", id: stage.id },
      status: "published",
    });
    // A place is public in an edition once it is in it: until then the feature is a tombstone.
    const before = await eventually(
      () => feed("map-features"),
      (x) => x.tombstones.some((t) => t.id === f.id),
    );
    expect(before.upserts.map((u) => u.id)).not.toContain(f.id);
    const entry = await enter(stage.id);
    const maps = await eventually(
      () => feed("maps"),
      (x) => x.upserts.some((u) => u.id === m.id),
    );
    expect(maps.collection).toBe("maps");
    expect(maps.upserts.find((u) => u.id === m.id)).toMatchObject({ name: "Ground" });
    const served = (x: Feed) => x.upserts.find((u) => u.id === f.id);
    const gone = (x: Feed) => x.tombstones.find((t) => t.id === f.id);
    let feats = await eventually(
      () => feed("map-features"),
      (x) => !!served(x),
    );
    expect(served(feats)).toMatchObject({ mapId: m.id, target: { entity: "place", id: stage.id } });

    // The place's entry in the edition goes back to draft: the feature is a tombstone, at the
    // entry's write. So is it when the place is taken out of the edition.
    const entryDown = await json(await post(`/v1/place-entries/${entry.id}/unpublish`, {}));
    feats = await eventually(
      () => feed("map-features"),
      (x) => !!gone(x),
    );
    expect(gone(feats)!.deletedAt >= (entryDown.updatedAt as string)).toBe(true);
    await post(`/v1/place-entries/${entry.id}/publish`, {});
    feats = await eventually(
      () => feed("map-features"),
      (x) => !!served(x),
    );
    await s.request(`/v1/place-entries/${entry.id}`, { method: "DELETE", cookie: s.cookie });
    feats = await eventually(
      () => feed("map-features"),
      (x) => !!gone(x),
    );
    await post(`/v1/place-entries/${entry.id}/restore`, {});
    feats = await eventually(
      () => feed("map-features"),
      (x) => !!served(x),
    );

    // So does the map.
    const mapDown = await json(await post(`/v1/maps/${m.id}/unpublish`, {}));
    feats = await eventually(
      () => feed("map-features"),
      (x) => !!gone(x),
    );
    expect(gone(feats)!.deletedAt >= (mapDown.updatedAt as string)).toBe(true);
    const mapUp = await json(await post(`/v1/maps/${m.id}/publish`, {}));
    feats = await eventually(
      () => feed("map-features"),
      (x) => !!served(x),
    );
    // The item's time is the latest of the feature's, its map's and its target's.
    expect(served(feats)!.updatedAt >= (mapUp.updatedAt as string)).toBe(true);

    // A deleted target hides the feature, which stays; restoring the target brings it back.
    await s.request(`/v1/places/${stage.id}`, { method: "DELETE", cookie: s.cookie });
    feats = await eventually(
      () => feed("map-features"),
      (x) => !!gone(x),
    );
    // Deleting the place took it out of its editions, and restoring it does not put it back.
    await post(`/v1/places/${stage.id}/restore`, {});
    await post(`/v1/place-entries/${entry.id}/restore`, {});
    feats = await eventually(
      () => feed("map-features"),
      (x) => !!served(x),
    );
    expect(served(feats)).toBeDefined();
  });
});

describe("copying a map", () => {
  it("copies a map with its features into another edition, keeping the places they stand for", async () => {
    const venue = await place("Park", editionId, { kind: "venue" });
    const main = await place("Main stage");
    const tent = await place("Tent");
    const m = await newMap({ placeId: venue.id, basemap: "none", zoom: 16 });
    const fk = await created("/v1/map-features", {
      editionId,
      mapId: m.id,
      geometry: point(),
      target: { entity: "place", id: main.id },
      status: "published",
      icon: "stage",
    });
    await created("/v1/map-features", {
      editionId,
      mapId: m.id,
      geometry: point(4.84, 45.76),
      target: { entity: "place", id: tent.id },
      status: "published",
    });
    await created("/v1/map-features", {
      editionId,
      mapId: m.id,
      geometry: {
        type: "LineString",
        coordinates: [
          [4.83, 45.75],
          [4.84, 45.76],
        ],
      },
      name: { en: "River walk" },
    });
    const year2 = await edition(2029);
    // The main stage is in the new edition already, the tent is not.
    await enter(main.id, year2);

    const res = await post(`/v1/maps/${m.id}/copy`, { editionId: year2 });
    expect(res.status, await res.clone().text()).toBe(201);
    const copy = await json<{ map: Record<string, any>; features: number; scenery: string[] }>(res);
    expect(copy.features).toBe(3);
    expect(copy.scenery).toEqual([]);
    expect(copy.map).toMatchObject({
      editionId: year2,
      status: "draft",
      zoom: 16,
      placeId: venue.id,
    });
    expect(copy.map.id).not.toBe(m.id);
    const list = await json<{ items: Record<string, any>[] }>(
      await s.request(`/v1/map-features?map=${copy.map.id}&sort=position`, { cookie: s.cookie }),
    );
    expect(list.items).toHaveLength(3);
    const of = (placeId: string) => list.items.find((i) => i.target?.id === placeId)!;
    expect(of(main.id)).toMatchObject({
      target: { entity: "place", id: main.id },
      status: fk.status,
      icon: "stage",
    });
    expect(of(tent.id).target).toEqual({ entity: "place", id: tent.id });
    expect(list.items.filter((i) => !i.target).map((i) => i.name.en)).toEqual(["River walk"]);

    // Once the copy is published, the new edition's feed serves the feature of a place that is
    // in the edition, and the other one when its place enters it.
    await post(`/v1/maps/${copy.map.id}/publish`, {});
    const served = (x: Feed, id: string) => x.upserts.some((u) => u.id === id);
    const first = await eventually(
      () => feed("map-features", year2),
      (x) => served(x, of(main.id).id),
    );
    expect(served(first, of(tent.id).id)).toBe(false);
    await enter(tent.id, year2);
    const then = await eventually(
      () => feed("map-features", year2),
      (x) => served(x, of(tent.id).id),
    );
    expect(served(then, of(main.id).id)).toBe(true);

    // Copied into another event, a place is not there: its feature becomes scenery named as the
    // place was, and the map is of the whole event.
    const abroad = await otherEvent("copy-elsewhere");
    const far = await json<{ map: Record<string, any>; features: number; scenery: string[] }>(
      await post(`/v1/maps/${m.id}/copy`, { editionId: abroad.edition }),
    );
    expect(far.map.placeId).toBeUndefined();
    const farList = await json<{ items: Record<string, any>[] }>(
      await s.request(`/v1/map-features?map=${far.map.id}&sort=position`, { cookie: s.cookie }),
    );
    expect(farList.items.every((i) => !i.target)).toBe(true);
    expect(farList.items.map((i) => i.name.en).sort()).toEqual([
      "Main stage",
      "River walk",
      "Tent",
    ]);
    expect([...far.scenery].sort()).toEqual(
      farList.items
        .filter((i) => i.name.en !== "River walk")
        .map((i) => i.id)
        .sort(),
    );

    const missing = await post(`/v1/maps/${crypto.randomUUID()}/copy`, { editionId: year2 });
    expect(await error(missing)).toMatchObject({ status: 404, code: "not_found" });
    const noEdition = await post(`/v1/maps/${m.id}/copy`, { editionId: crypto.randomUUID() });
    expect(await error(noEdition)).toMatchObject({ status: 422, code: "edition_not_found" });
  });
});
