/**
 * Insights: the vocabulary of the usage counters, the `measurement` settings of the app
 * and the site documents, and the body of the stats call an app install sends
 * (`POST /v1/devices/{id}/stats`).
 *
 * A counter is a metric, a kind and a ref id, per event, surface and UTC hour. The kind and the
 * ref id are empty (`STAT_NONE`) for a metric of the whole event. Each metric is valid on the surfaces
 * `STAT_METRIC_INFO` names, with the kinds it lists. One row with an empty kind exists for a metric
 * that has kinds: `page_view` of the whole site, written by the website's hits, whose
 * `daily_uniques` are the site's daily visitors. `visitor` counts each of those daily visitors
 * once per kind (country, device, browser, operating system), each kind on its own rows, so each
 * kind's rows of a day add up to the day's visitors and no row names more than one trait.
 *
 * The server stores sums only: no row per person, per action or per install. Funnels, a
 * visitor's journey from page to page and retention cohorts cannot be computed from sums, and
 * that is the price accepted for keeping no per-person data. A metric added later starts at zero.
 */
import { z } from "zod";
import { named } from "./fields.ts";
import { PROMO_SLOTS } from "./promos.ts";

/** Where a count comes from: the native apps, or the website. */
export const STAT_SURFACES = ["app", "web"] as const;
export type StatSurface = (typeof STAT_SURFACES)[number];

export const STAT_METRICS = [
  "session",
  "session_seconds",
  "screen_view",
  "page_view",
  "view",
  "impression",
  "click",
  "ticket_click",
  "map_open",
  "push_open",
  "push_ask_shown",
  "push_ask_allow",
  "push_ask_later",
  "referrer",
  "visitor",
] as const;
export type StatMetric = (typeof STAT_METRICS)[number];

export const STAT_KINDS = [
  "screen",
  "page",
  "session",
  "activity",
  "participant",
  "place",
  "article",
  "partner",
  "promo",
  "promo_slot",
  "push",
  "host",
  "utm",
  "path",
  "locale",
  "country",
  "device",
  "browser",
  "os",
] as const;
export type StatKind = (typeof STAT_KINDS)[number];

/** The kind and the ref id of a metric of the whole event, as stored. */
export const STAT_NONE = "";

export interface StatMetricInfo {
  /** The kinds a count of the metric names; empty for a metric of the whole event. */
  kinds: readonly StatKind[];
  /** The surfaces that count it. */
  surfaces: readonly StatSurface[];
}

export const STAT_VIEW_KINDS = [
  "session",
  "activity",
  "participant",
  "place",
  "article",
  "partner",
] as const;

/** The kinds `impression` and `click` name: a partner's logo, a promo, a promo in one slot. */
export const STAT_PROMOTED_KINDS = ["partner", "promo", "promo_slot"] as const;

/** The traits of a website's daily visitor, each counted on its own (`visitor`). */
export const STAT_VISITOR_KINDS = ["country", "device", "browser", "os"] as const;
/** A visitor's device class, from the user agent. */
export const STAT_DEVICES = ["mobile", "tablet", "desktop"] as const;
export type StatDevice = (typeof STAT_DEVICES)[number];
/** A visitor's browser family, from the user agent. */
export const STAT_BROWSERS = [
  "chrome",
  "safari",
  "firefox",
  "edge",
  "samsung",
  "opera",
  "other",
] as const;
export type StatBrowser = (typeof STAT_BROWSERS)[number];
/** A visitor's operating system family, from the user agent. */
export const STAT_OSES = [
  "ios",
  "android",
  "windows",
  "macos",
  "linux",
  "chromeos",
  "other",
] as const;
export type StatOs = (typeof STAT_OSES)[number];
/** The country of a visitor whose address names none: private, reserved, or not in the database. */
export const STAT_COUNTRY_UNKNOWN = "ZZ";

