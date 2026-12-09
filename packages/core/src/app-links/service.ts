/**
 * App links: what the public page, the association files and the install match read.
 * Public, with no session: every read finds the event's organization first, from the request's
 * host or the event id in the path, then works inside its `withOrg`.
 *
 * - An event's links answer while its identity names an iOS bundle id or an Android application
 *   id (an event "has an app"), on its hosts with a base domain and on the API host without one
 *   (`address.ts`). The other form answers nothing.
 * - A tap on the App Store button of a link with a target writes a row of `app_link_taps`: the
 *   event, the target and an HMAC of the event and the client's address (an IPv6 one by its /64),
 *   keyed by HKDF from the install's secrets key as the website's visitor hash is. The
 *   address itself is never stored. An address writes `TAP_ADDRESS_LIMIT` rows in
 *   `TAP_ADDRESS_WINDOW_MS`, an event holds `TAP_EVENT_LIMIT` rows of the last hour, and a post
 *   from another site writes none; past that, or then, a tap still goes to the store, without
 *   a row.
 * - The app's first launch claims: the rows of its event with its address's hash, from the last
 *   hour. One target among them is answered and the rows go; none, or several different ones,
 *   answer no link. `CLAIM_ADDRESS_LIMIT` claims per address in `CLAIM_ADDRESS_WINDOW_MS`.
 *   The address alone decides. The iOS version is not part of the match: Safari reports a frozen
 *   `18_x` in its `User-Agent` while the app knows the real version, so the two would never
 *   agree. Phones behind one address are one phone to the match, so an install within the hour
 *   of someone else's tap on the same network opens on that person's target. Targets are public
 *   screens of the same event, so the cost is a surprising first screen. A tap and a launch from
 *   different addresses (iCloud Private Relay, mobile data then Wi-Fi) match nothing.
 * - The clipboard does not carry the target: iOS shows a paste prompt, and the page would
 *   overwrite what the person had copied. Neither does an App Clip: it costs a second target in
 *   every tenant build, with its own size limit and review.
 * - With matching off (`ODEON_APP_LINK_MATCHING=false`), taps write nothing and claims answer no
 *   link, without a new build of any app.
 * - A target that carries a buyer's link (`order/<token>`, `ticket/<token>`) is never recorded:
 *   the page answers it with a redirect to the order's or the ticket's page on the website
 *   (`buyerPage`), and a tap that names one goes to the store without a row.
 *
 * Rate limits are in process memory, as for the website's hits.
 */
import { createHmac, hkdfSync } from "node:crypto";
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  APP_LINK_PATH,
  formatAppLinkTarget,
  isSecretAppLinkTarget,
  parseAccessToken,
  parseAppLinkTarget,
  uuid,
  type AppLinkEntity,
  type AppLinkTarget,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { readAppMedia, readIdentityRow } from "../builds/apps.ts";
import { ServiceError } from "../errors.ts";
import { addressKey } from "../insights/hits.ts";
import type { MediaAddress } from "../media/urls.ts";
import { publicLookup } from "../organizations/suspension.ts";
import { createWindowLimiter, type WindowLimiter } from "../rate.ts";
import { canonicalSiteHost, hostEvent } from "../site-domains/domains.ts";
import { orderPages } from "../tickets/orders.ts";
import { tokenMatches } from "../tickets/tokens.ts";
import { apiLinkAddress, type AppLinkOptions } from "./address.ts";

/** Whether an entry of the current edition puts its item on the website, as the feeds have it. */
const entryPublic = (entries: string, column: string) =>
  sql.raw(`EXISTS (SELECT 1 FROM ${entries} e WHERE e.${column} = x.id
    AND e.edition_id = odeon_current_edition(x.event_id) AND e.deleted_at IS NULL
    AND e.status = 'published' AND (e.published_at IS NULL OR e.published_at <= now()))`);

