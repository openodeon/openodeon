/**
 * Response compression for the public sync reads (feeds and snapshots), with bounded memory.
 *
 * Hono's `compress()` pipes every compressible body through its own `CompressionStream`. Each one
 * holds a zlib deflate state of about 280 KiB outside the JavaScript heap until its response is
 * written, and a JSON body built with `c.json()` has no Content-Length, so even the ~120-byte
 * snapshot pointer gets one. When a push brings thousands of apps at once, their pointer requests
 * share one computation and are all answered in the same tick: 10,000 of them asked for
 * 2.7 GB at once and the server was killed for memory.
 *
 * This middleware answers as `compress()` does (the same encoding choice and headers; the bytes
 * are zlib's one-shot gzip or deflate with its defaults), but the body, already in memory, is
 * compressed in one call (`gzipBytes`): a small one where it stands, one at a time, and at most
 * `concurrency` larger ones at a time on other threads; the others wait holding only their body.
 * Native memory for compression is therefore bounded by `concurrency`, however many responses
 * are ready at once.
 */
import { promisify } from "node:util";
import { deflate as deflateCb, deflateSync, gzip as gzipCb, gzipSync } from "node:zlib";
import type { MiddlewareHandler } from "hono";
import { COMPRESSIBLE_CONTENT_TYPE_REGEX } from "hono/compress";
import { parseAccept } from "hono/utils/accept";
import { whole } from "../body.ts";

const gzipAsync = promisify(gzipCb);
const deflateAsync = promisify(deflateCb);

/**
 * Bodies below this size are compressed where they stand, the others on another thread. Handing
 * a body to a thread and back costs more than compressing a small one: the snapshot pointer takes
 * 6 µs here and 30 µs there, a 13 KB snapshot 31 µs and 51 µs. At 64 KiB the loop is held for
 * about 200 µs (measured on Bun 1.4.5, Linux, one CPU).
 */
const INLINE_BELOW = 64 * 1024;

/**
 * The gzip of `input`: the same bytes for the same input whichever way it runs (one zlib, one
 * set of defaults), so a response compressed here and a stored one (`../feed-cache.ts`) are
 * byte for byte the same.
 */
export function gzipBytes(input: Uint8Array | string): Uint8Array | Promise<Uint8Array> {
  const bytes = typeof input === "string" ? Buffer.byteLength(input) : input.length;
  return bytes < INLINE_BELOW ? gzipSync(input) : gzipAsync(input);
}

function deflateBytes(input: Uint8Array): Uint8Array | Promise<Uint8Array> {
  return input.length < INLINE_BELOW ? deflateSync(input) : deflateAsync(input);
}

const ENCODINGS = ["gzip", "deflate"] as const;
type Encoding = (typeof ENCODINGS)[number];
const NO_TRANSFORM = /(?:^|,)\s*?no-transform\s*?(?:,|$)/i;
const VARY_ACCEPT_ENCODING = /(?:^|,)\s*accept-encoding\s*(?:,|$)/i;

/** The encoding `compress()` picks: q=1 first in gzip, deflate order, else the highest q. */
function selectEncoding(header: string | undefined): Encoding | undefined {
  if (header === undefined) return undefined;
  const accepts = parseAccept(header);
  const wildcard = accepts.find((a) => a.type === "*")?.q;
  let best: { encoding: Encoding; q: number } | undefined;
  for (const encoding of ENCODINGS) {
    const q = accepts.find((a) => a.type.toLowerCase() === encoding)?.q ?? wildcard ?? 0;
    if (q === 1) return encoding;
    if (q > 0 && (!best || q > best.q)) best = { encoding, q };
  }
  return best?.encoding;
}

/** Runs at most `max` tasks at a time, the others in arrival order. */
export function limiter(max: number) {
  let running = 0;
  const waiting: (() => void)[] = [];
  return async <T>(task: () => Promise<T>): Promise<T> => {
    if (running >= max) await new Promise<void>((r) => waiting.push(r));
    else running++;
    try {
      return await task();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running--;
    }
  };
}

export interface CompressOptions {
  /** Compressions running at once on other threads, for this process. Default 4. */
  concurrency?: number;
  /**
   * Bodies that declare a smaller Content-Length are sent as they are, as `compress()` does. A
   * body without a declared length is compressed whatever its size, the ~120-byte snapshot pointer
   * included: skipping small bodies here would make these responses differ from shared feed
   * responses, which carry their own gzip bytes and are tested to be byte-identical.
   */
  threshold?: number;
}

/** A shared slot pool per process, so every route's compressions count against one bound. */
const shared = new Map<number, ReturnType<typeof limiter>>();

export function boundedCompress(o: CompressOptions = {}): MiddlewareHandler {
  const concurrency = o.concurrency ?? 4;
  const threshold = o.threshold ?? 1024;
  let run = shared.get(concurrency);
  if (!run) shared.set(concurrency, (run = limiter(concurrency)));
  const slot = run;
  return async function compress(c, next) {
    await next();
    const res = c.res;
    const length = res.headers.get("content-length");
    const type = res.headers.get("content-type");
    if (
      res.status === 206 ||
      res.headers.has("content-encoding") ||
      res.headers.has("transfer-encoding") ||
      c.req.method === "HEAD" ||
      (length && Number(length) < threshold) ||
      !type ||
      !COMPRESSIBLE_CONTENT_TYPE_REGEX.test(type) ||
      NO_TRANSFORM.test(res.headers.get("cache-control") ?? "")
    )
      return;
    const vary = res.headers.get("vary");
    if (vary !== "*" && !(vary && VARY_ACCEPT_ENCODING.test(vary)))
      c.header("vary", vary ? `${vary}, Accept-Encoding` : "Accept-Encoding");
    const encoding = selectEncoding(c.req.header("accept-encoding"));
    if (!encoding || !c.res.body) return;
    const input = new Uint8Array(await c.res.arrayBuffer());
    const compress = encoding === "gzip" ? gzipBytes : deflateBytes;
    const out =
      input.length < INLINE_BELOW ? await compress(input) : await slot(async () => compress(input));
    // Hono copies the previous response's headers onto the new one: adjust them afterwards.
    c.res = new Response(
      whole(new Uint8Array(out.buffer as ArrayBuffer, out.byteOffset, out.byteLength)),
      c.res,
    );
    c.res.headers.delete("content-length");
    c.res.headers.set("content-encoding", encoding);
    const etag = c.res.headers.get("etag");
    if (etag && !etag.startsWith("W/")) c.res.headers.set("etag", `W/${etag}`);
  };
}
