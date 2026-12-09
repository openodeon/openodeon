/**
 * `/_/media/*`: media files streamed from the server's `/v1/media-files/*`, so images
 * are same-origin and visitors never need the API host. A proxy in front may answer this path
 * from the server itself. Paths are content-addressed by their signature, so a file is immutable.
 * `/_/map/*` does the same for maps' tile files.
 */
import type { ApiClient } from "./api.ts";
import { CACHE_IMMUTABLE, NO_STORE } from "./cache.ts";

/** `/{org}/{media}/{signature}[/{variant}]`: nothing else is asked of the server. */
const MEDIA_PATH = /^(\/[A-Za-z0-9._~-]+){3,4}$/;

const REQUEST_HEADERS = ["range", "if-none-match", "if-modified-since", "accept"];
const RESPONSE_HEADERS = [
  "content-type",
  "content-length",
  "content-range",
  "accept-ranges",
  "etag",
  "last-modified",
  "content-disposition",
  "location",
];

/** `/{org}/{name}.pmtiles`: a map's tile file. */
const MAP_TILES_PATH = /^\/[A-Za-z0-9_-]{1,128}\/[0-9a-f]{64}\.pmtiles$/;

/**
 * The server's answer for a media path, with the site's caching. `cacheControl` replaces the
 * immutable default (the favicon is an address that can change).
 */
export async function serveMedia(
  api: ApiClient,
  path: string,
  request: Headers,
  cacheControl = CACHE_IMMUTABLE,
): Promise<Response> {
  if (!MEDIA_PATH.test(path) || path.includes("..")) {
    return new Response(null, { status: 404, headers: { "cache-control": NO_STORE } });
  }
  return relay(() => api.media(path, forwardedOf(request)), cacheControl);
}

/**
 * `/_/map/{org}/{name}.pmtiles`: a map's tile file streamed from the server's
 * `/v1/map-tiles/*`, byte ranges included, so the map's `connect-src 'self'` holds. Immutable, as
 * the name is the file's sha256.
 */
export async function serveMapTiles(
  api: ApiClient,
  path: string,
  request: Headers,
  method: string,
): Promise<Response> {
  if (!MAP_TILES_PATH.test(path)) {
    return new Response(null, { status: 404, headers: { "cache-control": NO_STORE } });
  }
  return relay(() => api.mapTiles(path, forwardedOf(request), method), CACHE_IMMUTABLE);
}

function forwardedOf(request: Headers): Record<string, string> {
  const forwarded: Record<string, string> = {};
  for (const name of REQUEST_HEADERS) {
    const value = request.get(name);
    if (value) forwarded[name] = value;
  }
  return forwarded;
}

async function relay(send: () => Promise<Response>, cacheControl: string): Promise<Response> {
  let res: Response;
  try {
    res = await send();
  } catch {
    return new Response(null, { status: 502, headers: { "cache-control": NO_STORE } });
  }
  const headers = new Headers();
  for (const name of RESPONSE_HEADERS) {
    const value = res.headers.get(name);
    if (value) headers.set(name, value);
  }
  const ok = res.status === 200 || res.status === 206 || res.status === 304;
  headers.set("cache-control", ok || res.status === 308 ? cacheControl : NO_STORE);
  // A width off the ladder: the server's redirect to the ladder's URL, relative, passed on.
  if (res.status === 308 && headers.has("location")) {
    await res.body?.cancel().catch(() => {});
    return new Response(null, { status: 308, headers });
  }
  // The range asked for starts past the end: said as the server says it.
  if (res.status === 416) {
    await res.body?.cancel().catch(() => {});
    return new Response(null, { status: 416, headers });
  }
  if (!ok) {
    await res.body?.cancel().catch(() => {});
    headers.delete("content-length");
    headers.delete("content-type");
    return new Response(null, { status: res.status === 404 ? 404 : 502, headers });
  }
  return new Response(res.status === 304 ? null : res.body, { status: res.status, headers });
}
