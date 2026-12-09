/**
 * The extract: a map's own PMTiles archive, cut from the operator's source to
 * the map's `bounds`, zooms 0 to 15 (or the source's last zoom when lower).
 *
 * It works as go-pmtiles' `extract` does, so the two give the same tiles. It is written here, on
 * the `pmtiles` format, because running the `pmtiles` binary would add a second runtime to the
 * server image for one job:
 *
 * 1. Read the source's header and root directory (the first 16 KiB).
 * 2. List the tiles that cover the bounds: every tile of the last zoom the box touches, and their
 *    ancestors (`coveringTileIds`).
 * 3. Walk the directories: keep the tile entries of those ids, cutting runs to them, and fetch the
 *    leaf directories that hold some, several at a time in coalesced requests.
 * 4. Lay out the new archive: tile contents in tile id order, a content addressed by several
 *    entries stored once (as the source stores it once), runs kept. Header, root directory,
 *    metadata (the source's, so its attribution and `vector_layers` carry over) and leaf
 *    directories come first; their sizes are known before any tile is fetched, so an archive
 *    over `maxBytes` fails then, having fetched only directories.
 * 5. Fetch the tile contents in few requests: ranges of the source closer than the overfetch
 *    budget allows are read as one (`mergeRanges`), several requests at a time, each written to
 *    its place in the output file as it arrives. Memory holds at most `concurrency` requests of at
 *    most `spanMax` bytes.
 *
 * Every read after the first sends the source's ETag back (`If-Match`): an archive replaced
 * mid-read fails with `tiles_source_changed` rather than mixing two versions.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { open } from "node:fs/promises";
import { plainAttribution } from "./attribution.ts";
import { MapTilesError } from "./errors.ts";
import {
  buildDirectories,
  Compression,
  coveringTileIds,
  decodeEntries,
  decompress,
  compress,
  firstTileId,
  HEADER_BYTES,
  readHeader,
  ROOT_SPAN,
  writeHeader,
  type Bbox,
  type Entry,
  type Header,
} from "./pmtiles.ts";
import type { TilesSource } from "./source.ts";

/** A map's tile file is at most this large: larger bounds fail with `tiles_too_large`. */
export const MAP_TILES_MAX_BYTES = 64 * 1024 * 1024;
/** The last zoom a map's tile file holds. MapLibre overzooms beyond it. */
export const MAP_TILES_MAX_ZOOM = 15;

export interface ExtractOptions {
  source: TilesSource;
  bounds: Bbox;
  /** The file written. It is created or truncated. */
  out: string;
  /** `MAP_TILES_MAX_ZOOM` by default; the source's last zoom when that is lower. */
  maxZoom?: number;
  /** `MAP_TILES_MAX_BYTES` by default. */
  maxBytes?: number;
  /** Extra bytes a request may read between two wanted ranges, as a share of the wanted bytes. */
  overfetch?: number;
  /** The longest single request, in bytes. */
  spanMax?: number;
  /** Requests at once. */
  concurrency?: number;
  signal?: AbortSignal;
}

export interface ExtractStats {
  /** Requests to the source, and the bytes they returned. */
  requests: number;
  bytesFetched: number;
  leafDirectories: number;
  addressedTiles: number;
  tileEntries: number;
  tileContents: number;
  ms: number;
}

export interface ExtractResult {
  size: number;
  /** Hex sha256 of the file: the map's `tiles.name`. */
  sha256: string;
  /** The source metadata's `attribution`, when it has one. */
  attribution?: string;
  header: Header;
  stats: ExtractStats;
}

/** `ids` (ascending) has one in `[from, to)`. */
function anyIn(ids: readonly number[], from: number, to: number): boolean {
  const i = lowerBound(ids, from);
  return i < ids.length && ids[i]! < to;
}

