/**
 * Layout snapshot: screens and blocks for one capability set and one locale. Immutable and named
 * by the sha256 of its canonical JSON (`snapshotName`). Text is already flattened to the locale.
 * Data is not in the snapshot: blocks query the feeds.
 *
 * Decoders on the apps are lenient: unknown keys are ignored and a block with an unknown type or
 * props that fail to decode is skipped. This schema is the strict one the server checks before
 * publishing.
 */
import { z } from "zod";
import {
  appIconSchema,
  appNotificationsAtLaunchSchema,
  appThemeSchema,
  killSwitchSchema,
  SCREEN_ID,
} from "./app.ts";
import { appMeasurementSchema } from "./insights.ts";
import { blockRegistry, type BlockRegistry } from "./blocks/index.ts";
import { contentName } from "./canonical.ts";
import { currencyCode, hexColor, ianaTimeZone, isoDate, localTime, slug } from "./common.ts";
import { named } from "./fields.ts";
import { linkTargetItemSchema, type LinkTargetItem } from "./link.ts";
import { logoDevTokenSchema } from "./link-logo.ts";
import { flattenSchema, localeTag } from "./locale.ts";
import { PROTOCOL } from "./protocol.ts";
import {
  detailPagesSchema,
  navItemSchema,
  redirectSchema,
  siteDesignSchema,
  siteFooterSchema,
} from "./site.ts";
import { themeSchema } from "./theme.ts";
import { trackerSchema } from "./trackers.ts";

export const LAYOUT_SNAPSHOT_SCHEMA_VERSION = 1;

export const maintenanceSchema = named(
  "Maintenance",
  z.object({
    /** Organizer's message for this locale; empty means the app shows its own default text. */
    message: z.string(),
  }),
);

/**
 * An edition of the event a snapshot's blocks read besides the one it is of: what a query that
 * names it is resolved with, and what tells visitors which edition they are looking at.
 */
export const snapshotEditionSchema = named(
  "SnapshotEdition",
  z.object({
    /** Its name in the snapshot's locale (the year's, "Fest 2025"). */
    name: z.string().optional(),
    timeZone: ianaTimeZone,
    /** Local time (`HH:MM`) at which its festival days start. */
    dayStartsAt: localTime,
    startsOn: isoDate.optional(),
    endsOn: isoDate.optional(),
  }),
);
export type SnapshotEdition = z.infer<typeof snapshotEditionSchema>;

/** A season of a venue: what a query's `seasonId` is resolved with, and what names it. */
export const snapshotSeasonSchema = named(
  "SnapshotSeason",
  z.object({
    /** Its name in the snapshot's locale ("2026/27"). */
    name: z.string().optional(),
    startsOn: isoDate,
    endsOn: isoDate,
  }),
);
export type SnapshotSeason = z.infer<typeof snapshotSeasonSchema>;

