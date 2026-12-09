/**
 * Maps' tile files through /v1 and the job queue: a map with streets gets its
 * file from a synthetic source, the `maps` feed and the API name it, `/v1/map-tiles` serves it with
 * byte ranges, a change of bounds builds a new one and lets the old one go, a shared file stays
 * while a map names it, failures are said on the map, and the rebuild operation.
 */
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { writeArchive, type ArchiveTile } from "@openodeon/core";
import pg from "pg";
import { Compression, PMTiles, TileType, type Source } from "pmtiles";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startWorker, type WorkerHandle } from "../../src/jobs/index.ts";
import type { MapTilesOptions } from "../../src/jobs/task.ts";
import { mapTilesKey } from "../../src/jobs/tasks/map.ts";
import { createStorage, type Storage } from "../../src/storage/index.ts";
import { localFiles } from "../helpers.ts";
import { feedSettled, json, sliceServer, type SliceServer } from "./helpers.ts";

const BASE = "http://localhost:3000";
const ATTRIBUTION = "© OpenStreetMap";
const dir = mkdtempSync(join(tmpdir(), "odeon-map-tiles-"));
const files = localFiles(64 * 1024 * 1024);
const source = join(dir, "source.pmtiles");

/** Tiles of zooms 0 to 10 over Paris, each holding its own address. */
function sourceTiles(): ArchiveTile[] {
  const out: ArchiveTile[] = [];
  const enc = new TextEncoder();
  for (let z = 0; z <= 10; z++) {
    const n = 2 ** z;
    const x0 = Math.floor(((1.5 + 180) / 360) * n);
    const x1 = Math.floor(((3.5 + 180) / 360) * n);
    const y = (lat: number) => {
      const phi = (lat * Math.PI) / 180;
      return Math.floor(((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * n);
    };
    for (let x = x0; x <= x1; x++) {
      for (let yy = y(49.5); yy <= y(48.3); yy++) {
        out.push({ z, x, y: yy, data: enc.encode(`tile ${z}/${x}/${yy} `.repeat(20)) });
      }
    }
  }
  return out;
}

let s: SliceServer;
let worker: WorkerHandle;
let editionId: string;
/** The tile options the server and its jobs read at each use: a test changes them for a while. */
const tiles: MapTilesOptions = { source, delayMs: 50, graceMs: 400 };
async function withTiles(changes: Partial<MapTilesOptions>, fn: () => Promise<void>) {
  const before = { ...tiles };
  Object.assign(tiles, changes);
  try {
    await fn();
  } finally {
    for (const key of Object.keys(changes)) delete tiles[key as keyof MapTilesOptions];
    Object.assign(tiles, before);
  }
}
/** The server's storage: `stores` stands in for it while a test watches a file being stored. */
const baseStorage = createStorage(files);
let stores: Storage = baseStorage;
const storage = new Proxy(baseStorage, {
  get(_target, prop) {
    const v = Reflect.get(stores, prop, stores);
    return typeof v === "function" ? v.bind(stores) : v;
  },
});

beforeAll(async () => {
  writeFileSync(
    source,
    writeArchive({
      tiles: sourceTiles(),
      metadata: { attribution: ATTRIBUTION, vector_layers: [{ id: "roads", fields: {} }] },
      tileType: TileType.Mvt,
      tileCompression: Compression.None,
      leafSize: 200,
    }),
  );
  s = await sliceServer("tiles-org", files, {
    media: { baseUrl: BASE },
    mapTiles: tiles,
    storage,
  });
  const eventId = (
    await created("/v1/events", {
      name: { en: "Fest" },
      slug: "tiles-fest",
      perpetual: false,
      locales: { defaultLocale: "en", enabledLocales: ["en"] },
    })
  ).id;
  editionId = (
    await created(`/v1/editions?event=${eventId}`, {
      timeZone: "Europe/Paris",
      name: { en: "2027" },
      startsOn: "2027-07-09",
      endsOn: "2027-07-11",
    })
  ).id;
  worker = await startWorker({
    connectionString: s.appUrl,
    pool: s.pool,
    jobs: s.jobs,
    log: s.log,
    concurrency: 2,
    pollInterval: 50,
  });
}, 60_000);

afterAll(async () => {
  await worker?.stop();
  await s?.close();
});

function request(method: string, path: string, body?: unknown) {
  return s.request(path, { method, cookie: s.cookie, ...(body ? { json: body } : {}) });
}
async function created<T = Record<string, any>>(path: string, body: unknown) {
  const res = await request("POST", path, body);
  expect(res.status, await res.clone().text()).toBe(201);
  return json<T & { id: string }>(res);
}

type Map = {
  id: string;
  tiles?: { state: string; name?: string; size?: number; attribution?: string; code?: string };
  tilesUrl?: string;
};
const getMap = async (id: string) => json<Map>(await request("GET", `/v1/maps/${id}`));

async function until(id: string, ok: (m: Map) => boolean, ms = 20_000): Promise<Map> {
  const end = Date.now() + ms;
  for (;;) {
    const m = await getMap(id);
    if (ok(m)) return m;
    if (Date.now() > end) throw new Error(`timed out: ${JSON.stringify(m.tiles)}`);
    await new Promise((r) => setTimeout(r, 50));
  }
}
async function waitFor(ok: () => boolean | Promise<boolean>, ms = 20_000) {
  const end = Date.now() + ms;
  while (!(await ok())) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 50));
  }
}