function lowerBound(ids: readonly number[], v: number): number {
  let lo = 0;
  let hi = ids.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (ids[mid]! < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** A leaf directory's entry, and the first tile id after the ones it covers. */
type Leaf = Entry & { end: number };

/**
 * The tile entries of `dir` for `ids` (runs cut to the ids they hold), and the leaf entries that
 * cover some of them. `end` bounds the last entry of the directory when it is a leaf.
 */
export function relevantEntries(
  dir: readonly Entry[],
  ids: readonly number[],
  end: number,
): { tiles: Entry[]; leaves: Leaf[] } {
  const tiles: Entry[] = [];
  const leaves: Leaf[] = [];
  dir.forEach((e, i) => {
    if (e.runLength === 0) {
      const to = dir[i + 1]?.tileId ?? end;
      if (anyIn(ids, e.tileId, to)) leaves.push({ ...e, end: to });
      return;
    }
    // The ids of this run that are wanted, grouped into runs of consecutive ids.
    let k = lowerBound(ids, e.tileId);
    const stop = e.tileId + e.runLength;
    while (k < ids.length && ids[k]! < stop) {
      const start = ids[k]!;
      let run = 1;
      while (k + run < ids.length && ids[k + run] === start + run && start + run < stop) run++;
      tiles.push({ tileId: start, offset: e.offset, length: e.length, runLength: run });
      k += run;
    }
  });
  return { tiles, leaves };
}

/** A part to copy: `length` bytes from `src` in the source to `dst` in the output. */
interface Part {
  src: number;
  dst: number;
  length: number;
}

/** One request: `length` bytes from `src`, holding `parts`. */
export interface Span {
  src: number;
  length: number;
  parts: Part[];
}

/**
 * `parts` grouped into requests. Neighbouring parts (by source offset) are joined, smallest gap
 * first, while the bytes read between them stay within `overfetch` of the wanted total and no
 * request passes `spanMax`, as go-pmtiles' `mergeRanges` does (without the span limit).
 */
export function mergeRanges(parts: readonly Part[], overfetch: number, spanMax: number): Span[] {
  const sorted = [...parts].sort((a, b) => a.src - b.src);
  const n = sorted.length;
  if (!n) return [];
  let budget = Math.floor(sorted.reduce((s, p) => s + p.length, 0) * overfetch);
  const gaps = sorted.slice(0, -1).map((p, i) => {
    const gap = sorted[i + 1]!.src - (p.src + p.length);
    return { i, gap: gap < 0 ? Infinity : gap };
  });
  gaps.sort((a, b) => a.gap - b.gap || a.i - b.i);
  // Each run of joined parts, by its first and last index.
  const first = sorted.map((_, i) => i);
  const last = sorted.map((_, i) => i);
  const end = (i: number) => sorted[i]!.src + sorted[i]!.length;
  for (const { i, gap } of gaps) {
    if (gap > budget) break;
    const a = first[i]!;
    const b = last[i + 1]!;
    if (end(b) - sorted[a]!.src > spanMax) continue;
    budget -= gap;
    first[b] = a;
    last[a] = b;
  }
  const spans: Span[] = [];
  for (let i = 0; i < n; i = last[i]! + 1) {
    const j = last[i]!;
    spans.push({
      src: sorted[i]!.src,
      length: end(j) - sorted[i]!.src,
      parts: sorted.slice(i, j + 1),
    });
  }
  return spans;
}

/** Runs `fn` over `items`, `n` at a time; the first failure stops the rest from starting. */
async function eachLimited<T>(items: readonly T[], n: number, fn: (t: T) => Promise<void>) {
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const item = items[next++]!;
      try {
        await fn(item);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(n, items.length) }, worker));
}

/**
 * Lays out the tile data of the new archive: entries by tile id with offsets into it, the parts
 * to copy from the source, and the counts of the header. A content several entries address is
 * stored once, at its first entry, as go-pmtiles' `reencodeEntries` does.
 */