const snapshotEventShape = {
  /**
   * The event's id: what a native app registers its install for (`GET /v1/devices/challenge?event=`,
   * `POST /v1/devices`).
   */
  id: z.uuid(),
  /**
   * Whether the event runs a year-round programme (a venue). A perpetual event's moment is always
   * `open` and its edition has no dates; a dated event's moment follows the edition window.
   */
  perpetual: z.boolean(),
  /**
   * IANA time zone of the edition this snapshot reads (`editionId`); days and local times follow
   * it. `UTC` when the event has no edition.
   */
  timeZone: ianaTimeZone,
  defaultLocale: localeTag,
  enabledLocales: z.array(localeTag).min(1),
  /**
   * The edition whose feeds this snapshot reads (`GET /v1/feeds/sessions?edition=`): the
   * earliest edition that hasn't ended in its own time zone, else the latest one. Null before the
   * event has an edition.
   */
  editionId: z.uuid().nullable(),
  /**
   * First and last day of that edition, when it has dates (a venue's has none). With
   * `dayStartsAt` they give the edition window that block `moments` are evaluated against.
   */
  startsOn: isoDate.optional(),
  endsOn: isoDate.optional(),
  /**
   * The event's own name in the snapshot's locale: the brand, the same every year, for an app's
   * headers and settings.
   */
  name: z.string().optional(),
  /**
   * What the event calls one activity and several (`Event.activityName`, `activityNamePlural`) in
   * the snapshot's locale: "Film", "Films". Absent when the event sets neither: clients use their
   * own words.
   */
  activityName: z.string().optional(),
  activityNamePlural: z.string().optional(),
  /**
   * A web snapshot's: the name of that edition in the snapshot's locale (the year's, "Fest
   * 2027"), for the event of the structured data.
   */
  editionName: z.string().optional(),
  /**
   * An app snapshot's: the address of the event's published website in the snapshot's locale,
   * its home page (`https://fest.example/` for the default locale, `https://fest.example/fr/`
   * for another). Absent when no site version is live or the install knows no address
   * for the site.
   */
  siteUrl: z.url().optional(),
  /**
   * An app snapshot's, with `siteUrl`: the address of every page of the live site version in the
   * snapshot's locale, by page id. A `page` link (in markdown as `page:<id>`, or in a notification)
   * opens the address of its page; a page missing here resolves to nothing. A block of a screen
   * holds no `page` link.
   */
  pageUrls: z.record(z.string(), z.url()).optional(),
  /**
   * An app snapshot's: the address under which the event's forms have their own pages, in the
   * snapshot's locale, without a trailing slash. The page of a form is `{formsUrl}/{key}`, with the
   * form's `key`: `https://fest.example/form` for the default locale, `https://fest.example/fr/form`
   * for another, and `{site}/form/{eventId}` or `{site}/form/{eventId}/fr` for an event without a
   * hostname of its own. It is there whether or not a site version is live. Absent when the install
   * knows no address for the event's website: an app then has no page to open for a form.
   */
  formsUrl: z.url().optional(),
  /**
   * An app snapshot's, while the event sells tickets (it has the `tickets` product and its current
   * edition's ticket settings have sales open): the event's checkout page in the snapshot's
   * locale, without a trailing slash, built like `formsUrl`: `https://fest.example/tickets`,
   * `https://fest.example/fr/tickets`, or `{site}/tickets/{eventId}[/fr]` for an event without a
   * hostname of its own. The app opens it, with `?source=app`, in the system's in-app browser, and
   * `?session={id}&source=app` for a session that sells natively, keeping any query it has.
   * Absent while the event sells nothing, or when the install knows no address for the event's
   * website. openodeon Go's draft carries the test checkout instead, `?test={key}` (`ticketsTest`),
   * or none.
   */
  ticketsUrl: z.url().optional(),
  /**
   * With `ticketsUrl`: the currency the event's tickets sell in (ISO 4217), the edition's ticket
   * settings'. The `ticket-types` feed's prices are in its minor units.
   */
  ticketsCurrency: currencyCode.optional(),
  /**
   * A draft app snapshot's that openodeon Go opens with a preview link made by staff with
   * `tickets:write`: true when `ticketsUrl` is the edition's test checkout (`?test={key}`), whose
   * orders are test orders. Go then sells in test mode only, whether or not sales are open, and
   * says so where it sells. A published snapshot never carries it, nor a test key.
   */
  ticketsTest: z.boolean().optional(),
  /**
   * With `ticketsTest`: the published sessions of the edition with sales of their own that have
   * not ended. openodeon Go offers each a buy button on the test checkout, as it does for a session
   * that `sellsNatively`, while sales are still closed. Absent when there is none.
   */
  ticketsTestSessions: z.array(z.uuid()).optional(),
  /**
   * A draft app snapshot's: the app link to the home of the event's app, without a trailing slash
   * (`https://fest.example/app`, or `{api}/app/{eventId}` on an install without a base domain).
   * The app link to a target is `{appLinkUrl}/{target}`. openodeon Go, which claims no hostname,
   * shares an item on it; an event's app shares on the hosts of its build manifest
   * (`linkHosts`), and a published snapshot does not carry it.
   */
  appLinkUrl: z.url().optional(),
  /**
   * The other editions of the event that a query of this snapshot's blocks names (`DataQuery.
   * edition`), by id. Clients read those editions' feeds too. An edition a block names and this
   * does not list is deleted or of another event: the block shows nothing. Absent when no block
   * names another edition.
   */
  editions: z.record(z.uuid(), snapshotEditionSchema).optional(),
  /**
   * A venue's seasons, by id: every live season of the event. Clients resolve queries with their
   * days (`seasons` of the query context), so a `seasonId` the snapshot does not list matches
   * nothing. Absent when the event has none.
   */
  seasons: z.record(z.uuid(), snapshotSeasonSchema).optional(),
};

