/**
 * `/_/api/*`: the part of the API an event's apps call, on the event's own names, for
 * a proxy that sends every path of a site host to the site. The shipped Caddyfiles send these
 * paths to the server themselves. Only the apps' paths (`APP_API_PATHS`) are passed, with their
 * method, body and the headers an app sends; the answer streams back as the server gives it, a
 * redirect included (the moved answer), and the live channel unbuffered.
 */
import { APP_API_PREFIX, isAppApiPath } from "@openodeon/schema";
import type { Fetch } from "./api.ts";
import { NO_STORE } from "./cache.ts";

const REQUEST_HEADERS = [
  "accept",
  "authorization",
  "cache-control",
  "content-type",
  "if-none-match",
  "last-event-id",
  "range",
  "user-agent",
  "x-odeon-client",
  "x-odeon-event",
];

/** Hop-by-hop headers, and those `fetch` has already acted on (it decompresses the body). */
const DROPPED_RESPONSE_HEADERS = new Set([
  "connection",
  "keep-alive",
  "transfer-encoding",
  "content-encoding",
  "content-length",
]);

export interface AppApiRequest {
  method: string;
  /** The path and query as the visitor asked, `/_/api/v1/...?...`. */
  pathAndQuery: string;
  headers: Headers;
  body: ReadableStream<Uint8Array> | null;
  /** `X-Forwarded-For` to send: what the site received with the peer it accepted. */
  forwardedFor: string | undefined;
  proto: string;
  host: string;
}

/** The server's answer to an app's request, or 404 for a path no app calls. */
export async function relayAppApi(
  apiUrl: string,
  r: AppApiRequest,
  fetchFn: Fetch = fetch,
): Promise<Response> {
  const rest = r.pathAndQuery.slice(APP_API_PREFIX.length);
  const path = rest.split("?")[0] ?? "";
  if (!isAppApiPath(path) || path.includes("..")) {
    return new Response(null, { status: 404, headers: { "cache-control": NO_STORE } });
  }
  const headers = new Headers({ "accept-encoding": "identity" });
  for (const name of REQUEST_HEADERS) {
    const value = r.headers.get(name);
    if (value) headers.set(name, value);
  }
  if (r.forwardedFor) headers.set("x-forwarded-for", r.forwardedFor);
  headers.set("x-forwarded-proto", r.proto);
  headers.set("x-forwarded-host", r.host);
  const hasBody = r.method !== "GET" && r.method !== "HEAD" && r.body !== null;
  let res: Response;
  try {
    res = await fetchFn(`${apiUrl.replace(/\/+$/, "")}${rest}`, {
      method: r.method,
      headers,
      redirect: "manual",
      ...(hasBody ? { body: r.body, duplex: "half" } : {}),
    } as RequestInit);
  } catch {
    return new Response(null, { status: 502, headers: { "cache-control": NO_STORE } });
  }
  const out = new Headers();
  res.headers.forEach((value, name) => {
    if (!DROPPED_RESPONSE_HEADERS.has(name)) out.set(name, value);
  });
  return new Response(res.body, { status: res.status, headers: out });
}
