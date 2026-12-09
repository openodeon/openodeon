/**
 * Where an event's apps reach the API.
 *
 * An event with a verified custom domain serves the part of the API its apps call on that domain,
 * under `APP_API_PREFIX`: `https://festival.example/_/api/v1/snapshots/current` is
 * `/v1/snapshots/current` on the install that serves festival.example. The address moves with the
 * organizer's DNS, so a build freezes it into the app instead of the install's own address. An
 * event without one has the install's address (`ODEON_BASE_URL`).
 *
 * An install that deleted an organization after it moved answers the apps of its events `308` to
 * the same path on the organization's new address, with `MOVED_ERROR` in the body.
 */
import { z } from "zod";

/** The path under which an event's hostnames serve the app API. Not a page slug: `_` is not. */
export const APP_API_PREFIX = "/_/api";

/**
 * The API paths an app calls, and the checkout, order and ticket pages of the website call from
 * the browser, as served below `APP_API_PREFIX`: an exact path, a prefix ending in `/`, or a path
 * whose `*` segments match any one segment (Caddy's glob). The proxies (both Caddyfiles, the site)
 * pass these and nothing else: no sign-in, admin, operator or MCP route answers on an organizer's
 * domain, so no session cookie is ever set for it.
 */
export const APP_API_PATHS = [
  "/v1/snapshots/",
  "/v1/feeds/",
  "/v1/live",
  "/v1/devices",
  "/v1/devices/",
  "/v1/app/link-claim",
  "/v1/forms/",
  "/v1/media-files/",
  "/v1/map-tiles/",
  "/v1/map-styles/",
  "/v1/events/*/availability",
  "/v1/events/*/checkout",
  "/v1/events/*/orders",
  "/v1/events/*/orders/*",
  "/v1/events/*/orders/*/*",
  "/v1/events/*/tickets/*",
  "/v1/events/*/tickets/*/*",
  "/v1/events/*/tickets/*/*/*",
  "/v1/events/*/codes/check",
] as const;

/** Whether `path` (below the prefix) is one an app calls. */
export function isAppApiPath(path: string): boolean {
  return APP_API_PATHS.some((p) =>
    p.includes("*") ? globMatch(p, path) : p.endsWith("/") ? path.startsWith(p) : path === p,
  );
}

/** Whether `path` has the segments of `pattern`, a `*` matching any one segment. */
function globMatch(pattern: string, path: string): boolean {
  const want = pattern.split("/");
  const got = path.split("/");
  return want.length === got.length && want.every((w, i) => w === "*" || w === got[i]);
}

/**
 * The header an app's own requests name its event in (a uuid), for the moved answer. Sent on
 * every request, also those that name the event in `event=`: a device's own calls name only the
 * device, whose row an install the event left no longer has, and feeds and the live channel name
 * an edition. One rule in the clients is kept over a list of the routes that need it. Routes read
 * the query, and only the moved answer reads the header.
 */
export const EVENT_HEADER = "X-Odeon-Event";

/** The error code of the moved answer. */
export const MOVED_ERROR = "event_moved";

/**
 * An API address: `https://host[:port][/path]`, without a user, a query or a fragment.
 * `http` is taken for `localhost` and `127.0.0.1` only, a development install. Stored as
 * `normalizeApiAddress` writes it.
 */
export const apiAddress = z
  .string()
  .max(2048)
  .refine((s) => {
    let u: URL;
    try {
      u = new URL(s.trim());
    } catch {
      return false;
    }
    const local = u.hostname === "localhost" || u.hostname === "127.0.0.1";
    s = s.trim();
    return (
      (u.protocol === "https:" || (u.protocol === "http:" && local)) &&
      !u.username &&
      !u.password &&
      !u.search &&
      !u.hash &&
      !s.includes("?") &&
      !s.includes("#") &&
      !/\s/.test(s)
    );
  }, "an https address without a user, query or fragment");

/** An API address as stored and compared: trimmed, without a trailing slash. */
export function normalizeApiAddress(s: string): string {
  return s.trim().replace(/\/+$/, "");
}

/**
 * The address an event's apps use: the API on the event's primary custom domain while it is
 * verified and not in `error` (`primaryHost`), else the install's address.
 */
export function eventApiUrl(primaryHost: string | null, installApiUrl: string): string {
  return primaryHost
    ? `https://${primaryHost}${APP_API_PREFIX}`
    : installApiUrl.replace(/\/+$/, "");
}
