/**
 * The PMTiles v3 format (github.com/protomaps/PMTiles, spec/v3), as far as the extract needs it:
 * the header, directories and their encoding, and the tiles that cover an area. Reading leans on
 * the `pmtiles` package (the header, varints, tile ids); writing is ours.
 *
 * An archive is a 127-byte header, a root directory, the JSON metadata, leaf directories and the
 * tile data, in that order here. A directory is a list of entries `{ tileId, offset, length,
 * runLength }` in tile id order: a tile entry (`runLength` > 0) addresses `runLength` consecutive
 * tile ids holding the same bytes of the tile data; a leaf entry (`runLength` 0) points into the
 * leaf directories and covers the ids up to the next entry. Tile ids number the tiles of zoom 0,
 * then 1, and so on, each zoom along its Hilbert curve.
 */
import { gunzipSync, gzipSync, constants } from "node:zlib";
import {
  bytesToHeader,
  Compression,
  readVarint,
  zxyToTileId,
  type Entry,
  type Header,
} from "pmtiles";

export { Compression, type Entry, type Header } from "pmtiles";

export const HEADER_BYTES = 127;
/** The header and the root directory fit in the first 16 KiB of an archive. */
export const ROOT_SPAN = 16_384;
const MAGIC = "PMTiles";

/** The archive's header, or null when the bytes are not a PMTiles v3 header. */
export function readHeader(bytes: Uint8Array): Header | null {
  if (bytes.length < HEADER_BYTES) return null;
  if (new TextDecoder().decode(bytes.subarray(0, 7)) !== MAGIC || bytes[7] !== 3) return null;
  const copy = bytes.slice(0, HEADER_BYTES);
  return bytesToHeader(copy.buffer);
}

const setUint64 = (v: DataView, at: number, n: number) => {
  v.setUint32(at, n % 2 ** 32, true);
  v.setUint32(at + 4, Math.floor(n / 2 ** 32), true);
};
const e7 = (deg: number) => Math.round(deg * 1e7);

/** The 127 bytes of `h`. Positions are written in units of 1e-7 degrees, rounded. */
export function writeHeader(h: Header): Uint8Array {
  const out = new Uint8Array(HEADER_BYTES);
  out.set(new TextEncoder().encode(MAGIC));
  const v = new DataView(out.buffer);
  v.setUint8(7, 3);
  setUint64(v, 8, h.rootDirectoryOffset);
  setUint64(v, 16, h.rootDirectoryLength);
  setUint64(v, 24, h.jsonMetadataOffset);
  setUint64(v, 32, h.jsonMetadataLength);
  setUint64(v, 40, h.leafDirectoryOffset);
  setUint64(v, 48, h.leafDirectoryLength ?? 0);
  setUint64(v, 56, h.tileDataOffset);
  setUint64(v, 64, h.tileDataLength ?? 0);
  setUint64(v, 72, h.numAddressedTiles);
  setUint64(v, 80, h.numTileEntries);
  setUint64(v, 88, h.numTileContents);
  v.setUint8(96, h.clustered ? 1 : 0);
  v.setUint8(97, h.internalCompression);
  v.setUint8(98, h.tileCompression);
  v.setUint8(99, h.tileType);
  v.setUint8(100, h.minZoom);
  v.setUint8(101, h.maxZoom);
  v.setInt32(102, e7(h.minLon), true);
  v.setInt32(106, e7(h.minLat), true);
  v.setInt32(110, e7(h.maxLon), true);
  v.setInt32(114, e7(h.maxLat), true);
  v.setUint8(118, h.centerZoom);
  v.setInt32(119, e7(h.centerLon), true);
  v.setInt32(123, e7(h.centerLat), true);
  return out;
}

// Directories

/** Appends `n` (an integer below 2^53) as an unsigned LEB128 varint. */
function pushVarint(out: number[], n: number) {
  while (n >= 0x80) {
    out.push((n % 0x80) | 0x80);
    n = Math.floor(n / 0x80);
  }
  out.push(n);
}

