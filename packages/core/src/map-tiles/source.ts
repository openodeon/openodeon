/**
 * Where the extract reads a PMTiles archive from (`ODEON_MAP_TILES_SOURCE`): an `https` URL read
 * with HTTP range requests, or a file read in place. Either answers byte ranges of one version of
 * the archive, and fails with `tiles_source_changed` when the archive changes between two reads:
 * a URL by its ETag (sent back as `If-Match`) and its size, a file by its size and modification
 * time.
 */
import { open, stat, type FileHandle } from "node:fs/promises";
import { MapTilesError } from "./errors.ts";

export interface TilesSource {
  /** The URL or the path, for logs. */
  readonly name: string;
  /**
   * Bytes `offset` to `offset + length` of the archive, fewer only where the archive ends first.
   * Throws a `MapTilesError`.
   */
  read(offset: number, length: number, signal?: AbortSignal): Promise<Uint8Array>;
  /** Fails with `tiles_source_changed` when the archive is no longer the one first read. */
  check(): Promise<void>;
  close(): Promise<void>;
  /** Requests made and bytes received so far. */
  readonly stats: { requests: number; bytes: number };
}

export type Fetch = (url: string, init: RequestInit) => Promise<Response>;

/** A source for `ODEON_MAP_TILES_SOURCE`: an http(s) URL, else a path. */
export function tilesSource(location: string, fetchFn: Fetch = fetch): TilesSource {
  return /^https?:\/\//i.test(location) ? httpSource(location, fetchFn) : fileSource(location);
}

const TIMEOUT_MS = 60_000;

/** An archive served over HTTP with byte ranges (a bucket, a CDN, a static file server). */
export function httpSource(url: string, fetchFn: Fetch = fetch): TilesSource {
  /** The archive's ETag (strong only) and size, from the first answer. */
  let etag: string | null | undefined;
  let size: number | undefined;
  const stats = { requests: 0, bytes: 0 };

  async function get(offset: number, length: number, signal?: AbortSignal): Promise<Response> {
    const headers: Record<string, string> = { range: `bytes=${offset}-${offset + length - 1}` };
    if (etag) headers["if-match"] = etag;
    const timeout = AbortSignal.timeout(TIMEOUT_MS);
    stats.requests++;
    try {
      return await fetchFn(url, {
        headers,
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        redirect: "follow",
      });
    } catch (err) {
      if (signal?.aborted) throw new MapTilesError("interrupted", { cause: err });
      throw new MapTilesError("tiles_source_unavailable", { cause: err });
    }
  }

  return {
    name: url,
    stats,
    async read(offset, length, signal) {
      if (length <= 0) return new Uint8Array(0);
      const res = await get(offset, length, signal);
      if (res.status === 412) {
        await res.body?.cancel();
        throw new MapTilesError("tiles_source_changed");
      }
      if (res.status === 416 && size !== undefined && offset >= size) {
        await res.body?.cancel();
        return new Uint8Array(0);
      }
      if (res.status !== 206) {
        await res.body?.cancel();
        // A 200 is the whole archive: a server without byte ranges is not a source.
        throw new MapTilesError(
          res.status === 200 ? "tiles_source_invalid" : "tiles_source_unavailable",
          { cause: new Error(`${url}: ${res.status}`) },
        );
      }
      const tag = res.headers.get("etag");
      const strong = tag && !tag.startsWith("W/") ? tag : null;
      const total = /\/(\d+)$/.exec(res.headers.get("content-range") ?? "")?.[1];
      const totalSize = total === undefined ? undefined : Number(total);
      if (etag === undefined) {
        etag = strong;
        size = totalSize;
      } else if (
        (etag && strong && strong !== etag) ||
        (size !== undefined && totalSize !== size)
      ) {
        await res.body?.cancel();
        throw new MapTilesError("tiles_source_changed");
      }
      let body: Uint8Array;
      try {
        body = new Uint8Array(await res.arrayBuffer());
      } catch (err) {
        if (signal?.aborted) throw new MapTilesError("interrupted", { cause: err });
        throw new MapTilesError("tiles_source_unavailable", { cause: err });
      }
      stats.bytes += body.length;
      const expected = size === undefined ? length : Math.min(length, size - offset);
      if (body.length !== expected) {
        throw new MapTilesError("tiles_source_unavailable", {
          cause: new Error(`${url}: ${body.length} bytes for ${expected}`),
        });
      }
      return body;
    },
    async check() {
      // Every read after the first carried If-Match and was compared: nothing more to ask.
    },
    async close() {},
  };
}

/** An archive on a disk of this host, read in place. */
export function fileSource(path: string): TilesSource {
  let handle: Promise<{ fh: FileHandle; size: number; mtimeMs: number }> | undefined;
  const stats = { requests: 0, bytes: 0 };
  const opened = () =>
    (handle ??= (async () => {
      try {
        const fh = await open(path, "r");
        const s = await fh.stat();
        return { fh, size: s.size, mtimeMs: s.mtimeMs };
      } catch (err) {
        throw new MapTilesError("tiles_source_unavailable", { cause: err });
      }
    })());
  return {
    name: path,
    stats,
    async read(offset, length, signal) {
      if (signal?.aborted) throw new MapTilesError("interrupted");
      const { fh, size } = await opened();
      const n = Math.max(0, Math.min(length, size - offset));
      const buf = new Uint8Array(n);
      let at = 0;
      while (at < n) {
        const { bytesRead } = await fh.read(buf, at, n - at, offset + at);
        if (bytesRead === 0) throw new MapTilesError("tiles_source_changed");
        at += bytesRead;
      }
      stats.requests++;
      stats.bytes += n;
      return buf;
    },
    async check() {
      const { size, mtimeMs } = await opened();
      // The path now naming another file, or this one written to, means another archive.
      const s = await stat(path).catch(() => null);
      if (!s || s.size !== size || s.mtimeMs !== mtimeMs) {
        throw new MapTilesError("tiles_source_changed");
      }
    },
    async close() {
      if (handle) await (await handle.catch(() => null))?.fh.close();
    },
  };
}
