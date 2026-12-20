/**
 * The extract against synthetic sources written by `writeArchive`, read back
 * with the `pmtiles` reader: every tile of the bounds present with the source's bytes, nothing
 * else, the header and metadata right, with and without leaf directories on either side.
 */
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Compression, PMTiles, TileType, zxyToTileId, type Source } from "pmtiles";
import { afterAll, describe, expect, it } from "vitest";
import {
  coveringTileIds,
  extractTiles,
  fileSource as openFile,
  httpSource,
  readHeader,
  writeArchive,
  type ArchiveTile,
  type Bbox,
  type TilesSource,
} from "../src/index.ts";
import { tileX, tileY } from "../src/map-tiles/pmtiles.ts";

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
});
