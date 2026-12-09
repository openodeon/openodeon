/**
 * The website's hits: one count a visitor's browser sends through the
 * site (`POST /_/hit`, forwarded as `POST /v1/hits`), added to the event's web counters.
 *
 * - A hit whose user agent names a bot, or that has none, is dropped.
 * - A page view adds to the page's `page_view` and to the whole site's (kind `''`), to its URL
 *   path's and its locale's `page_view` (kinds `path` and `locale`), to the entity's `view` on a
 *   detail page, and to `referrer`. Its visitor is counted once per day and site: sha256 of the
 *   day's salt, the site's id, the address and the user agent goes in `stat_visitors`, and a new
 *   row adds one to the whole site's `daily_uniques` and one to `visitor` for each of the
 *   visitor's country (from the address, when a country database is configured), device class,
 *   browser family and operating system family (from the user agent). The salt is derived by HKDF
 *   from the install's secrets key and the day. The address and the user agent are never stored.
 * - A path is the one the page was served at, as the module sends it: no query, no fragment,
 *   the locale prefix kept, no trailing slash but on a locale's home (`/`, `/fr/`). Its locale is
 *   the enabled locale its first segment names, else the event's default one. A site keeps
 *   `HIT_PATHS_MAX` distinct paths a day; the rest, and a path that is not a plain URL path of at
 *   most `STAT_PATH_MAX` characters, count as `other`.
 * - A referrer is counted by host, or by `utm_source`, which wins when both are known. One on the
 *   site's own names is dropped. A site keeps `HIT_REFERRERS_MAX` distinct values a day; the rest,
 *   and a value that is not a plain host or source of at most 64 characters, count as `other`.
 * - Any other ref id (a page's, an entity's, a partner's, a promo's) is not checked against
 *   content, but a `promo_slot` one must be `{promo id}:{slot}`. A site keeps `HIT_IDS_MAX`
 *   distinct ref ids of each metric and kind a day; the rest count as `other`.
 * - Counts go in the UTC hour the server takes the hit. A visitor's day is the local day of the
 *   current edition's time zone then, the day the apps count their daily installs in; the caps
 *   above are per UTC day.
 * - An address may send `HIT_ADDRESS_LIMIT` hits in `HIT_ADDRESS_WINDOW_MS`, in process memory as
 *   for form posts: with several server processes each keeps its own count.
 *
 * Hits are added up in process memory and written about once a second (`HIT_FLUSH_MS`), each
 * event's in one transaction: the visitor hashes first, then the counts through `addStatCounts`,
 * which adds to what is there, so several processes sum. A hash is written with
 * `ON CONFLICT DO NOTHING`, and only a hash that was new adds a daily visitor, as when each page
 * view wrote its own. The caps are applied when the counts are written, under a transaction lock
 * per event, so flushes of several processes never pass a cap together. Counts not yet written are
 * lost if the process dies; `flush` writes them, and a server calls it before it stops. Whether an
 * event's site is published and measures, and its own hostnames, are read once per `HIT_CACHE_MS`.
 *
 * `deleteStaleVisitors` is the work of the daily `insights.cleanup` job.
 */
import { createHash, hkdfSync } from "node:crypto";
import { withOrg, type Db, type Tx } from "@openodeon/db";
import {
  STAT_NONE,
  STAT_PATH_MAX,
  STAT_REF_ID_MAX,
  STAT_VIEW_KINDS,
  statCountFits,
  anyStatRefId,
  statKindSchema,
  statMetricSchema,
  statRefId,
  statRefIdFits,
} from "@openodeon/schema";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { ServiceError } from "../errors.ts";
import { publicLookup } from "../organizations/suspension.ts";
import { createWindowLimiter, type WindowLimiter } from "../rate.ts";
import { classifyAgent } from "./agent.ts";
import type { CountryLookup } from "./country.ts";
import { addStatCounts, statDayAt, statHourAt, type StatAdd, type StatHourAdd } from "./write.ts";

