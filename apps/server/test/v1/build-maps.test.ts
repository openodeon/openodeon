/**
 * A build's bundle holds its maps: starting a build of an edition with a
 * published map with streets and an overlay freezes each `app` style the `maps` feeds name, at
 * `map-styles/<name>.json`, and exactly the files `mapAppStyleFiles` lists for them, as the bundle
 * script writes them; the manifest names the styles in `mapStyles`. The tile file is frozen by
 * reference to the file driver's copy, which an agent reads as a stream, and which the tiles
 * cleanup keeps while the build names it.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { mapAppStyleFiles } from "@openodeon/map-style";
import { buildManifestSchema, type BuildManifest, type BundleManifest } from "@openodeon/schema";
import pg from "pg";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startWorker, type WorkerHandle } from "../../src/jobs/index.ts";
import { mapTilesCleanupTask, mapTilesKey } from "../../src/jobs/tasks/map.ts";
import { localFiles } from "../helpers.ts";
import { feedSettled, json, sliceServer, type SliceServer } from "./helpers.ts";

const BASE = "http://localhost:3000";
const ADMIN = { "x-odeon-client": "admin/0.0.0" };
const files = localFiles(8 * 1024 * 1024);
const filesDir = files.driver === "local" ? files.dir : "";
const sha = (b: Uint8Array | string) => createHash("sha256").update(b).digest("hex");

let s: SliceServer;
let owner: pg.Pool;
let worker: WorkerHandle | undefined;
let eventId: string;
let editionId: string;
let mapId: string;
let imageId: string;
const tiles = randomBytes(300_000);
const TILES = sha(tiles);

function request(method: string, path: string, body?: unknown) {
  return s.request(path, {
    method,
    cookie: s.cookie,
    headers: ADMIN,
    ...(body ? { json: body } : {}),
  });
}
async function ok<T = Record<string, any>>(res: Response | Promise<Response>, status?: number) {
  const r = await res;
  if (status) expect(r.status, await r.clone().text()).toBe(status);
  else expect(r.status, await r.clone().text()).toBeLessThan(300);
  return json<T>(r);
}
/** Writes a tile file where the `map.tiles` job stores one. */
function storeTiles(name: string, bytes: Uint8Array) {
  const p = join(filesDir, mapTilesKey(s.orgId, name));
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, bytes);
}
const stored = (name: string) => existsSync(join(filesDir, mapTilesKey(s.orgId, name)));

