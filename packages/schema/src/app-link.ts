/**
 * App links: an https address that opens an event's app, `https://{host}/app[/{target}]`.
 *
 * A target is what the app's URL scheme opens, written the same way after the link's
 * path: `session/<id>`, `activity/<id>`, `participant/<id>`, `place/<id>`, `article/<id>`, `screen/<id>`,
 * `collection/<key>/<id>`, `map` and `map/<mapId>`, the map forms with an optional
 * `?feature=<id>`. The empty target opens the app's home. The rules for ids, collection keys and
 * feature ids are those the apps run in the Rust core (`crates/core/src/app_link.rs`). `settings` opens a screen of the app, not content,
 * and is not a link target on the web.
 *
 * Two targets carry a buyer's secret link (G3): `order/<orderToken>` and `ticket/<ticketToken>`
 * (the tokens of `ACCESS_TOKEN`, whose dots `isAppLinkId` refuses). The app claims the order or the
 * ticket with them. They are never recorded as a tap, never put in Google Play's `referrer` or in
 * `apple-itunes-app`, and the web answers them with a redirect to the order's or the ticket's page
 * (`isSecretAppLinkTarget`). Content never names one (`appLinkTargetSchema`).
 */
import { z } from "zod";
import { parseAccessToken } from "./orders.ts";

/** The path an event's hostnames answer app links under. */
export const APP_LINK_PATH = "/app";

/** Hostnames a build claims at most (`linkHosts` of the build manifest). */
export const APP_LINK_HOSTS_MAX = 8;

/** Longest target, in characters: the longest the grammar allows fits. */
export const APP_LINK_TARGET_MAX = 256;

export const APP_LINK_ENTITIES = [
  "session",
  "activity",
  "participant",
  "place",
  "article",
] as const;
export type AppLinkEntity = (typeof APP_LINK_ENTITIES)[number];

/** What a target opens. */
export type AppLinkTarget =
  | { kind: "home" }
  | { kind: "entity"; entity: AppLinkEntity; id: string }
  | { kind: "screen"; id: string }
  | { kind: "collection"; key: string; id: string }
  | { kind: "map"; mapId: string | null; feature: string | null }
  | { kind: "order"; token: string }
  | { kind: "ticket"; token: string };

/** Whether a target carries a buyer's secret link: an order's or a ticket's token. */
export const isSecretAppLinkTarget = (
  t: AppLinkTarget,
): t is Extract<AppLinkTarget, { kind: "order" | "ticket" }> =>
  t.kind === "order" || t.kind === "ticket";

/** An item's id in a link: 1 to 64 ASCII letters, digits, `-` and `_`. */
export const isAppLinkId = (s: string): boolean => /^[A-Za-z0-9_-]{1,64}$/.test(s);

/** A custom collection's key: a slug, `[a-z0-9]+(-[a-z0-9]+)*`, at most 64 characters. */
export const isAppLinkCollectionKey = (s: string): boolean =>
  s.length <= 64 && /^[a-z0-9]+(-[a-z0-9]+)*$/.test(s);

/** A map feature's id: a feature's, or `place:<placeId>` for a place drawn without one. */
export const isAppLinkFeatureId = (s: string): boolean =>
  isAppLinkId(s.startsWith("place:") ? s.slice(6) : s);

/**
 * What a target opens, or null when the grammar does not allow it. `target` is the part of the
 * address after the link's path and its slash, query included: `session/<id>`,
 * `map/<mapId>?feature=<id>`.
 *
 * As lenient as the apps' scheme (the Rust core's `app_link`; `vectors/app-links.json` holds both):
 * path segments are percent-decoded and empty ones dropped (a trailing slash, `session//abc`), the
 * kind is read in any case, a fragment is dropped, and the query is ignored but for a map's first
 * `feature`. Extra segments, an invalid id or key, a bad feature id and `settings` are refused.
 * `formatAppLinkTarget` writes the one canonical form back.
 */
export function parseAppLinkTarget(target: string): AppLinkTarget | null {
  if (target.length > APP_LINK_TARGET_MAX) return null;
  const hash = target.indexOf("#");
  if (hash !== -1) target = target.slice(0, hash);
  const q = target.indexOf("?");
  const path = q === -1 ? target : target.slice(0, q);
  const query = q === -1 ? "" : target.slice(q + 1);
  const parts: string[] = [];
  for (const raw of path.split("/")) {
    if (raw === "") continue;
    try {
      parts.push(decodeURIComponent(raw));
    } catch {
      return null;
    }
  }
  if (parts.length === 0) return { kind: "home" };
  const [a, b] = parts.slice(1);
  // ASCII letters only: no other character folds into a kind.
  const head = parts[0]!.replace(/[A-Z]/g, (c) => c.toLowerCase());
  if (head === "map") {
    if (parts.length > 2 || (a !== undefined && !isAppLinkId(a))) return null;
    const feature = new URLSearchParams(query).get("feature") || null;
    if (feature !== null && !isAppLinkFeatureId(feature)) return null;
    return { kind: "map", mapId: a ?? null, feature };
  }
  if (head === "order" || head === "ticket") {
    // A buyer's link: `order/{orderId}.{mac}`, `ticket/{ticketId}.v|m.{mac}`.
    const token = parts.length === 2 ? parseAccessToken(a!) : null;
    if (!token || (token.kind === "order") !== (head === "order")) return null;
    return { kind: head, token: a! };
  }
  if (head === "collection") {
    return parts.length === 3 && isAppLinkCollectionKey(a!) && isAppLinkId(b!)
      ? { kind: "collection", key: a!, id: b! }
      : null;
  }
  if (parts.length !== 2 || !isAppLinkId(a!)) return null;
  if (head === "screen") return { kind: "screen", id: a! };
  if ((APP_LINK_ENTITIES as readonly string[]).includes(head)) {
    return { kind: "entity", entity: head as AppLinkEntity, id: a! };
  }
  return null;
}

/** A target as written in an address: `""` for the home, the feature percent-encoded. */
export function formatAppLinkTarget(t: AppLinkTarget): string {
  switch (t.kind) {
    case "home":
      return "";
    case "entity":
      return `${t.entity}/${t.id}`;
    case "screen":
      return `screen/${t.id}`;
    case "collection":
      return `collection/${t.key}/${t.id}`;
    case "map":
      return (
        (t.mapId ? `map/${t.mapId}` : "map") +
        (t.feature ? `?feature=${encodeURIComponent(t.feature)}` : "")
      );
    case "order":
    case "ticket":
      return `${t.kind}/${t.token}`;
  }
}

/** Whether the grammar allows a target. The empty target, the app's home, is one. */
export const isAppLinkTarget = (target: string): boolean => parseAppLinkTarget(target) !== null;

/** A target content may name: one the grammar allows that carries no buyer's secret link. */
export const appLinkTargetSchema = z
  .string()
  .max(APP_LINK_TARGET_MAX)
  .refine(
    (t) => {
      const parsed = parseAppLinkTarget(t);
      return parsed !== null && !isSecretAppLinkTarget(parsed);
    },
    { message: "app_link_target_invalid" },
  );

/** A hostname as an app claims it: lowercase DNS labels, no port. */
export const appLinkHost = z
  .string()
  .max(253)
  .regex(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/);

/**
 * The path app links are under: `/app` on an event's hostnames, or the API's path prefix and
 * `/app/{eventId}` on an install without a base domain.
 */
export const appLinkPath = z
  .string()
  .max(512)
  .regex(
    /^(\/[A-Za-z0-9._~-]+)*\/app(\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})?$/,
  );
