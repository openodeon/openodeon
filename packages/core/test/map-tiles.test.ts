/**
 * The extract against synthetic sources written by `writeArchive`, read back
 * with the `pmtiles` reader: every tile of the bounds present with the source's bytes, nothing
 * else, the header and metadata right, with and without leaf directories on either side.
 */
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gzipSync } from "node:zlib";
import { Compression, PMTiles, TileType, zxyToTileId, type Source } from "pmtiles";
import { afterAll, describe, expect, it } from "vitest";
import {
  coveringTileIds,
  extractTiles,
  fileSource as openFile,
  httpSource,
  MapTilesError,
  mergeRanges,
  readHeader,
  writeArchive,
  type ArchiveTile,
  type Bbox,
  type TilesSource,
} from "../src/index.ts";
import { plainAttribution } from "../src/map-tiles/attribution.ts";
import { decodeEntries, decompress, tileX, tileY } from "../src/map-tiles/pmtiles.ts";

const dir = mkdtempSync(join(tmpdir(), "odeon-tiles-"));
const opened: TilesSource[] = [];
afterAll(async () => {
  for (const s of opened) await s.close();
  rmSync(dir, { recursive: true, force: true });
});

/** A file source closed after the tests. */
function fileSource(path: string): TilesSource {
  const s = openFile(path);
  opened.push(s);
  return s;
}

const enc = new TextEncoder();
const METADATA = {
  name: "test",
  attribution: '<a href="https://openstreetmap.org/copyright">© OpenStreetMap</a>',
  vector_layers: [{ id: "roads", fields: {} }],
};

/**
 * Tiles of every zoom from 0 to `maxZoom` inside `area`. Every seventh column holds the same
 * "sea" bytes, so contents repeat and runs form; the rest hold their own address.
 */
function tilesOf(area: Bbox, maxZoom: number): ArchiveTile[] {
  const out: ArchiveTile[] = [];
  const sea = enc.encode("sea");
  for (let z = 0; z <= maxZoom; z++) {
    for (let x = tileX(area.west, z); x <= tileX(area.east, z); x++) {
      for (let y = tileY(area.north, z); y <= tileY(area.south, z); y++) {
        out.push({ z, x, y, data: x % 7 === 3 ? sea : enc.encode(`tile ${z}/${x}/${y}`) });
      }
    }
  }
  return out;
}

const WORLD: Bbox = { west: -180, south: -85, east: 180, north: 85 };
const AROUND_PARIS: Bbox = { west: 1.5, south: 48.3, east: 3.2, north: 49.3 };

function sourceFile(
  name: string,
  tiles: ArchiveTile[],
  o: Partial<Parameters<typeof writeArchive>[0]> = {},
) {
  const path = join(dir, name);
  writeFileSync(
    path,
    writeArchive({
      tiles,
      metadata: METADATA,
      tileType: TileType.Mvt,
      tileCompression: Compression.None,
      ...o,
    }),
  );
  return path;
}

/** The `pmtiles` reader over a file's bytes. */
function reader(path: string): PMTiles {
  const bytes = readFileSync(path);
  const source: Source = {
    getKey: () => path,
    getBytes: async (offset, length) => ({
      data: bytes.buffer.slice(bytes.byteOffset + offset, bytes.byteOffset + offset + length),
    }),
  };
  return new PMTiles(source);
}

const text = (b: ArrayBuffer | undefined) => (b ? new TextDecoder().decode(b) : undefined);