/**
 * Where an item a link names has its page on the website: its table, the `site.detailPages` key
 * of its kind, and what makes it public there. An article is public by its own state (one of
 * another edition is not on the website); a participant, an activity or a place by its entry in
 * the current edition. A session has no page: it leads where its schedule row does
 * (`sessionTarget`).
 */
const ENTITY_PAGES: Record<
  Exclude<AppLinkEntity, "session">,
  { table: string; detailPages: string; public: ReturnType<typeof sql.raw> }
> = {
  activity: {
    table: "activities",
    detailPages: "activities",
    public: entryPublic("activity_entries", "activity_id"),
  },
  article: {
    table: "articles",
    detailPages: "articles",
    public: sql.raw(
      `x.status = 'published' AND (x.published_at IS NULL OR x.published_at <= now())
      AND (x.edition_id IS NULL OR x.edition_id = odeon_current_edition(x.event_id))`,
    ),
  },
  participant: {
    table: "participants",
    detailPages: "participants",
    public: entryPublic("lineup_entries", "participant_id"),
  },
  place: {
    table: "places",
    detailPages: "places",
    public: entryPublic("place_entries", "place_id"),
  },
};

/**
 * Where a public session of the current edition leads on the website: its first activity public
 * there, else its first headliner public there (its first participant when none is billed
 * `headliner`); null when it names neither.
 */
async function sessionTarget(
  tx: Tx,
  sessionId: string,
): Promise<{ entity: "activity" | "participant"; id: string } | null> {
  const [row] = (
    await tx.execute(sql`
      SELECT
        (SELECT sa.activity_id FROM session_activities sa JOIN activities x ON x.id = sa.activity_id
          WHERE sa.session_id = s.id AND x.deleted_at IS NULL
            AND ${ENTITY_PAGES.activity.public}
          ORDER BY sa.position, sa.activity_id LIMIT 1) AS activity_id,
        (SELECT sp.participant_id FROM session_participants sp
          JOIN participants x ON x.id = sp.participant_id
          WHERE sp.session_id = s.id AND x.deleted_at IS NULL
            AND ${ENTITY_PAGES.participant.public}
          ORDER BY sp.billing <> 'headliner', sp.position, sp.participant_id LIMIT 1) AS participant_id
      FROM sessions s
      WHERE s.id = ${sessionId} AND s.deleted_at IS NULL
        AND s.edition_id = odeon_current_edition(s.event_id)
        AND s.status = 'published' AND (s.published_at IS NULL OR s.published_at <= now())`)
  ).rows as { activity_id: string | null; participant_id: string | null }[];
  if (row?.activity_id) return { entity: "activity", id: row.activity_id };
  if (row?.participant_id) return { entity: "participant", id: row.participant_id };
  return null;
}

/** Rows a client address writes at most in `TAP_ADDRESS_WINDOW_MS`. */
export const TAP_ADDRESS_LIMIT = 30;
export const TAP_ADDRESS_WINDOW_MS = 10 * 60_000;
/** Rows of the last hour an event holds at most: past them a tap writes none. */
export const TAP_EVENT_LIMIT = 2000;
/** Claims per client address in `CLAIM_ADDRESS_WINDOW_MS`. */
export const CLAIM_ADDRESS_LIMIT = 20;
export const CLAIM_ADDRESS_WINDOW_MS = 10 * 60_000;

/** The event of a request for its links, and the form of the address it came to. */
export interface AppLinkEvent {
  orgId: string;
  eventId: string;
  /** `host`: one of the event's hostnames. `api`: the API host, `/app/{eventId}`. */
  form: "host" | "api";
}