export const STAT_METRIC_INFO: Readonly<Record<StatMetric, StatMetricInfo>> = {
  /** One stretch of the app in the foreground; coming back within 30 seconds continues it. */
  session: { kinds: [], surfaces: ["app"] },
  /** Foreground seconds of the sessions that began in the hour, each at most four hours. */
  session_seconds: { kinds: [], surfaces: ["app"] },
  screen_view: { kinds: ["screen"], surfaces: ["app"] },
  /**
   * A page view: by the page's id (a detail page counts under the page it lives under), by the
   * URL path the site served, and by the page's locale.
   */
  page_view: { kinds: ["page", "path", "locale"], surfaces: ["web"] },
  view: { kinds: STAT_VIEW_KINDS, surfaces: ["app", "web"] },
  /**
   * A partner's logo, or a promo, at least half visible for one second without a break, once per
   * screen or page view (a promo once per slot too). Half and one second is the viewability rule
   * advertisers use, so a sponsor can compare the number with its other placements. A promo
   * counts twice: under `promo` by its id, and under `promo_slot` by `{promo id}:{slot}`.
   */
  impression: { kinds: STAT_PROMOTED_KINDS, surfaces: ["app", "web"] },
  /**
   * A tap on any link of a partner, from a logo or from the partner's page, or on a promo, counted
   * under `promo` and `promo_slot` as its impression is.
   */
  click: { kinds: STAT_PROMOTED_KINDS, surfaces: ["app", "web"] },
  ticket_click: { kinds: [], surfaces: ["app", "web"] },
  map_open: { kinds: [], surfaces: ["app", "web"] },
  push_open: { kinds: ["push"], surfaces: ["app"] },
  /**
   * The app's own sheet that asks for notifications: each time it shows, each "Allow
   * notifications" (the system's prompt or settings follow, whose answer is not counted) and each
   * "Not now".
   */
  push_ask_shown: { kinds: [], surfaces: ["app"] },
  push_ask_allow: { kinds: [], surfaces: ["app"] },
  push_ask_later: { kinds: [], surfaces: ["app"] },
  /** The referring host, or the `utm_source`. */
  referrer: { kinds: ["host", "utm"], surfaces: ["web"] },
  /**
   * A daily visitor of the website, counted once on the day the visitor is first seen, by each of
   * its traits: `country` (ISO 3166-1 alpha-2, `STAT_COUNTRY_UNKNOWN` when none is found),
   * `device`, `browser` and `os` (`STAT_DEVICES`, `STAT_BROWSERS`, `STAT_OSES`).
   */
  visitor: { kinds: STAT_VISITOR_KINDS, surfaces: ["web"] },
};

/** Metrics of the whole event: no kind and no ref id. */
export const WHOLE_EVENT_METRICS: readonly StatMetric[] = STAT_METRICS.filter(
  (m) => STAT_METRIC_INFO[m].kinds.length === 0,
);

/** The metrics a surface counts. */
export function statMetricsOf(surface: StatSurface): StatMetric[] {
  return STAT_METRICS.filter((m) => STAT_METRIC_INFO[m].surfaces.includes(surface));
}

/**
 * Whether `kind` fits `metric` on `surface`: one of its kinds, or `STAT_NONE` for a metric of the
 * whole event.
 */
export function statCountFits(surface: StatSurface, metric: StatMetric, kind: string): boolean {
  const info = STAT_METRIC_INFO[metric];
  if (!info.surfaces.includes(surface)) return false;
  return info.kinds.length === 0
    ? kind === STAT_NONE
    : (info.kinds as readonly string[]).includes(kind);
}

// ---------------------------------------------------------------------------------------------
// The stats call

/** The version of the stats body. */
export const STATS_VERSION = 1;
/** Largest stats body, in bytes. */
export const STATS_BODY_MAX = 16 * 1024;
/** Counts in one call, over all its hours. */
export const STATS_COUNTS_MAX = 200;
/**
 * Largest `n` of a count. A changed app can send false counts and flags for its own install: the
 * install's secret, its rate limit and these caps bound what one install can add. The numbers
 * are for reports, and nothing is billed from them.
 */
export const STAT_COUNT_MAX = 10_000;
/**
 * Largest `n` of a `session_seconds` count: several sessions may begin in one hour, each counting
 * up to four hours.
 */
export const STAT_SECONDS_MAX = 86_400;
/** Longest ref id. */
export const STAT_REF_ID_MAX = 64;
/** Longest ref id of a URL path (`page_view` of kind `path`), where the database allows more. */
export const STAT_PATH_MAX = 200;
/** An hour is at most this many days before the server's current UTC hour. */
export const STATS_HOUR_PAST_DAYS = 7;
/** An hour is at most this many hours after the server's current UTC hour. */
export const STATS_HOUR_AHEAD_HOURS = 1;

/** A UTC hour: `2026-07-03T18` is 18:00 to 19:00 UTC. */
export const STAT_HOUR = /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3])$/;

export const statHour = z
  .string()
  .regex(STAT_HOUR)
  .refine((s) => {
    const t = Date.parse(`${s}:00:00Z`);
    return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 13) === s;
  });

/** An entity id, a screen id or a notification id. */
export const statRefId = z.string().regex(new RegExp(`^[A-Za-z0-9_-]{1,${STAT_REF_ID_MAX}}$`));

/** The ref id of a `promo_slot` count: the promo's id (lowercase), `:`, one of `PROMO_SLOTS`. */
export const STAT_PROMO_SLOT_REF = new RegExp(
  `^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}:(${PROMO_SLOTS.join("|")})$`,
);