/** Checks the extract of `bounds` against the source tiles, through the reader. */
async function verify(
  out: string,
  tiles: ArchiveTile[],
  bounds: Bbox,
  maxZoom: number,
  stored: ArchiveTile[] = tiles,
) {
  const r = reader(out);
  const h = await r.getHeader();
  const wanted = new Set(coveringTileIds(bounds, 0, maxZoom));
  const expected = tiles.filter((t) => t.z <= maxZoom && wanted.has(zxyToTileId(t.z, t.x, t.y)));
  for (const t of expected) {
    expect(text((await r.getZxy(t.z, t.x, t.y))?.data), `${t.z}/${t.x}/${t.y}`).toBe(
      new TextDecoder().decode(t.data),
    );
  }
  // Nothing else: every source tile outside the cover is absent.
  for (const t of tiles) {
    if (t.z > maxZoom || wanted.has(zxyToTileId(t.z, t.x, t.y))) continue;
    expect(await r.getZxy(t.z, t.x, t.y), `${t.z}/${t.x}/${t.y}`).toBeUndefined();
  }
  expect(h.numAddressedTiles).toBe(expected.length);
  // Each content once: as many contents, and as many bytes, as the tiles have distinct contents.
  const contents = new Map<string, number>();
  for (const t of stored) {
    if (t.z <= maxZoom && wanted.has(zxyToTileId(t.z, t.x, t.y))) {
      contents.set(Buffer.from(t.data).toString("hex"), t.data.length);
    }
  }
  expect(h.numTileContents).toBe(contents.size);
  expect(h.tileDataLength).toBe([...contents.values()].reduce((n, l) => n + l, 0));
  expect(await r.getMetadata()).toEqual(METADATA);
  return h;
}