/** A directory's entries, encoded as the spec's appendix A.1 says, before compression. */
export function encodeEntries(entries: readonly Entry[]): Uint8Array {
  const out: number[] = [];
  pushVarint(out, entries.length);
  let last = 0;
  for (const e of entries) {
    pushVarint(out, e.tileId - last);
    last = e.tileId;
  }
  for (const e of entries) pushVarint(out, e.runLength);
  for (const e of entries) pushVarint(out, e.length);
  entries.forEach((e, i) => {
    const prev = entries[i - 1];
    pushVarint(out, prev && e.offset === prev.offset + prev.length ? 0 : e.offset + 1);
  });
  return Uint8Array.from(out);
}

/** A directory's entries from its bytes after decompression (appendix A.2). */
export function decodeEntries(bytes: Uint8Array): Entry[] {
  const p = { buf: bytes, pos: 0 };
  const n = readVarint(p);
  const entries: Entry[] = [];
  let last = 0;
  for (let i = 0; i < n; i++) {
    last += readVarint(p);
    entries.push({ tileId: last, offset: 0, length: 0, runLength: 1 });
  }
  for (const e of entries) e.runLength = readVarint(p);
  for (const e of entries) e.length = readVarint(p);
  for (let i = 0; i < n; i++) {
    const v = readVarint(p);
    const prev = entries[i - 1];
    entries[i]!.offset = v === 0 && prev ? prev.offset + prev.length : v - 1;
  }
  if (p.pos > bytes.length) throw new RangeError("directory ends early");
  return entries;
}

/** Bytes compressed as `c` says. Only none and gzip are written or read here. */
export function compress(bytes: Uint8Array, c: Compression): Uint8Array {
  if (c === Compression.None) return bytes;
  if (c === Compression.Gzip) return gzipSync(bytes, { level: constants.Z_BEST_COMPRESSION });
  throw new RangeError(`unsupported compression ${c}`);
}

export function decompress(bytes: Uint8Array, c: Compression): Uint8Array {
  if (c === Compression.None) return bytes;
  if (c === Compression.Gzip) return gunzipSync(bytes);
  throw new RangeError(`unsupported compression ${c}`);
}

/** The largest compressed root directory: what is left of the first 16 KiB after the header. */
export const ROOT_MAX = ROOT_SPAN - HEADER_BYTES;

/**
 * The root directory and the leaf directories (concatenated) of an archive holding `entries`
 * (tile entries, by tile id), compressed with `c`. All in the root when it fits in `ROOT_MAX`;
 * otherwise the entries are cut into leaves of equal count, from 4096 up by a fifth at a time,
 * until the root of leaf pointers fits, as go-pmtiles does. `leafSize` forces leaves of that many
 * entries (synthetic archives in tests).
 */
export function buildDirectories(
  entries: readonly Entry[],
  c: Compression,
  leafSize?: number,
): { root: Uint8Array; leaves: Uint8Array; leafCount: number } {
  if (entries.length < 16_384 && leafSize === undefined) {
    const root = compress(encodeEntries(entries), c);
    if (root.length <= ROOT_MAX) return { root, leaves: new Uint8Array(0), leafCount: 0 };
  }
  let size = leafSize ?? Math.max(4096, entries.length / 3500);
  for (;;) {
    const step = Math.max(1, Math.floor(size));
    const pointers: Entry[] = [];
    const parts: Uint8Array[] = [];
    let at = 0;
    for (let i = 0; i < entries.length; i += step) {
      const leaf = compress(encodeEntries(entries.slice(i, i + step)), c);
      pointers.push({ tileId: entries[i]!.tileId, offset: at, length: leaf.length, runLength: 0 });
      parts.push(leaf);
      at += leaf.length;
    }
    const root = compress(encodeEntries(pointers), c);
    if (root.length <= ROOT_MAX)
      return { root, leaves: concat(parts, at), leafCount: parts.length };
    size *= 1.2;
  }
}