/** The version of a hit. */
export const HIT_VERSION = 1;
/** Largest hit, in bytes, at the site and at the server. */
export const HIT_BODY_MAX = 1024;
/** Distinct referrers and `utm_source` values a site keeps per day; the rest count as `other`. */
export const HIT_REFERRERS_MAX = 200;
/** The ref id of the referrers past the cap or not counted by their name. */
export const HIT_REFERRER_OTHER = "other";
/** Distinct URL paths a site keeps per day; the rest count as `other`. */
export const HIT_PATHS_MAX = 1000;
/** The ref id of the paths past the cap or not counted as they are. */
export const HIT_PATH_OTHER = "other";
/**
 * Distinct ref ids of one metric and kind a site keeps per day (pages, entities, partners); the
 * rest count as `other`. A festival has far fewer pages and entities: the cap bounds the rows
 * one visitor can add by sending made-up ids.
 */
export const HIT_IDS_MAX = 2000;
/** How long hits are added up in memory before they are written. */
export const HIT_FLUSH_MS = 1000;
/** How long an event's site and hostnames, as read for its hits, are kept. */
export const HIT_CACHE_MS = 5000;
/** Hits per address in `HIT_ADDRESS_WINDOW_MS`. */
export const HIT_ADDRESS_LIMIT = 600;
export const HIT_ADDRESS_WINDOW_MS = 10 * 60_000;

/** A referrer as the browser names it: the referring host, or the page's `utm_source`. */
const hitReferrerSchema = z.object({
  k: z.enum(["host", "utm"]),
  /** Folded into `other` past 64 characters or when it is not a plain host or source. */
  id: z.string().min(1).max(256),
});

const hitShape = {
  v: z.literal(HIT_VERSION),
  m: statMetricSchema,
  k: statKindSchema.optional(),
  /** A promo in one slot (`promo_slot`) is `{promo id}:{slot}`; every other ref id is `statRefId`. */
  id: anyStatRefId.optional(),
  /** A page view of a detail page: the entity it shows. */
  view: z.object({ k: z.enum(STAT_VIEW_KINDS), id: statRefId }).optional(),
  /** A page view's referrer. */
  ref: hitReferrerSchema.optional(),
  /**
   * A page view's URL path as the site served it, locale prefix included. Folded into `other`
   * past `STAT_PATH_MAX` characters or when it is not a plain path.
   */
  path: z.string().min(1).max(512).optional(),
};

type HitFields = z.infer<z.ZodObject<typeof hitShape>>;

/** The checks a hit's fields pass, with the path of the field that fails. */
function checkHit(h: HitFields, ctx: z.RefinementCtx) {
  // A referrer is counted through a page view's `ref`, where its cap applies, a path and a locale
  // through its `path`, and a visitor's traits by the server.
  if (
    h.m === "referrer" ||
    h.m === "visitor" ||
    (h.m === "page_view" && h.k !== undefined && h.k !== "page") ||
    !statCountFits("web", h.m, h.k ?? STAT_NONE)
  ) {
    ctx.addIssue({ code: "custom", path: [h.k === undefined ? "m" : "k"] });
  } else if ((h.k === undefined) !== (h.id === undefined)) {
    ctx.addIssue({ code: "custom", path: ["id"] });
  } else if (h.k !== undefined && h.id !== undefined && !statRefIdFits(h.k, h.id)) {
    ctx.addIssue({ code: "custom", path: ["id"] });
  }
  if (h.m !== "page_view") {
    if (h.view) ctx.addIssue({ code: "custom", path: ["view"] });
    if (h.ref) ctx.addIssue({ code: "custom", path: ["ref"] });
    if (h.path) ctx.addIssue({ code: "custom", path: ["path"] });
  }
}