/**
 * The event a snapshot belongs to: what clients need to evaluate `today` and `day` queries and
 * block `moments`. `startsOn`, `endsOn`, `name`, `siteUrl`, `pageUrls`, `formsUrl`, `ticketsUrl`,
 * `ticketsCurrency`, `ticketsTest`, `ticketsTestSessions` and `appLinkUrl` are optional.
 */
export const snapshotEventSchema = named(
  "SnapshotEvent",
  z.object({
    ...snapshotEventShape,
    /**
     * Local time (`HH:MM`) at which a festival day starts, from the edition (`00:00` when it has
     * none or there is no edition). A session that starts before it belongs to the previous day.
     */
    dayStartsAt: localTime,
  }),
);
export type SnapshotEvent = z.infer<typeof snapshotEventSchema>;

function screenSchema(registry: BlockRegistry) {
  return z.object({
    id: z.string().regex(SCREEN_ID),
    title: z.string(),
    blocks: z.array(registry.blockSchema()),
  });
}

function commonShape() {
  return {
    schemaVersion: z.literal(LAYOUT_SNAPSHOT_SCHEMA_VERSION),
    locale: localeTag,
    capsHash: z.string().regex(/^[0-9a-f]{64}$/),
    /** Builds below this show a forced update screen. */
    minSupportedBuild: z.int().min(0),
    /** Builds below this show an update prompt. */
    recommendedBuild: z.int().min(0),
    /** Present while the event's app is in maintenance mode. */
    maintenance: maintenanceSchema.optional(),
    /**
     * App snapshots: the kill switches that are on, sorted (`block:<name>@<major>`).
     * A switched-off block type is already left out of `screens`.
     */
    killSwitches: z.array(killSwitchSchema).optional(),
    /**
     * The install's logo.dev publishable key (`ODEON_LOGO_DEV_TOKEN`). With it, a client
     * shows the logo of the site a web link leads to, loaded from `img.logo.dev` (`linkLogoUrl`).
     * Absent: links have no logos and no client asks logo.dev for anything.
     */
    logoDevToken: logoDevTokenSchema.optional(),
  };
}

const snapshotSeoSchema = named(
  "SnapshotSeo",
  z.object({
    title: z.string().optional(),
    description: z.string().optional(),
    imageId: z.uuid().optional(),
  }),
);

/** The site document's scalar parts, flattened to the snapshot's locale (web snapshots). */
export const snapshotSiteSchema = named(
  "SnapshotSite",
  z.object({
    /** The published version this snapshot was compiled from. */
    version: z.int().min(1),
    title: z.string(),
    homePageId: z.uuid(),
    logoId: z.uuid().optional(),
    iconId: z.uuid().optional(),
    seo: snapshotSeoSchema,
    headerButton: linkTargetItemSchema.optional(),
    design: siteDesignSchema,
    redirects: z.array(redirectSchema),
    /** The page each entity type's detail pages live under. */
    detailPages: detailPagesSchema.optional(),
    /** The site's trackers. Absent without any. */
    trackers: z.array(trackerSchema).optional(),
    /** The organizer's own text for the consent banner. */
    consentText: z.string().optional(),
    privacyLink: linkTargetItemSchema.optional(),
    /** Whether pages load the site's own page counters, the default applied. */
    measurement: z.boolean(),
  }),
);
export type SnapshotSite = z.infer<typeof snapshotSiteSchema>;

interface SnapshotLinkItem {
  id: string;
  link: LinkTargetItem;
}
/** A header menu entry in the snapshot's locale. Without a `link` it is a sub-menu group. */
export interface SnapshotNavItem {
  id: string;
  label?: string;
  link?: LinkTargetItem;
  children: SnapshotLinkItem[];
}
export interface SnapshotFooter {
  /** Markdown. */
  text?: string;
  links: SnapshotLinkItem[];
}