export function concat(parts: readonly Uint8Array[], total?: number): Uint8Array {
  const out = new Uint8Array(total ?? parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

// Covering an area

/** The first tile id of zoom `z`: the count of tiles of all lower zooms. */
export const firstTileId = (z: number) => (4 ** z - 1) / 3;

const MERCATOR_LAT = 85.0511287798066;

/** The tile column of longitude `lng` at zoom `z`. */
export function tileX(lng: number, z: number): number {
  const n = 2 ** z;
  return Math.min(n - 1, Math.max(0, Math.floor(((lng + 180) / 360) * n)));
}

/** The tile row of latitude `lat` at zoom `z` (Web Mercator, row 0 at the north). */
export function tileY(lat: number, z: number): number {
  const n = 2 ** z;
  const phi = (Math.max(-MERCATOR_LAT, Math.min(MERCATOR_LAT, lat)) * Math.PI) / 180;
  const y = ((1 - Math.log(Math.tan(phi) + 1 / Math.cos(phi)) / Math.PI) / 2) * n;
  return Math.min(n - 1, Math.max(0, Math.floor(y)));
}

export interface Bbox {
  west: number;
  south: number;
  east: number;
  north: number;
}

/**
 * The ids, ascending, of the tiles from `minZoom` to `maxZoom` that cover `b`: every tile of
 * `maxZoom` the box touches, and their ancestors down to `minZoom`.
 */
export function coveringTileIds(b: Bbox, minZoom: number, maxZoom: number): number[] {
  const ids = new Set<number>();
  for (let z = maxZoom; z >= minZoom; z--) {
    const shift = 2 ** (maxZoom - z);
    const x0 = Math.floor(tileX(b.west, maxZoom) / shift);
    const x1 = Math.floor(tileX(b.east, maxZoom) / shift);
    const y0 = Math.floor(tileY(b.north, maxZoom) / shift);
    const y1 = Math.floor(tileY(b.south, maxZoom) / shift);
    for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) ids.add(zxyToTileId(z, x, y));
  }
  return [...ids].sort((a, b) => a - b);
}

// Writing a whole archive

export interface ArchiveTile {
  z: number;
  x: number;
  y: number;
  data: Uint8Array;
}

/**
 * A complete clustered archive of `tiles`, built in memory: for fixtures and tests (a source to
 * extract from), and for the demo. Equal contents are stored once and consecutive ids with equal
 * contents share an entry, as go-pmtiles writes them.
 */
export function writeArchive(o: {
  tiles: readonly ArchiveTile[];
  metadata: Record<string, unknown>;
  tileType: number;
  tileCompression: Compression;
  internalCompression?: Compression;
  bounds?: Bbox;
  leafSize?: number;
}): Uint8Array {
  const ic = o.internalCompression ?? Compression.Gzip;
  const byId = [...o.tiles]
    .map((t) => ({ id: zxyToTileId(t.z, t.x, t.y), t }))
    .sort((a, b) => a.id - b.id);
  const entries: Entry[] = [];
  const contents = new Map<string, number>();
  const blobs: Uint8Array[] = [];
  let at = 0;
  for (const { id, t } of byId) {
    const key = Buffer.from(t.data).toString("base64");
    let offset = contents.get(key);
    if (offset === undefined) {
      offset = at;
      contents.set(key, at);
      blobs.push(t.data);
      at += t.data.length;
    }
    const last = entries.at(-1);
    if (last && last.offset === offset && last.tileId + last.runLength === id) last.runLength++;
    else entries.push({ tileId: id, offset, length: t.data.length, runLength: 1 });
  }
  const dirs = buildDirectories(entries, ic, o.leafSize);
  const meta = compress(new TextEncoder().encode(JSON.stringify(o.metadata)), ic);
  const zooms = o.tiles.map((t) => t.z);
  const b = o.bounds ?? { west: -180, south: -85, east: 180, north: 85 };
  const metaAt = HEADER_BYTES + dirs.root.length;
  const header: Header = {
    specVersion: 3,
    rootDirectoryOffset: HEADER_BYTES,
    rootDirectoryLength: dirs.root.length,
    jsonMetadataOffset: metaAt,
    jsonMetadataLength: meta.length,
    leafDirectoryOffset: metaAt + meta.length,
    leafDirectoryLength: dirs.leaves.length,
    tileDataOffset: metaAt + meta.length + dirs.leaves.length,
    tileDataLength: at,
    numAddressedTiles: byId.length,
    numTileEntries: entries.length,
    numTileContents: blobs.length,
    clustered: true,
    internalCompression: ic,
    tileCompression: o.tileCompression,
    tileType: o.tileType,
    minZoom: Math.min(...zooms),
    maxZoom: Math.max(...zooms),
    minLon: b.west,
    minLat: b.south,
    maxLon: b.east,
    maxLat: b.north,
    centerZoom: Math.min(...zooms),
    centerLon: (b.west + b.east) / 2,
    centerLat: (b.south + b.north) / 2,
  };
  return concat([writeHeader(header), dirs.root, meta, dirs.leaves, ...blobs]);
}