/**
 * What the module on a page sends to `POST /_/hit`:
 *
 *   { "v": 1, "m": "page_view", "k": "page", "id": "<page>", "path": "/fr/artistes/nina",
 *     "view": { "k": "participant", "id": "<entity>" }, "ref": { "k": "host", "id": "example.org" } }
 *   { "v": 1, "m": "impression", "k": "partner", "id": "<partner>" }
 *   { "v": 1, "m": "click", "k": "promo_slot", "id": "<promo>:lineup" }
 *   { "v": 1, "m": "ticket_click" }
 */
export const hitSchema = z.object(hitShape).superRefine(checkHit).meta({ id: "Hit" });
export type Hit = z.infer<typeof hitSchema>;

/** Who sent a hit: read, hashed, and never kept. */
export interface HitVisitor {
  /** Behind the trusted proxies; null when nothing names one. */
  address: string | null;
  userAgent: string | null;
}

export type HitOutcome = "counted" | "dropped";

export interface HitService {
  /**
   * Adds a hit to the event's web counters. `dropped` for a bot, and for an event whose site is
   * not published or does not measure. Throws `event_not_found` (404) and `rate_limited` (429,
   * `retryAfter`).
   */
  record(eventId: string, hit: Hit, visitor: HitVisitor): Promise<HitOutcome>;
  /** Writes the hits taken so far. A server calls it before it closes its database pool. */
  flush(): Promise<void>;
}

export interface HitServiceOptions {
  /** `ODEON_SECRETS_KEY`: the visitor hash's daily salt is derived from it. */
  secretsKey: string;
  /** `ODEON_SITE_BASE_DOMAIN`: the event's platform name is `{label}.{baseDomain}`. */
  baseDomain?: string | null;
  /** The country of a visitor's address. Absent: no `visitor` count by country is written. */
  countries?: CountryLookup | null;
  now?: () => Date;
  limiter?: WindowLimiter;
  /** Default `HIT_FLUSH_MS`. */
  flushMs?: number;
  /** Default `HIT_CACHE_MS`. */
  cacheMs?: number;
  /** An event's hits could not be written; they are dropped. */
  onFlushError?(err: unknown): void;
}

/**
 * A user agent that names a bot, a crawler or a tool rather than a browser. Crawlers that run no
 * script send no hit; this catches those that do, and anything posting without a browser.
 */
const BOT =
  /(?<!cu)bot\b|crawl|spider|slurp|archiver|headless|lighthouse|pagespeed|phantomjs|selenium|puppeteer|playwright|facebookexternalhit|embedly|preview|monitor|uptime|curl\/|wget\/|python|java\/|go-http-client|okhttp|axios|node-fetch|undici|httpclient|libwww|scrapy/i;

/** Whether a hit with this user agent is dropped. */
export function isBotAgent(userAgent: string | null | undefined): boolean {
  return !userAgent?.trim() || BOT.test(userAgent);
}

/**
 * The key of an address for rate limits and the app link match: an IPv4 address whole,
 * an IPv6 address by its /64.
 */
export function addressKey(address: string | null): string {
  if (!address) return "";
  if (!address.includes(":")) return address;
  const [head = "", tail] = address.toLowerCase().split("::");
  const groups = head === "" ? [] : head.split(":");
  // Fewer than four explicit groups before "::": the rest of the /64 is zeros.
  if (tail !== undefined) while (groups.length < 4) groups.push("0");
  return `${groups.slice(0, 4).join(":")}::/64`;
}

/** A referring host as counted: lowercase, letters, digits, dots and hyphens. */
const HOST = /^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/;
/** A `utm_source` as counted. */
const UTM = /^[A-Za-z0-9._~+-]+$/;

/** A referrer's ref id, or `other` when it cannot be counted by its name. */
export function referrerRefId(kind: "host" | "utm", raw: string): string {
  const value = kind === "host" ? raw.trim().toLowerCase().replace(/\.$/, "") : raw.trim();
  if (!value || value.length > STAT_REF_ID_MAX) return HIT_REFERRER_OTHER;
  return (kind === "host" ? HOST : UTM).test(value) ? value : HIT_REFERRER_OTHER;
}