beforeAll(async () => {
  s = await sliceServer("build-maps-org", files, {
    media: { baseUrl: BASE },
    mapTiles: { source: null },
  });
  owner = new pg.Pool({ connectionString: s.ownerUrl });
  eventId = (
    await ok(
      request("POST", "/v1/events", {
        name: { en: "Fest" },
        slug: "mapped-fest",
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
  const png = await sharp({
    create: { width: 320, height: 200, channels: 3, background: "#3366cc" },
  })
    .png()
    .toBuffer();
  const form = new FormData();
  form.set("file", new Blob([new Uint8Array(png)], { type: "image/png" }), "plan.png");
  imageId = (
    await ok(
      s.request("/v1/media/upload", {
        method: "POST",
        cookie: s.cookie,
        headers: ADMIN,
        body: form,
      }),
      201,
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
        overlays: [
          {
            id: "plan",
            imageId,
            corners: [
              [4.828, 45.76],
              [4.836, 45.76],
              [4.836, 45.756],
              [4.828, 45.756],
            ],
          },
        ],
        status: "published",
      }),
    )
  ).id;
  // A food truck on the map: a custom collection no block queries, which the bundle carries
  // because a feature stands for one of its items.
  const trucks = await ok<{ id: string }>(
    request("POST", `/v1/collections?event=${eventId}`, {
      key: "food-trucks",
      name: { en: "Food trucks" },
      jsonSchema: {
        type: "object",
        properties: { name: { type: "string", minLength: 1 } },
        required: ["name"],
      },
    }),
  );
  const truck = await ok<{ id: string }>(
    request("POST", "/v1/collection-items", {
      collectionId: trucks.id,
      editionId,
      data: { name: "Crêpe Mobile" },
      status: "published",
    }),
  );
  await ok(
    request("POST", "/v1/map-features", {
      editionId,
      mapId,
      geometry: { type: "Point", coordinates: [4.832, 45.758] },
      target: { entity: "collection:food-trucks", id: truck.id },
      status: "published",
    }),
  );
  // The tile file, as the `map.tiles` job leaves it.
  storeTiles(TILES, tiles);
  await owner.query("UPDATE maps SET tiles = $1 WHERE id = $2", [
    JSON.stringify({ state: "ready", name: TILES, size: tiles.length, attribution: "© OSM" }),
    mapId,
  ]);
  await ok(
    request("PATCH", `/v1/app-identity?event=${eventId}`, {
      iosBundleId: "org.example.mapped",
      androidApplicationId: "org.example.mapped",
      displayName: { en: "Mapped" },
    }),
  );
  await ok(request("POST", `/v1/app/publish?event=${eventId}`, {}));
});

afterAll(async () => {
  await worker?.stop();
  await owner?.end();
  await s?.close();
});

describe("a build of an edition with a map", () => {
  let manifest: BuildManifest;
  let buildId: string;
  let agentToken: string;

  it("freezes the maps' app styles and exactly the files they name", async () => {
    await feedSettled(s.pool);
    const draft = await ok<{ id: string }>(
      request("POST", `/v1/builds?event=${eventId}`, {
        platform: "ios",
        shellVersion: "0.1.0",
        dryRun: true,
      }),
      201,
    );
    buildId = draft.id;
    await ok(request("POST", `/v1/builds/${buildId}/start`));
    manifest = buildManifestSchema.parse(
      (await ok<{ manifest: unknown }>(request("GET", `/v1/builds/${buildId}/manifest`))).manifest,
    );

    // What the bundle script reads: each locale's `maps` feed names an app style.
    const names = new Set<string>();
    for (const locale of ["en", "fr"]) {
      const feed = await json<{ upserts: { id: string; styles?: { app?: string } }[] }>(
        await s.request(`/v1/feeds/maps?edition=${editionId}&locale=${locale}`),
      );
      names.add(feed.upserts.find((u) => u.id === mapId)!.styles!.app!);
    }
    const styles = [...names].sort();
    expect(styles).toHaveLength(2);
    const want = new Set<string>();
    for (const name of styles) {
      want.add(`map-styles/${name}.json`);
      const style = await ok(s.request(`/v1/map-styles/${name}`));
      for (const f of mapAppStyleFiles(style, manifest.api.baseUrl)) want.add(f.path);
    }
    const mapPaths = manifest.content.files
      .map((f) => f.path)
      .filter((p) => /^(map-styles|map-tiles|media)\//.test(p))
      .sort();
    expect(mapPaths).toEqual([...want].sort());
    // A tile file and an overlay image, at the paths the script writes.
    expect(mapPaths).toContain(`map-tiles/${s.orgId}/${TILES}.pmtiles`);
    expect(mapPaths.filter((p) => p.startsWith(`media/${s.orgId}/${imageId}/`))).toEqual([
      expect.stringMatching(/\/w2048.webp$/),
    ]);

    const bundle = manifest.content.files.find((f) => f.path === "manifest.json")!;
    const row = await owner.query("SELECT body FROM build_files WHERE sha256 = $1", [
      bundle.sha256,
    ]);
    const bundled = JSON.parse(Buffer.from(row.rows[0].body).toString()) as BundleManifest;
    expect(bundled.mapStyles).toEqual(styles);
    // The bundle names the release and its source as the build does (LICENSE-APP-STORE).
    expect(bundled.source).toEqual(manifest.source);
    // The collection a map feature stands for is bundled, as the script bundles it.
    expect(bundled.feeds).toContain("collection:food-trucks");
    const paths = manifest.content.files.map((f) => f.path);
    expect(paths).toContain("en/collection-food-trucks.json");
    expect(paths).toContain("fr/collection-food-trucks.json");

    // The tile file is named where it is stored, not copied.
    const tileRow = await owner.query(
      "SELECT body, storage_key, size FROM build_files WHERE sha256 = $1",
      [TILES],
    );
    expect(tileRow.rows[0]).toMatchObject({
      body: null,
      storage_key: mapTilesKey(s.orgId, TILES),
      size: String(tiles.length),
    });
  });

  it("serves an agent each file as the API serves it", async () => {
    agentToken = (
      await ok<{ token: string }>(
        request("POST", "/v1/instance/build-agents", { name: "mac-maps", platforms: ["ios"] }),
        201,
      )
    ).token;
    const claim = await ok<{ buildId: string; jobToken: string }>(
      s.request("/v1/build-agent/claim", {
        method: "POST",
        headers: { authorization: `Bearer ${agentToken}` },
        json: {},
      }),
    );
    expect(claim.buildId).toBe(buildId);
    const fetchFile = async (sha256: string) => {
      const res = await s.request(`/v1/build-agent/jobs/${buildId}/files/${sha256}`, {
        headers: { authorization: `Bearer ${agentToken}`, "x-odeon-job-token": claim.jobToken },
      });
      expect(res.status).toBe(200);
      return { res, bytes: new Uint8Array(await res.arrayBuffer()) };
    };
    for (const f of manifest.content.files) {
      const { res, bytes } = await fetchFile(f.sha256);
      expect(sha(bytes), f.path).toBe(f.sha256);
      expect(bytes.length).toBe(f.size);
      expect(res.headers.get("content-type")).toBe(f.contentType);
      if (f.path.startsWith("map-styles/")) {
        const served = await s.request(`/v1/${f.path.replace(/\.json$/, "")}`);
        expect(Buffer.from(bytes).toString()).toBe(await served.text());
      }
      if (f.path.startsWith("media/")) {
        // What /v1/media-files answers the bundle script's curl.
        const served = await s.request(`/v1/media-files/${f.path.slice("media/".length)}`, {
          headers: { accept: "*/*" },
        });
        expect(served.status).toBe(200);
        expect(f.contentType).toBe(served.headers.get("content-type"));
        expect(bytes).toEqual(new Uint8Array(await served.arrayBuffer()));
      }
      if (f.path.startsWith("map-tiles/")) {
        expect(f.contentType).toBe("application/vnd.pmtiles");
        expect(Buffer.from(bytes).equals(tiles)).toBe(true);
      }
    }
  });

  it("keeps the tile file after the map lets it go, while the build names it", async () => {
    // The map moves on to another file; the cleanup of the one it let go runs, then that of a
    // file nothing names, in that order.
    const next = randomBytes(1000);
    const other = randomBytes(1000);
    storeTiles(sha(next), next);
    storeTiles(sha(other), other);
    await owner.query("UPDATE maps SET tiles = $1 WHERE id = $2", [
      JSON.stringify({ state: "ready", name: sha(next), size: next.length }),
      mapId,
    ]);
    await s.jobs.enqueue(mapTilesCleanupTask, { name: TILES }, { orgId: s.orgId });
    await s.jobs.enqueue(mapTilesCleanupTask, { name: sha(other) }, { orgId: s.orgId });
    worker = await startWorker({
      connectionString: s.appUrl,
      pool: s.pool,
      jobs: s.jobs,
      log: s.log,
      concurrency: 1,
      pollInterval: 50,
    });
    const end = Date.now() + 20_000;
    while (stored(sha(other))) {
      if (Date.now() > end) throw new Error("the cleanup did not run");
      await new Promise((r) => setTimeout(r, 50));
    }
    expect(stored(TILES)).toBe(true);
    expect(stored(sha(next))).toBe(true);
  });

  it("refuses to start a build whose map's tile file is gone", async () => {
    const gone = sha("gone");
    await owner.query("UPDATE maps SET tiles = $1 WHERE id = $2", [
      JSON.stringify({ state: "ready", name: gone, size: 4 }),
      mapId,
    ]);
    await feedSettled(s.pool);
    const draft = await ok<{ id: string }>(
      request("POST", `/v1/builds?event=${eventId}`, {
        platform: "android",
        shellVersion: "0.1.0",
        dryRun: true,
      }),
      201,
    );
    const res = await request("POST", `/v1/builds/${draft.id}/start`);
    expect(res.status).toBe(409);
    expect(await json(res)).toEqual({
      error: { code: "map_file_missing", path: `map-tiles/${s.orgId}/${gone}.pmtiles` },
    });
  });
});