describe("the extract", () => {
  const tiles = tilesOf(AROUND_PARIS, 12);
  // A source whose directories are leaves of 300 entries: the extract walks them.
  const src = sourceFile("paris.pmtiles", tiles, { leafSize: 300 });

  it("keeps every tile of a festival's bounds, and nothing else, in a root directory", async () => {
    const bounds = { west: 2.35, south: 48.85, east: 2.42, north: 48.9 };
    const out = join(dir, "small.pmtiles");
    const r = await extractTiles({ source: fileSource(src), bounds, out, maxZoom: 15 });
    const h = await verify(out, tiles, bounds, 12);
    expect(readHeader(new Uint8Array(readFileSync(out)))).toMatchObject({
      leafDirectoryLength: 0,
      clustered: true,
      minZoom: 0,
      maxZoom: 12, // the source's last zoom
      tileType: TileType.Mvt,
      tileCompression: Compression.None,
      internalCompression: Compression.Gzip,
      minLon: 2.35,
      minLat: 48.85,
      maxLon: 2.42,
      maxLat: 48.9,
      centerLon: 2.385,
      centerLat: 48.875,
    });
    expect(h.rootDirectoryOffset).toBe(127);
    expect(r.size).toBe(statSync(out).size);
    expect(r.sha256).toMatch(/^[0-9a-f]{64}$/);
    // Stored as text, the source's HTML taken out.
    expect(r.attribution).toBe("© OpenStreetMap");
    expect(r.stats.leafDirectories).toBeGreaterThan(0);
  });

  it("writes leaf directories when the root would not hold the entries", async () => {
    const world = tilesOf(WORLD, 8); // 87,381 tiles
    const path = sourceFile("world.pmtiles", world);
    const out = join(dir, "world-out.pmtiles");
    await extractTiles({ source: fileSource(path), bounds: WORLD, out });
    const h = readHeader(new Uint8Array(readFileSync(out)))!;
    expect(h.leafDirectoryLength).toBeGreaterThan(0);
    expect(h.rootDirectoryOffset + h.rootDirectoryLength).toBeLessThanOrEqual(16_384);
    // Every root entry points to a leaf; the leaves follow one another and hold every entry.
    const bytes = new Uint8Array(readFileSync(out));
    const root = decodeEntries(
      decompress(bytes.subarray(127, 127 + h.rootDirectoryLength), Compression.Gzip),
    );
    expect(root.every((e) => e.runLength === 0)).toBe(true);
    expect(root.reduce((n, e) => n + e.length, 0)).toBe(h.leafDirectoryLength);
    await verify(out, world, WORLD, 8);
  }, 120_000);

  it("is the same file for the same source and bounds", async () => {
    const bounds = { west: 2.2, south: 48.8, east: 2.3, north: 48.86 };
    const one = await extractTiles({ source: fileSource(src), bounds, out: join(dir, "a") });
    const two = await extractTiles({ source: fileSource(src), bounds, out: join(dir, "b") });
    expect(one.sha256).toBe(two.sha256);
  });

  it("copies gzip tiles as they are", async () => {
    const zipped = tiles.map((t) => ({ ...t, data: new Uint8Array(gzipSync(t.data)) }));
    const path = sourceFile("gzip.pmtiles", zipped, { tileCompression: Compression.Gzip });
    const bounds = { west: 2.35, south: 48.85, east: 2.42, north: 48.9 };
    const out = join(dir, "gzip-out.pmtiles");
    await extractTiles({ source: fileSource(path), bounds, out });
    // The reader gunzips each tile: the plain bytes come back.
    await verify(out, tiles, bounds, 12, zipped);
    expect(readHeader(new Uint8Array(readFileSync(out)))!.tileCompression).toBe(Compression.Gzip);
  });

  it("fails with tiles_too_large before it fetches a tile", async () => {
    const file = fileSource(src);
    const reads: number[] = [];
    const source: TilesSource = {
      ...file,
      read: (offset, length, signal) => {
        if (offset > 0) reads.push(offset);
        return file.read(offset, length, signal);
      },
    };
    const p = extractTiles({ source, bounds: AROUND_PARIS, out: join(dir, "big"), maxBytes: 4096 });
    await expect(p).rejects.toMatchObject({ code: "tiles_too_large" });
    // Directories and metadata only: nothing from the tile data.
    const { tileDataOffset } = readHeader(new Uint8Array(readFileSync(src)))!;
    expect(reads.length).toBeGreaterThan(0);
    expect(reads.every((o) => o < tileDataOffset)).toBe(true);
  });

  it("fails with tiles_outside_source for bounds the source does not hold", async () => {
    const bounds = { west: 100, south: 10, east: 100.1, north: 10.1 };
    // Zooms 0 to 3 of the source cover the world in a few tiles: cut the source to zoom 5 up.
    const path = sourceFile(
      "high.pmtiles",
      tiles.filter((t) => t.z >= 5),
    );
    await expect(
      extractTiles({ source: fileSource(path), bounds, out: join(dir, "none") }),
    ).rejects.toMatchObject({ code: "tiles_outside_source" });
  });

  it("refuses a file that is not an archive", async () => {
    const path = join(dir, "not.pmtiles");
    writeFileSync(path, "hello");
    await expect(
      extractTiles({ source: fileSource(path), bounds: AROUND_PARIS, out: join(dir, "x") }),
    ).rejects.toBeInstanceOf(MapTilesError);
  });
});