const VINCENNES = { west: 2.41, south: 48.82, east: 2.47, north: 48.85 };
const LONGCHAMP = { west: 2.22, south: 48.85, east: 2.25, north: 48.87 };

const newMap = (extra: Record<string, unknown> = {}) =>
  created<Map>("/v1/maps", {
    editionId,
    name: { en: "Site" },
    basemap: "streets",
    bounds: VINCENNES,
    status: "published",
    ...extra,
  });

const filesDir = files.driver === "local" ? files.dir : "";
const stored = (name: string) => existsSync(join(filesDir, mapTilesKey(s.orgId, name)));
const path = (url: string) => new URL(url).pathname;

describe("a map with streets", () => {
  let map: Map;

  it("gets its tile file, named in the API and the feed", async () => {
    map = await newMap();
    map = await until(map.id, (m) => m.tiles?.state === "ready");
    expect(map.tiles).toMatchObject({ state: "ready", attribution: ATTRIBUTION });
    expect(map.tiles!.name).toMatch(/^[0-9a-f]{64}$/);
    expect(map.tilesUrl).toBe(`${BASE}/v1/map-tiles/${s.orgId}/${map.tiles!.name}.pmtiles`);
    expect(stored(map.tiles!.name!)).toBe(true);
    // A feed serves a write once every older transaction on the cluster has ended.
    await feedSettled(s.pool);
    const feed = await json<{ upserts: Map[] }>(
      await s.request(`/v1/feeds/maps?edition=${editionId}`),
    );
    const item = feed.upserts.find((u) => u.id === map.id)!;
    expect(item.tiles).toMatchObject({ state: "ready", name: map.tiles!.name });
    expect(item.tilesUrl).toBe(map.tilesUrl);
    // Audited as the system's.
    const audit = await json<{ items: { action: string }[] }>(
      await request("GET", `/v1/audit?entityId=${map.id}`),
    );
    expect(audit.items.map((a) => a.action)).toContain("map.tiles");
  });

  it("serves the file with byte ranges, immutable, to anyone", async () => {
    const url = path(map.tilesUrl!);
    const whole = await s.request(url);
    expect(whole.status).toBe(200);
    const bytes = new Uint8Array(await whole.arrayBuffer());
    expect(bytes.length).toBe(map.tiles!.size);
    expect(whole.headers.get("content-type")).toBe("application/vnd.pmtiles");
    expect(whole.headers.get("cache-control")).toBe("public, max-age=31536000, immutable");
    expect(whole.headers.get("accept-ranges")).toBe("bytes");
    expect(whole.headers.get("etag")).toBe(`"${map.tiles!.name}"`);
    expect(whole.headers.get("access-control-allow-origin")).toBe("*");

    const part = await s.request(url, { headers: { range: "bytes=0-126" } });
    expect(part.status).toBe(206);
    expect(part.headers.get("content-range")).toBe(`bytes 0-126/${bytes.length}`);
    expect(part.headers.get("content-length")).toBe("127");
    expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes.slice(0, 127));

    const past = await s.request(url, { headers: { range: `bytes=${bytes.length}-` } });
    expect(past.status).toBe(416);
    expect(past.headers.get("content-range")).toBe(`bytes */${bytes.length}`);

    const head = await s.request(url, { method: "HEAD", headers: { range: "bytes=0-9" } });
    expect(head.status).toBe(206);
    expect(head.headers.get("content-length")).toBe("10");
    expect((await head.arrayBuffer()).byteLength).toBe(0);

    const same = await s.request(url, { headers: { "if-none-match": `"${map.tiles!.name}"` } });
    expect(same.status).toBe(304);

    // The PMTiles reader reads it over these ranges.
    const reader = new PMTiles({
      getKey: () => url,
      getBytes: async (offset, length) => {
        const r = await s.request(url, {
          headers: { range: `bytes=${offset}-${offset + length - 1}` },
        });
        return { data: await r.arrayBuffer(), etag: r.headers.get("etag") ?? undefined };
      },
    } satisfies Source);
    const h = await reader.getHeader();
    expect([h.minZoom, h.maxZoom, h.minLon, h.maxLat]).toEqual([0, 10, 2.41, 48.85]);
    const t = await reader.getZxy(10, 518, 352);
    expect(new TextDecoder().decode(t!.data)).toContain("tile 10/518/352");
    expect(await reader.getMetadata()).toMatchObject({ attribution: ATTRIBUTION });

    for (const bad of [
      `/v1/map-tiles/${s.orgId}/${"0".repeat(64)}.pmtiles`,
      `/v1/map-tiles/${s.orgId}/${map.tiles!.name}`,
      `/v1/map-tiles/other-org/${map.tiles!.name}.pmtiles`,
    ]) {
      const res = await s.request(bad);
      expect(res.status, bad).toBe(404);
      expect(res.headers.get("cache-control") ?? "").not.toContain("immutable");
    }
  });

  it("builds once for a burst of edits, and lets the previous file go", async () => {
    const first = map.tiles!.name!;
    const built = () =>
      s.logs.filter((l) => l.event === "map.tiles_ready" && l.mapId === map.id).length;
    const before = built();
    // Each edit puts the build off by a second (the job's key replaces the waiting job).
    await withTiles({ delayMs: 1000 }, async () => {
      for (const east of [2.46, 2.465, 2.468]) {
        await request("PATCH", `/v1/maps/${map.id}`, { bounds: { ...VINCENNES, east } });
      }
    });
    map = await until(map.id, (m) => m.tiles?.state === "ready" && m.tiles.name !== first);
    expect(built()).toBe(before + 1);
    const r = PMTilesOf(map);
    expect((await r.getHeader()).maxLon).toBe(2.468);
    // Served for a while after, then removed.
    expect(stored(first)).toBe(true);
    await waitFor(() => !stored(first));
    expect(stored(map.tiles!.name!)).toBe(true);
  });

  it("keeps a file another map still names", async () => {
    const twin = await newMap({ bounds: { ...VINCENNES, east: 2.468 } });
    const ready = await until(twin.id, (m) => m.tiles?.state === "ready");
    expect(ready.tiles!.name).toBe(map.tiles!.name);
    // The twin goes; the file stays, since `map` names it.
    expect((await request("DELETE", `/v1/maps/${twin.id}`)).status).toBe(204);
    await new Promise((r) => setTimeout(r, 1000));
    expect(stored(map.tiles!.name!)).toBe(true);
  });

  it("loses its file with basemap none, and when deleted", async () => {
    const other = await until(
      (await newMap({ bounds: LONGCHAMP })).id,
      (m) => m.tiles?.state === "ready",
    );
    const name = other.tiles!.name!;
    await request("PATCH", `/v1/maps/${other.id}`, { basemap: "none" });
    const none = await until(other.id, (m) => m.tiles === undefined);
    expect(none.tilesUrl).toBeUndefined();
    await waitFor(() => !stored(name));

    const gone = await until(
      (await newMap({ bounds: LONGCHAMP })).id,
      (m) => m.tiles?.state === "ready",
    );
    expect((await request("DELETE", `/v1/maps/${gone.id}`)).status).toBe(204);
    await waitFor(() => !stored(gone.tiles!.name!));
  });

  it("is prepared again on demand, and says so", async () => {
    const states = async () =>
      (
        await json<{ items: { action: string; summary: { state: string } }[] }>(
          await request("GET", `/v1/audit?entityId=${map.id}&limit=100`),
        )
      ).items
        .filter((a) => a.action === "map.tiles")
        .map((a) => a.summary.state);
    const before = (await states()).length;
    const res = await request("POST", `/v1/maps/${map.id}/rebuild-tiles`);
    expect(res.status).toBe(202);
    expect((await json<Map>(res)).id).toBe(map.id);
    // Building, then ready again: newest first.
    await waitFor(async () => (await states()).length >= before + 2);
    expect((await states()).slice(0, 2)).toEqual(["ready", "building"]);

    const flat = await newMap({ basemap: "none" });
    const no = await request("POST", `/v1/maps/${flat.id}/rebuild-tiles`);
    expect(no.status).toBe(409);
    expect((await json<{ error: { code: string } }>(no)).error.code).toBe("map_without_streets");
    const bare = await newMap({ bounds: undefined });
    const nb = await request("POST", `/v1/maps/${bare.id}/rebuild-tiles`);
    expect((await json<{ error: { code: string } }>(nb)).error.code).toBe("map_without_bounds");
    expect((await request("POST", `/v1/maps/${crypto.randomUUID()}/rebuild-tiles`)).status).toBe(
      404,
    );
  });

  it("says why it failed, and keeps the file it had", async () => {
    const before = (await getMap(map.id)).tiles!;
    await withTiles({ maxBytes: 1024 }, async () => {
      await request("POST", `/v1/maps/${map.id}/rebuild-tiles`);
      const failed = await until(map.id, (m) => m.tiles?.state === "failed");
      expect(failed.tiles).toMatchObject({
        state: "failed",
        code: "tiles_too_large",
        name: before.name,
      });
      expect(failed.tilesUrl).toBeDefined();
    });
  });

  it("is refused past the organization's storage_bytes, keeping the file it had", async () => {
    const before = (await getMap(map.id)).tiles!;
    const owner = new pg.Client({ connectionString: s.ownerUrl });
    await owner.connect();
    try {
      // No byte left: a new file does not fit.
      await owner.query(
        "INSERT INTO organization_limits (org_id, key, value) VALUES ($1, 'storage_bytes', 0)",
        [s.orgId],
      );
      await request("PATCH", `/v1/maps/${map.id}`, { bounds: LONGCHAMP });
      const failed = await until(map.id, (m) => m.tiles?.code === "limit_reached");
      expect(failed.tiles).toMatchObject({ state: "failed", name: before.name });
      expect(stored(before.name!)).toBe(true);
    } finally {
      await owner.query("DELETE FROM organization_limits");
      await owner.end();
    }
    await request("PATCH", `/v1/maps/${map.id}`, { bounds: VINCENNES });
    await until(map.id, (m) => m.tiles?.state === "ready");
  });

  it("fetches nothing without a source, and keeps what it has", async () => {
    await withTiles({ source: null }, async () => {
      const before = (await getMap(map.id)).tiles;
      await request("PATCH", `/v1/maps/${map.id}`, { bounds: LONGCHAMP });
      await new Promise((r) => setTimeout(r, 1000));
      expect((await getMap(map.id)).tiles).toEqual(before);
    });
  });

  it("is a capability of the install", async () => {
    const me = await json<{ instance: { mapTiles: boolean } }>(await request("GET", "/v1/me"));
    expect(me.instance.mapTiles).toBe(true);
  });
});