/** The ref id of a `promo_slot` count. */
export function promoSlotRefId(promoId: string, slot: (typeof PROMO_SLOTS)[number]): string {
  return `${promoId.toLowerCase()}:${slot}`;
}

/**
 * Whether `id` is a ref id of `kind`: `STAT_PROMO_SLOT_REF` for `promo_slot`, `statRefId` for any
 * other kind.
 */
export function statRefIdFits(kind: string, id: string): boolean {
  return kind === "promo_slot" ? STAT_PROMO_SLOT_REF.test(id) : statRefId.safeParse(id).success;
}

/** A ref id of any kind, before its kind is known: `statRefId`, or a `promo_slot` ref id. */
export const anyStatRefId = z
  .string()
  .min(1)
  .max(STAT_REF_ID_MAX)
  .refine((id) => statRefId.safeParse(id).success || STAT_PROMO_SLOT_REF.test(id));

export const statSurfaceSchema = named("StatSurface", z.enum(STAT_SURFACES));
export const statMetricSchema = named("StatMetric", z.enum(STAT_METRICS));
export const statKindSchema = named("StatKind", z.enum(STAT_KINDS));

/**
 * One counter of an hour. `n` is the count; `d` is 1 when the hour holds the install's first of
 * the day for this counter (a local day of the snapshot's `event.timeZone`, the current
 * edition's), `f` is 1 when it holds the install's first ever. `k` and `id` are
 * both absent for a metric of the whole event and both present for the others.
 */
export const statsCountSchema = named(
  "StatsCount",
  z
    .object({
      m: statMetricSchema,
      k: statKindSchema.optional(),
      id: anyStatRefId.optional(),
      n: z.int().min(0).max(STAT_SECONDS_MAX),
      d: z.int().min(0).max(1).optional(),
      f: z.int().min(0).max(1).optional(),
    })
    .superRefine((c, ctx) => {
      if (!statCountFits("app", c.m, c.k ?? STAT_NONE)) {
        ctx.addIssue({ code: "custom", path: [c.k === undefined ? "m" : "k"] });
      } else if ((c.k === undefined) !== (c.id === undefined)) {
        ctx.addIssue({ code: "custom", path: ["id"] });
      } else if (c.k !== undefined && c.id !== undefined && !statRefIdFits(c.k, c.id)) {
        ctx.addIssue({ code: "custom", path: ["id"] });
      }
      if (c.m !== "session_seconds" && c.n > STAT_COUNT_MAX) {
        ctx.addIssue({ code: "custom", path: ["n"] });
      }
    }),
);
export type StatsCount = z.infer<typeof statsCountSchema>;

export const statsHourSchema = named(
  "StatsHour",
  z.object({
    hour: statHour,
    counts: z.array(statsCountSchema).min(1).max(STATS_COUNTS_MAX),
  }),
);
export type StatsHour = z.infer<typeof statsHourSchema>;

/** The body of `POST /v1/devices/{id}/stats`. */
export const statsBodySchema = named(
  "StatsBody",
  z
    .object({
      v: z.literal(STATS_VERSION),
      hours: z.array(statsHourSchema).min(1).max(STATS_COUNTS_MAX),
    })
    .superRefine((b, ctx) => {
      const n = b.hours.reduce((sum, h) => sum + h.counts.length, 0);
      if (n > STATS_COUNTS_MAX) ctx.addIssue({ code: "custom", path: ["hours"] });
    }),
);
export type StatsBody = z.infer<typeof statsBodySchema>;

// ---------------------------------------------------------------------------------------------
// The measurement settings

/**
 * What the app counts, the organizer's choice for the law where the event is:
 *
 * - `choice`: counts, with a switch in the app's settings to turn counting off;
 * - `always`: counts, with no switch;
 * - `ask`: asks once at first launch and counts only after a yes, with the switch;
 * - `off`: counts nothing.
 *
 * Counters kept on the phone and sent from it fall under the rule on device storage (ePrivacy
 * article 5(3)) even though they are anonymous, and that rule differs by country: `choice` fits
 * the audience measurement exemption of France and the United Kingdom, which needs a way to
 * object, and `ask` fits a country with no exemption, such as Germany. The platform cannot pick
 * the country, so the organizer does.
 */
export const APP_MEASUREMENTS = ["choice", "always", "ask", "off"] as const;
export type AppMeasurement = (typeof APP_MEASUREMENTS)[number];
export const appMeasurementSchema = named("AppMeasurement", z.enum(APP_MEASUREMENTS));
/** The app document's `measurement` when it has none. */
export const APP_MEASUREMENT_DEFAULT: AppMeasurement = "choice";
/** The site document's `measurement` when it has none: the website counts. */
export const SITE_MEASUREMENT_DEFAULT = true;