export const snapshotNavigationSchema = named(
  "SnapshotNavigation",
  z.object({
    header: z.array(flattenSchema(navItemSchema) as z.ZodType<SnapshotNavItem>),
    footer: flattenSchema(siteFooterSchema) as z.ZodType<SnapshotFooter>,
  }),
);

/** A tab bar or More entry in the snapshot's locale. */
const snapshotTabSchema = named(
  "SnapshotTab",
  z.object({
    id: z.string(),
    screenId: z.string().regex(SCREEN_ID),
    /** The entry's own label, else its screen's title. */
    label: z.string(),
    icon: appIconSchema,
  }),
);

/**
 * The app document's parts beside its screens, flattened to the snapshot's locale, and the one
 * control that is neither a build number, maintenance nor a kill switch.
 */
export const snapshotAppSchema = named(
  "SnapshotApp",
  z.object({
    /** The published app version; absent while the festival pack's default app is served. */
    version: z.int().min(1).optional(),
    name: z.string().optional(),
    iconId: z.uuid().optional(),
    /** The launch image. Neither it nor `splashColor` is there while the launch screen is off. */
    splashId: z.uuid().optional(),
    /** The launch screen's background; absent: the theme's. */
    splashColor: hexColor.optional(),
    /** The screen the app opens on. */
    homeScreenId: z.string().regex(SCREEN_ID),
    navigation: named(
      "SnapshotAppNavigation",
      z.object({
        tabs: z.array(snapshotTabSchema),
        /** Entries of a More tab after the others; empty: no More tab. */
        more: z.array(snapshotTabSchema),
      }),
    ),
    theme: appThemeSchema,
    /** What the app counts, the default applied. */
    measurement: appMeasurementSchema,
    /**
     * The controls' question at launch: `first` or `every`. Absent: the app asks for the
     * notification permission only at the moments it picks by itself.
     */
    notificationsAtLaunch: appNotificationsAtLaunchSchema.exclude(["off"]).optional(),
  }),
);
export type SnapshotApp = z.infer<typeof snapshotAppSchema>;

/** A page of a web snapshot: its slug in the snapshot's locale and in every enabled one. */
function snapshotPageSchema(registry: BlockRegistry) {
  return z.object({
    id: z.uuid(),
    slug,
    /** The page's slug per enabled locale, each through the fallback chain. */
    slugs: z.record(localeTag, slug),
    title: z.string(),
    seo: snapshotSeoSchema,
    noindex: z.boolean().optional(),
    /** Only in a draft preview: the page is not part of the live version. */
    draft: z.literal(true).optional(),
    blocks: z.array(registry.blockSchema()),
  });
}

/** Organizer overrides of interface strings for this locale, by catalog key. */
const stringsSchema = () => z.record(z.string(), z.string());

/**
 * The layout snapshot. A snapshot is for one surface. A web snapshot holds `site`, `navigation`,
 * `theme` and `pages`, with empty `screens`; an app snapshot holds `screens`, `app` (its
 * navigation and theme inside) and `killSwitches`, and none of the web's. The app's
 * navigation and theme are under `app` and not at the top, so no key has two shapes and the
 * generated Swift, Kotlin and Rust types need no union.
 */
export function layoutSnapshotSchemaFor(registry: BlockRegistry) {
  return named(
    "LayoutSnapshot",
    z.object({
      proto: z.literal(PROTOCOL.current),
      ...commonShape(),
      event: snapshotEventSchema,
      screens: z.array(named("Screen", screenSchema(registry))),
      strings: stringsSchema(),
      site: snapshotSiteSchema.optional(),
      navigation: snapshotNavigationSchema.optional(),
      theme: themeSchema.optional(),
      pages: z.array(named("SnapshotPage", snapshotPageSchema(registry))).optional(),
      app: snapshotAppSchema.optional(),
    }),
  );
}

export const layoutSnapshotSchema = layoutSnapshotSchemaFor(blockRegistry);
export type LayoutSnapshot = z.infer<typeof layoutSnapshotSchema>;

/** The snapshot's name: lowercase hex sha256 of its canonical JSON. */
export function snapshotName(snapshot: LayoutSnapshot): string {
  return contentName(snapshot);
}