function layOut(entries: readonly Entry[]) {
  const out: Entry[] = [];
  const parts: Part[] = [];
  const seen = new Map<number, number>();
  let dst = 0;
  let addressed = 0;
  for (const e of entries) {
    addressed += e.runLength;
    const at = seen.get(e.offset);
    if (at !== undefined) {
      out.push({ ...e, offset: at });
      continue;
    }
    const prev = parts.at(-1);
    if (prev && prev.src + prev.length === e.offset) prev.length += e.length;
    else parts.push({ src: e.offset, dst, length: e.length });
    seen.set(e.offset, dst);
    out.push({ ...e, offset: dst });
    dst += e.length;
  }
  return { entries: out, parts, dataLength: dst, addressed, contents: seen.size };
}

function decodeDirectory(bytes: Uint8Array, c: Compression): Entry[] {
  try {
    return decodeEntries(decompress(bytes, c));
  } catch (err) {
    throw new MapTilesError("tiles_source_invalid", { cause: err });
  }
}

/** Writes the extract of `bounds` from `source` to `out`. Throws a `MapTilesError`. */
export async function extractTiles(o: ExtractOptions): Promise<ExtractResult> {
  const started = performance.now();
  const { source, bounds, signal } = o;
  const maxBytes = o.maxBytes ?? MAP_TILES_MAX_BYTES;
  const overfetch = o.overfetch ?? 0.05;
  const spanMax = o.spanMax ?? 4 * 1024 * 1024;
  const concurrency = o.concurrency ?? 4;
  const aborted = () => {
    if (signal?.aborted) throw new MapTilesError("interrupted");
  };

  // 1. Header and root directory.
  const head = await source.read(0, ROOT_SPAN, signal);
  const src = readHeader(head);
  if (!src) throw new MapTilesError("tiles_source_invalid", { cause: new Error("not PMTiles v3") });
  const ic = src.internalCompression;
  if (ic !== Compression.Gzip && ic !== Compression.None) {
    throw new MapTilesError("tiles_source_invalid", {
      cause: new Error(`internal compression ${ic}`),
    });
  }
  const rootEnd = src.rootDirectoryOffset + src.rootDirectoryLength;
  const rootBytes =
    rootEnd <= head.length
      ? head.subarray(src.rootDirectoryOffset, rootEnd)
      : await source.read(src.rootDirectoryOffset, src.rootDirectoryLength, signal);
  const root = decodeDirectory(rootBytes, ic);

  // 2. The tiles of the bounds.
  const minZoom = src.minZoom;
  const maxZoom = Math.min(o.maxZoom ?? MAP_TILES_MAX_ZOOM, src.maxZoom);
  if (minZoom > maxZoom) {
    throw new MapTilesError("tiles_source_invalid", { cause: new Error(`zooms ${minZoom}+`) });
  }
  const ids = coveringTileIds(bounds, minZoom, maxZoom);
  const end = firstTileId(maxZoom + 1);

  // 3. Tile entries, through as many levels of leaf directories as there are.
  const top = relevantEntries(root, ids, end);
  const tiles = top.tiles;
  let leaves = top.leaves;
  let leafDirectories = 0;
  for (let depth = 0; leaves.length; depth++) {
    if (depth >= 4) {
      throw new MapTilesError("tiles_source_invalid", { cause: new Error("directories too deep") });
    }
    const spans = mergeRanges(
      leaves.map((l, i) => ({ src: src.leafDirectoryOffset + l.offset, dst: i, length: l.length })),
      overfetch,
      spanMax,
    );
    const next: Leaf[] = [];
    await eachLimited(spans, concurrency, async (s) => {
      aborted();
      const bytes = await source.read(s.src, s.length, signal);
      for (const p of s.parts) {
        const dir = decodeDirectory(bytes.subarray(p.src - s.src, p.src - s.src + p.length), ic);
        const found = relevantEntries(dir, ids, leaves[p.dst]!.end);
        tiles.push(...found.tiles);
        next.push(...found.leaves);
        leafDirectories++;
      }
    });
    leaves = next;
  }
  tiles.sort((a, b) => a.tileId - b.tileId);
  if (!tiles.length) {
    throw new MapTilesError("tiles_outside_source");
  }

  // 4. The new archive's layout.
  const layout = layOut(tiles);
  const dirs = buildDirectories(layout.entries, Compression.Gzip);
  const rawMeta = await source.read(src.jsonMetadataOffset, src.jsonMetadataLength, signal);
  let attribution: string | undefined;
  try {
    const meta = JSON.parse(new TextDecoder().decode(decompress(rawMeta, ic))) as unknown;
    const a = (meta as { attribution?: unknown } | null)?.attribution;
    // Stored as plain text (`plainAttribution`): every client draws it as text.
    const text = typeof a === "string" ? plainAttribution(a) : "";
    if (text) attribution = text;
  } catch (err) {
    throw new MapTilesError("tiles_source_invalid", { cause: err });
  }
  const meta = ic === Compression.Gzip ? rawMeta : compress(rawMeta, Compression.Gzip);
  const metaAt = HEADER_BYTES + dirs.root.length;
  const leavesAt = metaAt + meta.length;
  const dataAt = leavesAt + dirs.leaves.length;
  const size = dataAt + layout.dataLength;
  if (size > maxBytes) throw new MapTilesError("tiles_too_large");

  const header: Header = {
    specVersion: 3,
    rootDirectoryOffset: HEADER_BYTES,
    rootDirectoryLength: dirs.root.length,
    jsonMetadataOffset: metaAt,
    jsonMetadataLength: meta.length,
    leafDirectoryOffset: leavesAt,
    leafDirectoryLength: dirs.leaves.length,
    tileDataOffset: dataAt,
    tileDataLength: layout.dataLength,
    numAddressedTiles: layout.addressed,
    numTileEntries: layout.entries.length,
    numTileContents: layout.contents,
    clustered: true,
    internalCompression: Compression.Gzip,
    tileCompression: src.tileCompression,
    tileType: src.tileType,
    minZoom,
    maxZoom,
    minLon: bounds.west,
    minLat: bounds.south,
    maxLon: bounds.east,
    maxLat: bounds.north,
    centerZoom: Math.min(maxZoom, Math.max(minZoom, src.centerZoom)),
    centerLon: (bounds.west + bounds.east) / 2,
    centerLat: (bounds.south + bounds.north) / 2,
  };

  // 5. Write, then fetch the tiles into their places.
  const fh = await open(o.out, "w");
  try {
    await fh.truncate(size);
    for (const [bytes, at] of [
      [writeHeader(header), 0],
      [dirs.root, HEADER_BYTES],
      [meta, metaAt],
      [dirs.leaves, leavesAt],
    ] as const) {
      if (bytes.length) await fh.write(bytes, 0, bytes.length, at);
    }
    const spans = mergeRanges(
      layout.parts.map((p) => ({ ...p, src: src.tileDataOffset + p.src })),
      overfetch,
      spanMax,
    );
    await eachLimited(spans, concurrency, async (s) => {
      aborted();
      const bytes = await source.read(s.src, s.length, signal);
      if (bytes.length !== s.length) {
        throw new MapTilesError("tiles_source_invalid", { cause: new Error("archive ends early") });
      }
      for (const p of s.parts) {
        await fh.write(bytes, p.src - s.src, p.length, dataAt + p.dst);
      }
    });
  } finally {
    await fh.close();
  }
  await source.check();

  const hash = createHash("sha256");
  for await (const chunk of createReadStream(o.out)) hash.update(chunk as Buffer);
  return {
    size,
    sha256: hash.digest("hex"),
    ...(attribution ? { attribution } : {}),
    header,
    stats: {
      requests: source.stats.requests,
      bytesFetched: source.stats.bytes,
      leafDirectories,
      addressedTiles: layout.addressed,
      tileEntries: layout.entries.length,
      tileContents: layout.contents,
      ms: Math.round(performance.now() - started),
    },
  };
}