/** The locales of an event, as `events` holds them. */
export interface HitLocales {
  defaultLocale: string;
  enabledLocales: readonly string[];
}

/** A URL path as counted, before the cap: what `pathRefId` checks. */
const PATH = /^\/[A-Za-z0-9._~%!$&'()*+,;=:@/-]*$/;

/** A page view's path's ref id, or `other` when it cannot be counted as it is. */
export function pathRefId(raw: string, locales: HitLocales): string {
  let path = raw.trim();
  const cut = path.search(/[?#]/);
  if (cut !== -1) path = path.slice(0, cut);
  path = path.replace(/\/{2,}/g, "/");
  if (!PATH.test(path) || /%(?![0-9A-Fa-f]{2})/.test(path)) return HIT_PATH_OTHER;
  const segments = path.split("/").slice(1);
  if (segments.some((s) => s === "." || s === "..") || segments[0] === "_") return HIT_PATH_OTHER;
  if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);
  // The home of a locale keeps its slash, as the site serves it.
  const first = path.slice(1);
  if (first !== locales.defaultLocale && locales.enabledLocales.includes(first)) path += "/";
  return path.length > STAT_PATH_MAX ? HIT_PATH_OTHER : path;
}

/** The locale of a page view: the enabled locale its path's first segment names, else the default. */
export function pathLocale(raw: string, locales: HitLocales): string {
  const first = raw.trim().split(/[/?#]/)[1] ?? "";
  return first && locales.enabledLocales.includes(first) ? first : locales.defaultLocale;
}

interface SiteRow {
  site_id: string;
  time_zone: string;
  default_locale: string;
  enabled_locales: string[];
  measurement: boolean | null;
}

/** What hits read of an event: null when its site is not published or does not measure. */
interface EventSite {
  orgId: string;
  site: SiteRow;
  /** The site's own hostnames: a referrer among them is dropped. */
  hosts: ReadonlySet<string>;
}

/** Event sites kept at most; the cache starts over past it. */
const SITE_CACHE_MAX = 10_000;

/** The ref ids a cap bounds: those of `kinds` of `metric`, `max` distinct a day. */
interface Cap {
  metric: StatAdd["metric"];
  kinds: readonly string[];
  max: number;
}

/** The cap a count's ref id falls under, if any. */
function capOf(a: StatAdd): Cap | null {
  if (a.kind === STAT_NONE || a.metric === "visitor") return null;
  if (a.metric === "referrer") {
    return { metric: "referrer", kinds: ["host", "utm"], max: HIT_REFERRERS_MAX };
  }
  if (a.metric === "page_view" && a.kind === "locale") return null;
  return {
    metric: a.metric,
    kinds: [a.kind],
    max: a.metric === "page_view" && a.kind === "path" ? HIT_PATHS_MAX : HIT_IDS_MAX,
  };
}

/** A daily visitor not yet written: its hash, and what it adds if the hash is new. */
interface PendingVisitor {
  day: string;
  hour: string;
  hash: string;
  traits: StatAdd[];
}

/** An event's hits not yet written. */
interface Pending {
  orgId: string;
  eventId: string;
  siteId: string;
  /** Summed counts by hour, metric, kind and ref id. */
  counts: Map<string, { hour: string; add: StatAdd }>;
  /** By site, day and hash: one page view's visitor stands for the others of the same hash. */
  visitors: Map<string, PendingVisitor>;
}

const keyOf = (...parts: string[]) => parts.join("\n");
/** The ref id of what a cap folds. */
const OTHER = "other";

export function createHitService(db: Db, o: HitServiceOptions): HitService {
  const now = o.now ?? (() => new Date());
  const limiter = o.limiter ?? createWindowLimiter(() => now().getTime());
  const flushMs = o.flushMs ?? HIT_FLUSH_MS;
  const cacheMs = o.cacheMs ?? HIT_CACHE_MS;
  const salts = new Map<string, Buffer>();
  const sites = new Map<string, { until: number; value: Promise<EventSite | null> }>();
  let pending = new Map<string, Pending>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let writing: Promise<void> = Promise.resolve();

  /**
   * The visitor hash's salt of a day: a new one each day, from the secrets key. Rotating the key
   * in the middle of a day counts that day's visitors twice.
   */
  function saltOf(day: string): Buffer {
    let salt = salts.get(day);
    if (!salt) {
      // A few days at once at most: the event zones on either side of midnight.
      if (salts.size >= 4) salts.clear();
      salt = Buffer.from(
        hkdfSync("sha256", o.secretsKey, Buffer.alloc(0), `openodeon visitor salt v1 ${day}`, 32),
      );
      salts.set(day, salt);
    }
    return salt;
  }

  function visitorHash(day: string, siteId: string, visitor: HitVisitor): string {
    return createHash("sha256")
      .update(saltOf(day))
      .update(`\n${siteId}\n${visitor.address ?? ""}\n${visitor.userAgent ?? ""}`)
      .digest("hex");
  }

  async function loadSite(eventId: string): Promise<EventSite | null> {
    const [found] = await publicLookup<{ org_id: string }>(
      db,
      sql`odeon_public_event_by_id(${eventId})`,
    );
    if (!found) throw new ServiceError("event_not_found", 404);
    const orgId = found.org_id;
    return withOrg(db, orgId, async (tx) => {
      const [site] = (
        await tx.execute(sql`
          SELECT s.id AS site_id, odeon_event_time_zone(e.id) AS time_zone, e.default_locale, e.enabled_locales,
            (v.body #> '{site,measurement}')::boolean AS measurement
          FROM events e
          JOIN sites s ON s.event_id = e.id
          JOIN site_versions v ON v.event_id = s.event_id AND v.version = s.live_version
          WHERE e.id = ${eventId}`)
      ).rows as unknown as SiteRow[];
      // No published site, or one that does not measure: nothing to count.
      if (!site || site.measurement === false) return null;
      const names = (
        await tx.execute(sql`SELECT kind, hostname FROM site_domains WHERE event_id = ${eventId}`)
      ).rows as { kind: string; hostname: string }[];
      const hosts = new Set<string>();
      for (const n of names) {
        if (n.kind !== "platform") hosts.add(n.hostname);
        else if (o.baseDomain) hosts.add(`${n.hostname}.${o.baseDomain}`);
      }
      return { orgId, site, hosts };
    });
  }

  /** An event's site as hits read it, kept for `cacheMs`. An unknown event is never kept. */
  function siteOf(eventId: string): Promise<EventSite | null> {
    const at = Date.now();
    const kept = sites.get(eventId);
    if (kept && kept.until > at) return kept.value;
    if (sites.size >= SITE_CACHE_MAX) sites.clear();
    const value = loadSite(eventId);
    sites.set(eventId, { until: at + cacheMs, value });
    value.catch(() => sites.delete(eventId));
    return value;
  }

  /** The referrer count of a page view, or null when the referrer is the site itself. */
  function referrer(site: EventSite, ref: NonNullable<Hit["ref"]>): StatAdd | null {
    const refId = referrerRefId(ref.k, ref.id);
    if (ref.k === "host" && refId !== HIT_REFERRER_OTHER && site.hosts.has(refId)) return null;
    return { metric: "referrer", kind: ref.k, refId, count: 1 };
  }

  function pendingOf(eventId: string, site: EventSite): Pending {
    let p = pending.get(eventId);
    if (!p) {
      p = {
        orgId: site.orgId,
        eventId,
        siteId: site.site.site_id,
        counts: new Map(),
        visitors: new Map(),
      };
      pending.set(eventId, p);
    }
    if (!timer) {
      timer = setTimeout(() => void flush(), flushMs);
      timer.unref?.();
    }
    return p;
  }

  function add(p: Pending, hour: string, a: StatAdd) {
    const key = keyOf(hour, a.metric, a.kind, a.refId);
    const kept = p.counts.get(key);
    if (kept) {
      kept.add.count += a.count;
      kept.add.dailyUniques = (kept.add.dailyUniques ?? 0) + (a.dailyUniques ?? 0);
    } else {
      p.counts.set(key, { hour, add: { ...a } });
    }
  }

  /**
   * The ref ids of `counts` past their caps, each as `kind\nref id`: per day and cap, those the day
   * does not hold yet once it holds `max` distinct ones, taken in order.
   */
  async function overCaps(
    tx: Tx,
    eventId: string,
    counts: readonly { hour: string; add: StatAdd }[],
  ): Promise<Set<string>> {
    const groups = new Map<string, { day: string; cap: Cap; ids: Set<string> }>();
    for (const { hour, add: a } of counts) {
      const cap = capOf(a);
      if (!cap || a.refId === OTHER) continue;
      const day = hour.slice(0, 10);
      const gk = keyOf(day, cap.metric, ...cap.kinds);
      let g = groups.get(gk);
      if (!g) groups.set(gk, (g = { day, cap, ids: new Set() }));
      g.ids.add(keyOf(a.kind, a.refId));
    }
    const over = new Set<string>();
    for (const { day, cap, ids } of groups.values()) {
      const kinds = JSON.stringify(cap.kinds);
      const [kept] = (
        await tx.execute(sql`
          WITH w AS (
            SELECT DISTINCT kind, ref_id FROM stat_hours
              WHERE event_id = ${eventId} AND surface = 'web' AND metric = ${cap.metric}
              AND hour >= ${day}::date AT TIME ZONE 'UTC'
              AND hour < (${day}::date + 1) AT TIME ZONE 'UTC'
              AND kind IN (SELECT jsonb_array_elements_text(${kinds}::jsonb))
              AND ref_id <> 'other')
          SELECT
            (SELECT count(*)::int FROM w) AS distinct,
            coalesce((SELECT array_agg(kind || chr(10) || ref_id) FROM w
              WHERE kind || chr(10) || ref_id IN
                (SELECT jsonb_array_elements_text(${JSON.stringify([...ids])}::jsonb))),
              '{}') AS known`)
      ).rows as { distinct: number; known: string[] }[];
      const known = new Set(kept?.known ?? []);
      let room = cap.max - (kept?.distinct ?? 0);
      for (const id of [...ids].sort()) {
        if (known.has(id)) continue;
        if (room > 0) room--;
        else over.add(keyOf(day, cap.metric, id));
      }
    }
    return over;
  }

  /** Writes one event's pending hits in one transaction. */
  async function write(p: Pending) {
    await withOrg(db, p.orgId, async (tx) => {
      // One flush of the event at a time: each reads the room the last one left under the caps.
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${`stat_caps:${p.eventId}`}, 0))`,
      );
      const counts = [...p.counts.values()];
      if (p.visitors.size > 0) {
        const visitors = [...p.visitors.values()];
        const rows = visitors.map((v) => ({ day: v.day, hash: v.hash }));
        const fresh = (
          await tx.execute(sql`
            INSERT INTO stat_visitors (org_id, site_id, day, hash)
            SELECT ${p.orgId}, ${p.siteId}, r.day, r.hash
            FROM jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) AS r(day date, hash text)
            ORDER BY r.day, r.hash
            ON CONFLICT DO NOTHING RETURNING day::text AS day, hash`)
        ).rows as { day: string; hash: string }[];
        for (const f of fresh) {
          const v = p.visitors.get(keyOf(f.day, f.hash));
          if (!v) continue;
          const whole = { metric: "page_view", kind: STAT_NONE, refId: STAT_NONE } as const;
          counts.push({ hour: v.hour, add: { ...whole, count: 0, dailyUniques: 1 } });
          for (const t of v.traits) counts.push({ hour: v.hour, add: t });
        }
      }
      const over = await overCaps(tx, p.eventId, counts);
      const hours = new Map<string, StatAdd[]>();
      for (const { hour, add: a } of counts) {
        const capped = over.has(keyOf(hour.slice(0, 10), a.metric, a.kind, a.refId));
        const list = hours.get(hour) ?? [];
        list.push(capped ? { ...a, refId: OTHER } : a);
        hours.set(hour, list);
      }
      const adds: StatHourAdd[] = [...hours].map(([hour, c]) => ({ hour, counts: c }));
      await addStatCounts(tx, { orgId: p.orgId, eventId: p.eventId, surface: "web" }, adds);
    });
  }

  function flush(): Promise<void> {
    writing = writing.then(async () => {
      if (timer) clearTimeout(timer);
      timer = null;
      const batch = pending;
      pending = new Map();
      for (const p of batch.values()) {
        await write(p).catch((err: unknown) => o.onFlushError?.(err));
      }
    });
    return writing;
  }

  return {
    flush,

    async record(eventId, hit, visitor) {
      if (isBotAgent(visitor.userAgent)) return "dropped";
      const rate = limiter.hit(
        `hit ${addressKey(visitor.address)}`,
        HIT_ADDRESS_LIMIT,
        HIT_ADDRESS_WINDOW_MS,
      );
      if (!rate.ok) throw new ServiceError("rate_limited", 429, { retryAfter: rate.retryAfter });

      const site = await siteOf(eventId);
      if (!site) return "dropped";
      const country =
        hit.m === "page_view" && o.countries ? await o.countries.country(visitor.address) : null;

      const at = now();
      const hour = statHourAt(at);
      const day = statDayAt(site.site.time_zone, at);
      const p = pendingOf(eventId, site);
      if (hit.m !== "page_view") {
        add(p, hour, {
          metric: hit.m,
          kind: hit.k ?? STAT_NONE,
          refId: hit.id ?? STAT_NONE,
          count: 1,
        });
        return "counted";
      }
      add(p, hour, { metric: "page_view", kind: "page", refId: hit.id!, count: 1 });
      add(p, hour, { metric: "page_view", kind: STAT_NONE, refId: STAT_NONE, count: 1 });
      const hash = visitorHash(day, site.site.site_id, visitor);
      const vk = keyOf(day, hash);
      if (!p.visitors.has(vk)) {
        const agent = classifyAgent(visitor.userAgent ?? "");
        const traits: StatAdd[] = [
          { metric: "visitor", kind: "device", refId: agent.device, count: 1 },
          { metric: "visitor", kind: "browser", refId: agent.browser, count: 1 },
          { metric: "visitor", kind: "os", refId: agent.os, count: 1 },
        ];
        if (country)
          traits.unshift({ metric: "visitor", kind: "country", refId: country, count: 1 });
        p.visitors.set(vk, { day, hour, hash, traits });
      }
      if (hit.path) {
        const locales = {
          defaultLocale: site.site.default_locale,
          enabledLocales: site.site.enabled_locales,
        };
        add(p, hour, {
          metric: "page_view",
          kind: "path",
          refId: pathRefId(hit.path, locales),
          count: 1,
        });
        add(p, hour, {
          metric: "page_view",
          kind: "locale",
          refId: pathLocale(hit.path, locales),
          count: 1,
        });
      }
      if (hit.view)
        add(p, hour, { metric: "view", kind: hit.view.k, refId: hit.view.id, count: 1 });
      const ref = hit.ref ? referrer(site, hit.ref) : null;
      if (ref) add(p, hour, ref);
      return "counted";
    },
  };
}

/**
 * Deletes the visitor hashes of every day before yesterday (UTC), so every event's current local
 * day keeps its own whatever its time zone. Run by the daily `insights.cleanup` job, in each
 * organization's `withOrg`. Returns how many went.
 */
export async function deleteStaleVisitors(tx: Tx): Promise<number> {
  const r = await tx.execute(sql`
    DELETE FROM stat_visitors WHERE day < (now() AT TIME ZONE 'UTC')::date - 1`);
  return r.rowCount ?? 0;
}