/** What the page of a link shows: the app, its stores and the website. */
export interface AppLinkPage {
  eventId: string;
  defaultLocale: string;
  enabledLocales: string[];
  /** The name under the icon, `{ locale: name }`. */
  displayName: Record<string, string>;
  icon: MediaAddress | null;
  urlScheme: string | null;
  /** Present when the identity names a bundle id. */
  ios: { bundleId: string; ascAppId: string | null; listed: boolean } | null;
  /** Present when the identity names an application id. */
  android: { applicationId: string; listed: boolean } | null;
  /** The event's published website, without a trailing slash; null when it has none. */
  siteUrl: string | null;
  /**
   * The page of the link's target on that website, by locale, as a path with the locale's prefix
   * (`/films/the-gleaners`, `/fr/films/les-glaneurs`): for a participant, activity, place or
   * article that is public on the website while the live version names a page for its kind, and
   * for a session the page its schedule row leads to. Absent otherwise.
   */
  sitePaths?: Record<string, string>;
}

export interface AppLinkServiceOptions extends AppLinkOptions {
  /** `ODEON_SITE_URL`: where the website answers for an event without a hostname. */
  siteUrl?: string | null;
  /** `ODEON_SECRETS_KEY`: the address hash's key is derived from it. */
  secretsKey: string;
  /** Whether taps are recorded and claims answered (`ODEON_APP_LINK_MATCHING`). */
  matching: boolean;
  limiter?: WindowLimiter;
  /** `TAP_EVENT_LIMIT`, for tests. */
  tapEventLimit?: number;
}

/** `apple-app-site-association` as Apple reads it. */
export interface AppleAppSiteAssociation {
  applinks: { details: { appIDs: string[]; components: { "/": string }[] }[] };
}

/** One statement of `assetlinks.json`. */
export interface AssetLinkStatement {
  relation: ["delegate_permission/common.handle_all_urls"];
  target: { namespace: "android_app"; package_name: string; sha256_cert_fingerprints: string[] };
}

export interface AppLinkService {
  /** The event a hostname routes to; null when none, or its organization is suspended. */
  eventOfHost(host: string): Promise<AppLinkEvent | null>;
  /** The event of `/app/{eventId}` on the API host; null with a base domain or when unknown. */
  eventOfApiPath(eventId: string): Promise<AppLinkEvent | null>;
  /** What the page of a link to `target` shows; null when the event has no app. */
  page(ev: AppLinkEvent, target?: AppLinkTarget): Promise<AppLinkPage | null>;
  /**
   * Where a browser goes for a link to an order or a ticket the app did not open: the order's or
   * the ticket's page on the website, in the order's locale. Null when the token opens no order or
   * ticket of the event, or the install knows no address for the website.
   */
  buyerPage(
    ev: AppLinkEvent,
    target: Extract<AppLinkTarget, { kind: "order" | "ticket" }>,
  ): Promise<string | null>;
  /**
   * A tap on the App Store button of a link to `target` (`""` for the app's home), which must be
   * one the grammar allows: records it, in its canonical form, for the claim when matching is on,
   * there is a target and `record` is not false. Answers the App Store id to send the client to,
   * or null when the event's app is not listed there.
   */
  tapIos(
    ev: AppLinkEvent,
    target: string,
    address: string | null,
    o?: { record?: boolean },
  ): Promise<string | null>;
  /**
   * The target the app of `eventId` opens on its first launch, or null. Throws `event_not_found`
   * (404) and `rate_limited` (429, `retryAfter`).
   */
  claim(eventId: string, address: string | null): Promise<string | null>;
  /** The host's association file for iOS; null when no app of it names a team and a bundle id. */
  appleAppSiteAssociation(ev: AppLinkEvent | "api"): Promise<AppleAppSiteAssociation | null>;
  /** The host's `assetlinks.json`; null when no app of it has certificate fingerprints. */
  assetLinks(ev: AppLinkEvent | "api"): Promise<AssetLinkStatement[] | null>;
}

/** Deletes the taps older than an hour, the work of `app_links.cleanup`. Returns how many went. */
export async function deleteStaleAppLinkTaps(tx: Tx): Promise<number> {
  const r = await tx.execute(sql`
    DELETE FROM app_link_taps WHERE created_at < now() - interval '1 hour'`);
  return r.rowCount ?? 0;
}

const suspended = (err: unknown) =>
  err instanceof ServiceError && err.code === "organization_suspended";

