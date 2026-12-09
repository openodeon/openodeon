/**
 * The map through /v1: maps and features with the rules the schema leaves to the API
 * (rounding, targets, one feature per target, the feature limit, the server's `tiles`, deleting a
 * map), their feeds and the public-state rule of a feature, overlays as media uses, and copying a
 * map into another edition.
 */
import { resourceCatalog } from "@openodeon/core";
import { MAP_FEATURES_MAX } from "@openodeon/schema";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { json, sliceServer, type SliceServer } from "./helpers.ts";

let s: SliceServer;
let eventId: string;
let editionId: string;
let otherEdition: string;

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
  otherEdition = await edition(2028);
});
afterAll(() => s?.close());

function post(path: string, body: unknown) {
  return s.request(path, { method: "POST", cookie: s.cookie, json: body });
}
function patch(path: string, body: unknown) {
  return s.request(path, { method: "PATCH", cookie: s.cookie, json: body });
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

async function ownerQuery<T>(text: string, values: unknown[] = []): Promise<T[]> {
  const c = new pg.Client({ connectionString: s.ownerUrl });
  await c.connect();
  try {
    return (await c.query(text, values)).rows as T[];
  } finally {
    await c.end();
  }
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

describe("maps", () => {
  it("rounds coordinates to 7 decimals before validating", async () => {
    const m = await newMap({
      bounds: { west: 4.8260000001, south: 45.754, east: 4.83800000049, north: 45.762 },
      center: { latitude: 45.75780000001, longitude: 4.832 },
      view: { west: 4.83000000004, south: 45.756, east: 4.834, north: 45.76000000001 },
    });
    expect(m.bounds).toEqual({ west: 4.826, south: 45.754, east: 4.838, north: 45.762 });
    expect(m.center).toEqual({ latitude: 45.7578, longitude: 4.832 });
    expect(m.view).toEqual({ west: 4.83, south: 45.756, east: 4.834, north: 45.76 });
    const r = await patch(`/v1/maps/${m.id}`, {
      bounds: { west: 4.0000000001, south: 45, east: 5.5, north: 46 },
    });
    // Rounded, then refused for its size: the schema's rule, after the API's rounding.
    expect(await error(r)).toMatchObject({ status: 400, code: "invalid_body", field: "bounds" });
  });

  it("keeps `tiles` the server's: a client never writes it", async () => {
    const m = await newMap({ tiles: { state: "ready" } });
    expect(m.tiles).toBeUndefined();
    const tiles = { state: "ready", name: "a".repeat(64), size: 10 };
    await ownerQuery("UPDATE maps SET tiles = $1 WHERE id = $2", [tiles, m.id]);
    // Not part of the update input: what a client sends for it is left out.
    const r = await json(
      await patch(`/v1/maps/${m.id}`, { tiles: { state: "none" }, name: { en: "Ground" } }),
    );
    expect(r).toMatchObject({ name: { en: "Ground" }, tiles });
    // Nor of the create input, in the catalog MCP tools and the SDK read.
    const ops = resourceCatalog().resources.find((x) => x.name === "maps")!.operations;
    const input = (name: string) => JSON.stringify(ops.find((o) => o.name === name)!.input);
    expect(input("create")).toContain('"basemap"');
    expect(input("create")).not.toContain('"tiles"');
    expect(input("update")).not.toContain('"tiles"');
  });

  it("names a venue of its own event, whatever the editions the place is in", async () => {
    const hall = await place("Hall", otherEdition, { kind: "venue" });
    expect((await newMap({ placeId: hall.id })).placeId).toBe(hall.id);
    const other = await otherEvent("venue-elsewhere");
    const elsewhere = await place("Elsewhere", null, {}, other.event);
    const r = await post("/v1/maps", {
      editionId,
      name: { en: "Hall" },
      basemap: "none",
      placeId: elsewhere.id,
    });
    expect(await error(r)).toMatchObject({
      status: 422,
      code: "reference_not_found",
      field: "placeId",
    });
  });

  it("counts an overlay's image as a use of it", async () => {
    const [file] = await ownerQuery<{ id: string }>(
      `INSERT INTO files (org_id, key, content_type, size, sha256)
       VALUES ($1, $1 || '/plan', 'image/png', 1, 'x') RETURNING id`,
      [s.orgId],
    );
    const [media] = await ownerQuery<{ id: string }>(
      `INSERT INTO media (org_id, file_id, content_type, size, schema_version)
       VALUES ($1, $2, 'image/png', 1, 1) RETURNING id`,
      [s.orgId, file!.id],
    );
    const corners = [
      [4.82, 45.76],
      [4.84, 45.76],
      [4.84, 45.75],
      [4.82, 45.75],
    ];
    const bad = await post("/v1/maps", {
      editionId,
      name: { en: "Hall" },
      basemap: "none",
      overlays: [{ id: "plan", imageId: crypto.randomUUID(), corners }],
    });
    expect(await error(bad)).toMatchObject({
      status: 422,
      code: "reference_not_found",
      field: "overlays",
    });
    const m = await newMap({
      overlays: [
        { id: "plan", imageId: media!.id, corners: [[4.820000004, 45.76], ...corners.slice(1)] },
      ],
    });
    expect(m.overlays[0].corners[0]).toEqual([4.82, 45.76]);
    const usage = await json<{ items: { resource: string; id: string; field: string }[] }>(
      await s.request(`/v1/media/${media!.id}/usage`, { cookie: s.cookie }),
    );
    expect(usage.items).toEqual([
      expect.objectContaining({ resource: "maps", id: m.id, field: "overlays" }),
    ]);
  });
});

describe("map features", () => {
  it("rounds a geometry and closes a polygon's ring", async () => {
    const m = await newMap();
    const f = await created("/v1/map-features", {
      editionId,
      mapId: m.id,
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [4.83000000004, 45.75],
            [4.831, 45.75],
            [4.831, 45.751],
          ],
        ],
      },
      name: { en: "Lawn" },
    });
    expect(f.geometry.coordinates[0]).toEqual([
      [4.83, 45.75],
      [4.831, 45.75],
      [4.831, 45.751],
      [4.83, 45.75],
    ]);
    expect(f.status).toBe("draft");
    // A polygon with a hole is refused, rounding or not.
    const r = await post("/v1/map-features", {
      editionId,
      mapId: m.id,
      geometry: {
        type: "Polygon",
        coordinates: [f.geometry.coordinates[0], f.geometry.coordinates[0]],
      },
    });
    expect(await error(r)).toMatchObject({ status: 400, field: "geometry.coordinates" });
  });

  it("checks the map and the target: a map of the edition, a place of the event or an item of the named collection", async () => {
    const m = await newMap();
    const other = await newMap({}, otherEdition);
    const wrongMap = await post("/v1/map-features", {
      editionId,
      mapId: other.id,
      geometry: point(),
    });
    expect(await error(wrongMap)).toMatchObject({
      status: 422,
      code: "reference_not_found",
      field: "mapId",
    });

    // A place of the event is a target wherever it is, in this edition or not.
    const nextYear = await place("Next year's stage", otherEdition);
    const early = await created("/v1/map-features", {
      editionId,
      mapId: m.id,
      geometry: point(),
      target: { entity: "place", id: nextYear.id },
    });
    expect(early.target).toEqual({ entity: "place", id: nextYear.id });
    const abroad = await otherEvent("target-elsewhere");
    const elsewhere = await place("Another event's stage", null, {}, abroad.event);
    const wrongPlace = await post("/v1/map-features", {
      editionId,
      mapId: m.id,
      geometry: point(),
      target: { entity: "place", id: elsewhere.id },
    });
    expect(await error(wrongPlace)).toMatchObject({
      status: 422,
      code: "reference_not_found",
      field: "target",
    });

    const booths = await created(`/v1/collections?event=${eventId}`, {
      key: "booths",
      name: { en: "Booths" },
      jsonSchema: { type: "object", properties: { label: { type: "string" } } },
    });
    const booth = await created("/v1/collection-items", {
      collectionId: booths.id,
      data: { label: "A1" },
      status: "published",
    });
    const wrongKey = await post("/v1/map-features", {
      editionId,
      mapId: m.id,
      geometry: point(),
      target: { entity: "collection:stands", id: booth.id },
    });
    expect(await error(wrongKey)).toMatchObject({
      status: 422,
      code: "reference_not_found",
      field: "target",
    });
    const f = await created("/v1/map-features", {
      editionId,
      mapId: m.id,
      geometry: point(),
      target: { entity: "collection:booths", id: booth.id },
    });
    expect(f.target).toEqual({ entity: "collection:booths", id: booth.id });
    // A feature with a target has no name of its own.
    const named = await patch(`/v1/map-features/${f.id}`, { name: { en: "Booth" } });
    expect(await error(named)).toMatchObject({ status: 400, field: "name" });
    // A feature stays on its map.
    const moved = await json(await patch(`/v1/map-features/${f.id}`, { mapId: other.id }));
    expect(moved.mapId).toBe(m.id);
  });

  it("holds one feature per target on a map", async () => {
    const m = await newMap();
    const stage = await place("Main");
    const target = { entity: "place", id: stage.id };
    const first = await created("/v1/map-features", {
      editionId,
      mapId: m.id,
      geometry: point(),
      target,
    });
    const again = await post("/v1/map-features", {
      editionId,
      mapId: m.id,
      geometry: point(),
      target,
    });
    expect(await error(again)).toMatchObject({
      status: 409,
      code: "target_on_map",
      field: "target",
    });
    // Another map may hold one too.
    await created("/v1/map-features", {
      editionId,
      mapId: (await newMap()).id,
      geometry: point(),
      target,
    });
    // Once the first is deleted, the target is free again; restoring the first then conflicts.
    expect(
      (await s.request(`/v1/map-features/${first.id}`, { method: "DELETE", cookie: s.cookie }))
        .status,
    ).toBe(204);
    const second = await created("/v1/map-features", {
      editionId,
      mapId: m.id,
      geometry: point(),
      target,
    });
    expect(await error(await post(`/v1/map-features/${first.id}/restore`, {}))).toMatchObject({
      status: 409,
      code: "target_on_map",
    });
    expect(second.target).toEqual(target);
  });

  it(`holds at most ${MAP_FEATURES_MAX} features on a map`, async () => {
    const m = await newMap();
    await ownerQuery(
      `INSERT INTO map_features (org_id, edition_id, map_id, geometry, position, status, schema_version)
       SELECT $1, $2, $3, '{"type":"Point","coordinates":[4.83,45.75]}', n, 'draft', 1
       FROM generate_series(1, $4::int) n`,
      [s.orgId, editionId, m.id, MAP_FEATURES_MAX],
    );
    const r = await post("/v1/map-features", { editionId, mapId: m.id, geometry: point() });
    expect(await error(r)).toMatchObject({ status: 409, code: "map_full" });
    // Deleting the map is refused while it has features, as a collection with items.
    const del = await s.request(`/v1/maps/${m.id}`, { method: "DELETE", cookie: s.cookie });
    expect(await error(del)).toMatchObject({ status: 409, code: "map_not_empty" });
    await ownerQuery("UPDATE map_features SET deleted_at = now() WHERE map_id = $1", [m.id]);
    expect(
      (await s.request(`/v1/maps/${m.id}`, { method: "DELETE", cookie: s.cookie })).status,
    ).toBe(204);
  });

  it("is searched by name", async () => {
    const m = await newMap({ name: { en: "Riverside grounds" } });
    await created("/v1/map-features", {
      editionId,
      mapId: m.id,
      geometry: point(),
      name: { en: "Picnic lawn" },
    });
    const found = await json<{ items: { name?: { en: string } }[] }>(
      await s.request(`/v1/map-features?edition=${editionId}&map=${m.id}&q=picnic`, {
        cookie: s.cookie,
      }),
    );
    expect(found.items.map((i) => i.name?.en)).toEqual(["Picnic lawn"]);
    const maps = await json<{ items: { id: string }[] }>(
      await s.request(`/v1/maps?edition=${editionId}&q=riverside`, { cookie: s.cookie }),
    );
    expect(maps.items.map((i) => i.id)).toEqual([m.id]);
  });
});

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

describe("the live channel", () => {
  it("announces writes of maps and features as their edition's feeds", async () => {
    const c = new pg.Client({ connectionString: s.ownerUrl });
    await c.connect();
    const heard: Record<string, string>[] = [];
    c.on("notification", (n) => heard.push(JSON.parse(n.payload!)));
    await c.query("LISTEN odeon_feed");
    try {
      const m = await newMap();
      await created("/v1/map-features", { editionId, mapId: m.id, geometry: point() });
      await eventually(
        async () => heard,
        (h) => h.some((x) => x.collection === "map-features"),
      );
      const ours = heard.filter((x) => x.collection === "maps" || x.collection === "map-features");
      expect(ours).toEqual(
        expect.arrayContaining([
          { scope: "edition", id: editionId, collection: "maps", xid: expect.any(String) },
          { scope: "edition", id: editionId, collection: "map-features", xid: expect.any(String) },
        ]),
      );
    } finally {
      await c.end();
    }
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