describe("reading over HTTP", () => {
  const tiles = tilesOf(AROUND_PARIS, 12);
  const bytes = new Uint8Array(
    writeArchive({
      tiles,
      metadata: METADATA,
      tileType: TileType.Mvt,
      tileCompression: Compression.None,
      leafSize: 300,
    }),
  );
  const bounds = { west: 2.35, south: 48.85, east: 2.42, north: 48.9 };

  /** A server of `bytes` with byte ranges and an ETag that `etagAt(n)` gives for request `n`. */
  function server(etagAt: (n: number) => string = () => '"v1"') {
    const seen: { range: string; ifMatch: string | null }[] = [];
    const fetchFn = async (_url: string, init: RequestInit) => {
      const h = new Headers(init.headers);
      const etag = etagAt(seen.length);
      seen.push({ range: h.get("range")!, ifMatch: h.get("if-match") });
      if (h.get("if-match") && h.get("if-match") !== etag)
        return new Response(null, { status: 412 });
      const [, a, b] = /^bytes=(\d+)-(\d+)$/.exec(h.get("range")!)!;
      const start = Number(a);
      const end = Math.min(Number(b), bytes.length - 1);
      return new Response(bytes.slice(start, end + 1), {
        status: 206,
        headers: { etag, "content-range": `bytes ${start}-${end}/${bytes.length}` },
      });
    };
    return { fetchFn, seen };
  }

  it("extracts with range requests, sending the ETag back", async () => {
    const { fetchFn, seen } = server();
    const source: TilesSource = httpSource("https://tiles.example/planet.pmtiles", fetchFn);
    const out = join(dir, "http.pmtiles");
    const r = await extractTiles({ source, bounds, out });
    await verify(out, tiles, bounds, 12);
    expect(seen[0]!.ifMatch).toBeNull();
    expect(seen.slice(1).every((s) => s.ifMatch === '"v1"')).toBe(true);
    expect(r.stats.requests).toBe(seen.length);
    // The same file as from disk.
    const disk = await extractTiles({
      source: fileSource(sourceFile("same.pmtiles", tiles, { leafSize: 300 })),
      bounds,
      out: join(dir, "disk"),
    });
    expect(r.sha256).toBe(disk.sha256);
  });

  it("fails with tiles_source_changed when the archive changes mid-read", async () => {
    const { fetchFn } = server((n) => (n < 2 ? '"v1"' : '"v2"'));
    const source = httpSource("https://tiles.example/planet.pmtiles", fetchFn);
    await expect(extractTiles({ source, bounds, out: join(dir, "changed") })).rejects.toMatchObject(
      { code: "tiles_source_changed" },
    );
  });

  it("refuses a server that answers ranges with the whole file", async () => {
    const source = httpSource("https://tiles.example/x", async () => new Response(bytes));
    await expect(extractTiles({ source, bounds, out: join(dir, "200") })).rejects.toMatchObject({
      code: "tiles_source_invalid",
    });
  });

  it("fails with tiles_source_unavailable when the server does not answer", async () => {
    const source = httpSource("https://tiles.example/x", async () => {
      throw new TypeError("fetch failed");
    });
    await expect(extractTiles({ source, bounds, out: join(dir, "down") })).rejects.toMatchObject({
      code: "tiles_source_unavailable",
    });
  });
});

describe("mergeRanges", () => {
  const part = (src: number, length: number) => ({ src, dst: src, length });

  it("joins the smallest gaps first, within the overfetch budget", () => {
    // 400 bytes wanted; a 10% budget is 40 bytes: the gaps of 5 and 30 are read, not the one of 50.
    const spans = mergeRanges(
      [part(0, 100), part(105, 100), part(235, 100), part(385, 100)],
      0.1,
      1e9,
    );
    expect(spans.map((s) => [s.src, s.length, s.parts.length])).toEqual([
      [0, 335, 3],
      [385, 100, 1],
    ]);
  });

  it("keeps each request within the span limit", () => {
    const spans = mergeRanges([part(0, 100), part(100, 100), part(200, 100)], 1, 200);
    expect(spans.every((s) => s.length <= 200)).toBe(true);
    expect(spans.flatMap((s) => s.parts)).toHaveLength(3);
  });

  it("never joins overlapping ranges", () => {
    expect(mergeRanges([part(0, 100), part(50, 100)], 1, 1e9)).toHaveLength(2);
  });
});

describe("plainAttribution", () => {
  it("keeps the text of the source's HTML, entities decoded", () => {
    expect(
      plainAttribution(
        '<a href="https://www.openstreetmap.org/copyright" target="_blank">&copy; OpenStreetMap</a>',
      ),
    ).toBe("© OpenStreetMap");
    expect(plainAttribution("<a>&copy;&nbsp;OSM</a> &amp; <b>Protomaps</b>&#33;")).toBe(
      "© OSM & Protomaps!",
    );
    expect(plainAttribution("© OpenStreetMap contributors")).toBe("© OpenStreetMap contributors");
    expect(plainAttribution("<span></span>")).toBe("");
  });
});