export function createAppLinkService(db: Db, o: AppLinkServiceOptions): AppLinkService {
  const limiter = o.limiter ?? createWindowLimiter();
  const key = Buffer.from(
    hkdfSync("sha256", o.secretsKey, Buffer.alloc(0), "openodeon app link taps v1", 32),
  );
  const addressHash = (eventId: string, address: string) =>
    createHmac("sha256", key)
      .update(`${eventId}\n${addressKey(address)}`)
      .digest("hex");

  async function identityOf(ev: AppLinkEvent) {
    return withOrg(db, ev.orgId, (tx) => readIdentityRow(tx, ev.eventId));
  }

  /** The published website's address, or null. */
  async function siteOf(tx: Tx, eventId: string): Promise<string | null> {
    const [site] = (
      await tx.execute(
        sql`SELECT 1 FROM sites WHERE event_id = ${eventId} AND live_version IS NOT NULL`,
      )
    ).rows;
    if (!site) return null;
    const { host } = await canonicalSiteHost(tx, o, eventId);
    if (host) return `https://${host}`;
    return o.siteUrl ? o.siteUrl.replace(/\/+$/, "") : null;
  }

  /**
   * The paths of an item's page on the live website, by locale: the page the live version names
   * for the item's kind (`site.detailPages`), then the item's slug, each in the locale, else in the
   * event's default locale, as the feeds serve them. Empty when the item is not public on the
   * website (`ENTITY_PAGES`) or the site has no page for its kind.
   */
  async function itemPaths(
    tx: Tx,
    eventId: string,
    entity: AppLinkEntity,
    itemId: string,
    defaultLocale: string,
    locales: string[],
  ): Promise<Record<string, string>> {
    if (!uuid.safeParse(itemId).success) return {};
    if (entity === "session") {
      const target = await sessionTarget(tx, itemId);
      return target ? itemPaths(tx, eventId, target.entity, target.id, defaultLocale, locales) : {};
    }
    const kind = ENTITY_PAGES[entity];
    const [row] = (
      await tx.execute(sql`
        SELECT v.body -> 'pages' AS pages,
          v.body -> 'site' -> 'detailPages' ->> ${kind.detailPages} AS page_id, x.slug
        FROM sites s
        JOIN site_versions v ON v.event_id = s.event_id AND v.version = s.live_version
        JOIN ${sql.raw(kind.table)} x ON x.event_id = s.event_id AND x.id = ${itemId}
        WHERE s.event_id = ${eventId} AND x.deleted_at IS NULL AND ${kind.public}`)
    ).rows as {
      pages: { id: string; slug?: Record<string, string> }[] | null;
      page_id: string | null;
      slug: Record<string, string>;
    }[];
    const page = row?.page_id ? row.pages?.find((p) => p.id === row.page_id) : undefined;
    if (!row || !page) return {};
    const out: Record<string, string> = {};
    for (const locale of locales) {
      const parent = page.slug?.[locale] ?? page.slug?.[defaultLocale];
      const slug = row.slug[locale] ?? row.slug[defaultLocale];
      if (parent && slug) {
        out[locale] = `${locale === defaultLocale ? "" : `/${locale}`}/${parent}/${slug}`;
      }
    }
    return out;
  }

  return {
    async eventOfHost(host) {
      try {
        const found = await hostEvent(db, o, host);
        return found ? { ...found, form: "host" } : null;
      } catch (err) {
        if (suspended(err)) return null;
        throw err;
      }
    },

    async eventOfApiPath(eventId) {
      if (o.baseDomain || !uuid.safeParse(eventId).success) return null;
      try {
        const [found] = await publicLookup<{ org_id: string }>(
          db,
          sql`odeon_public_event_by_id(${eventId})`,
        );
        return found ? { orgId: found.org_id, eventId, form: "api" } : null;
      } catch (err) {
        if (suspended(err)) return null;
        throw err;
      }
    },

    page(ev, target) {
      return withOrg(db, ev.orgId, async (tx): Promise<AppLinkPage | null> => {
        const row = await readIdentityRow(tx, ev.eventId);
        if (!row?.ios_bundle_id && !row?.android_application_id) return null;
        const [event] = (
          await tx.execute(sql`
            SELECT default_locale, enabled_locales FROM events
            WHERE id = ${ev.eventId} AND deleted_at IS NULL`)
        ).rows as { default_locale: string; enabled_locales: string[] }[];
        if (!event) return null;
        const siteUrl = await siteOf(tx, ev.eventId);
        const sitePaths =
          siteUrl && target?.kind === "entity"
            ? await itemPaths(
                tx,
                ev.eventId,
                target.entity,
                target.id,
                event.default_locale,
                event.enabled_locales,
              )
            : undefined;
        const media = await readAppMedia(tx, ev.eventId);
        const [icon] = media.iconId
          ? ((
              await tx.execute(sql`
                SELECT file_id FROM media WHERE id = ${media.iconId} AND deleted_at IS NULL`)
            ).rows as { file_id: string }[])
          : [];
        return {
          eventId: ev.eventId,
          defaultLocale: event.default_locale,
          enabledLocales: event.enabled_locales,
          displayName: row.display_name,
          icon: icon ? { orgId: ev.orgId, id: media.iconId!, fileId: icon.file_id } : null,
          urlScheme: row.url_scheme,
          ios: row.ios_bundle_id
            ? {
                bundleId: row.ios_bundle_id,
                ascAppId: row.asc_app_id,
                listed: row.ios_store_listed && row.asc_app_id !== null,
              }
            : null,
          android: row.android_application_id
            ? { applicationId: row.android_application_id, listed: row.android_store_listed }
            : null,
          siteUrl,
          ...(sitePaths && Object.keys(sitePaths).length ? { sitePaths } : {}),
        };
      });
    },

    buyerPage(ev, target) {
      const token = parseAccessToken(target.token);
      if (!token) return Promise.resolve(null);
      return withOrg(db, ev.orgId, async (tx) => {
        const [row] = (
          await tx.execute(
            token.kind === "order"
              ? sql`SELECT id, event_id, access_secret, token_version, locale FROM orders
                  WHERE id = ${token.id}`
              : sql`SELECT t.id, t.event_id, t.access_secret, t.token_version, o.locale
                  FROM tickets t JOIN orders o ON o.id = t.order_id WHERE t.id = ${token.id}`,
          )
        ).rows as {
          id: string;
          event_id: string;
          access_secret: string;
          token_version: number;
          locale: string | null;
        }[];
        if (
          !row ||
          row.event_id !== ev.eventId ||
          !tokenMatches(token, {
            id: row.id,
            accessSecret: row.access_secret,
            tokenVersion: row.token_version,
          })
        ) {
          return null;
        }
        const pages = await orderPages(
          tx,
          { baseDomain: o.baseDomain, siteUrl: o.siteUrl ?? null },
          ev.eventId,
          row.locale,
        );
        if (!pages) return null;
        return target.kind === "order" ? pages.order(target.token) : pages.ticket(target.token);
      });
    },

    async tapIos(ev, given, address, opts = {}) {
      const parsed = parseAppLinkTarget(given);
      if (!parsed) throw new ServiceError("invalid_body", 400, { field: "target" });
      const target = formatAppLinkTarget(parsed);
      const row = await identityOf(ev);
      if (!row?.ios_bundle_id || !row.ios_store_listed || !row.asc_app_id) return null;
      // A buyer's link is never kept, so no install opens on it.
      const record = !isSecretAppLinkTarget(parsed) && opts.record !== false;
      if (o.matching && record && target !== "" && address !== null) {
        const rate = limiter.hit(
          `app-link-tap ${addressKey(address)}`,
          TAP_ADDRESS_LIMIT,
          TAP_ADDRESS_WINDOW_MS,
        );
        if (rate.ok) {
          await withOrg(db, ev.orgId, (tx) =>
            tx.execute(sql`
              INSERT INTO app_link_taps (org_id, event_id, target, address_hash)
              SELECT ${ev.orgId}, ${ev.eventId}, ${target}, ${addressHash(ev.eventId, address)}
              WHERE (SELECT count(*) FROM app_link_taps WHERE event_id = ${ev.eventId}
                AND created_at > now() - interval '1 hour') < ${o.tapEventLimit ?? TAP_EVENT_LIMIT}`),
          );
        }
      }
      return row.asc_app_id;
    },

    async claim(eventId, address) {
      const rate = limiter.hit(
        `app-link-claim ${addressKey(address)}`,
        CLAIM_ADDRESS_LIMIT,
        CLAIM_ADDRESS_WINDOW_MS,
      );
      if (!rate.ok) throw new ServiceError("rate_limited", 429, { retryAfter: rate.retryAfter });
      const [found] = await publicLookup<{ org_id: string }>(
        db,
        sql`odeon_public_event_by_id(${eventId})`,
      );
      if (!found) throw new ServiceError("event_not_found", 404);
      if (!o.matching || address === null) return null;
      const hash = addressHash(eventId, address);
      return withOrg(db, found.org_id, async (tx) => {
        const targets = (
          await tx.execute(sql`
            SELECT DISTINCT target FROM app_link_taps
            WHERE event_id = ${eventId} AND address_hash = ${hash}
              AND created_at > now() - interval '1 hour'
            LIMIT 2`)
        ).rows as { target: string }[];
        if (targets.length !== 1) return null;
        await tx.execute(sql`
          DELETE FROM app_link_taps WHERE event_id = ${eventId} AND address_hash = ${hash}`);
        return targets[0]!.target;
      });
    },

    async appleAppSiteAssociation(ev) {
      const apps = await appsOf(ev);
      const details = apps
        .filter((a) => a.ios_bundle_id && a.apple_team_id)
        .map((a) => {
          const path = ev === "api" ? apiLinkAddress(o.baseUrl, a.event_id).path : APP_LINK_PATH;
          return {
            appIDs: [`${a.apple_team_id}.${a.ios_bundle_id}`],
            components: [{ "/": path }, { "/": `${path}/*` }],
          };
        });
      return details.length ? { applinks: { details } } : null;
    },

    async assetLinks(ev) {
      const apps = await appsOf(ev);
      const seen = new Set<string>();
      const statements: AssetLinkStatement[] = [];
      for (const a of apps) {
        if (!a.android_application_id || !a.android_cert_fingerprints.length) continue;
        const id = `${a.android_application_id}\n${[...a.android_cert_fingerprints].sort().join()}`;
        if (seen.has(id)) continue;
        seen.add(id);
        statements.push({
          relation: ["delegate_permission/common.handle_all_urls"],
          target: {
            namespace: "android_app",
            package_name: a.android_application_id,
            sha256_cert_fingerprints: a.android_cert_fingerprints,
          },
        });
      }
      return statements.length ? statements : null;
    },
  };

  /**
   * The apps an association file names: the event's, or on the API host of an install without a
   * base domain, every app of the install. That file shows every organization's event, bundle
   * and package ids, which is acceptable because such an install is one operator's. Apple reads
   * at most 128 KB of it, some 800 apps.
   */
  async function appsOf(ev: AppLinkEvent | "api"): Promise<LinkApp[]> {
    if (ev === "api") {
      if (o.baseDomain) return [];
      return (await db.execute(sql`SELECT * FROM odeon_public_link_apps()`))
        .rows as unknown as LinkApp[];
    }
    const row = await identityOf(ev);
    return row ? [{ event_id: ev.eventId, ...row }] : [];
  }
}

interface LinkApp {
  event_id: string;
  ios_bundle_id: string | null;
  apple_team_id: string | null;
  android_application_id: string | null;
  android_cert_fingerprints: string[];
}