describe("storing a tile file", () => {
  it("holds no transaction id, and lets the file go when the map changed meanwhile", async () => {
    const owner = new pg.Client({ connectionString: s.ownerUrl });
    await owner.connect();
    // Transactions of the database left open with an id while a file is being stored: each one
    // would hold every feed of the cluster back.
    const held: number[] = [];
    const storedNames: string[] = [];
    let duringStore: (() => unknown) | null = null;
    const base = baseStorage;
    const watched = new Proxy(base, {
      get(target, prop) {
        if (prop === "putFile") {
          return async (key: string, file: string, type: string, sha256: string) => {
            const r = await owner.query(`SELECT count(*)::int AS n FROM pg_stat_activity
              WHERE datname = current_database() AND backend_xid IS NOT NULL
                AND state = 'idle in transaction'`);
            held.push(r.rows[0].n);
            storedNames.push(sha256);
            await base.putFile(key, file, type, sha256);
            const change = duringStore;
            duringStore = null;
            await change?.();
          };
        }
        const v = Reflect.get(target, prop, target);
        return typeof v === "function" ? v.bind(target) : v;
      },
    });
    stores = watched;
    try {
      const bounds = { west: 2.3, south: 48.83, east: 2.34, north: 48.86 };
      const m = await until((await newMap({ bounds })).id, (x) => x.tiles?.state === "ready");
      // The map changes while the file of its next bounds is being stored.
      duringStore = () =>
        request("PATCH", `/v1/maps/${m.id}`, { bounds: { ...bounds, east: 2.35 } });
      await request("PATCH", `/v1/maps/${m.id}`, { bounds: { ...bounds, east: 2.345 } });
      const ready = await until(
        m.id,
        (x) =>
          x.tiles?.state === "ready" && x.tiles.name !== m.tiles!.name && storedNames.length >= 3,
      );
      const stale = storedNames[1]!;
      expect(ready.tiles!.name).toBe(storedNames[2]);
      expect(stale).not.toBe(ready.tiles!.name);
      // Never named, it is removed like a file a map let go.
      await waitFor(() => !stored(stale));
      expect(stored(ready.tiles!.name!)).toBe(true);
      expect(held).toEqual([0, 0, 0]);
    } finally {
      stores = baseStorage;
      await owner.end();
    }
  });
});

/** A reader of a map's file through the public route. */
function PMTilesOf(m: Map): PMTiles {
  const url = path(m.tilesUrl!);
  return new PMTiles({
    getKey: () => url,
    getBytes: async (offset, length) => {
      const r = await s.request(url, {
        headers: { range: `bytes=${offset}-${offset + length - 1}` },
      });
      return { data: await r.arrayBuffer() };
    },
  });
}
