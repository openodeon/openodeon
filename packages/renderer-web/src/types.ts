/**
 * The render API's types: what the caller passes to `renderSite`, the data accessor it implements,
 * and the context every block and template renders with.
 */
import type {
  ActivityItem,
  ActivityTypeItem,
  ArticleItem,
  CustomCollectionItem,
  DataQuery,
  EventMapItem,
  FaqItem,
  FeedCollection,
  Form,
  LayoutSnapshot,
  MapFeatureItem,
  MediaItem,
  Moment,
  PageItem,
  ParticipantItem,
  PartnerItem,
  PlaceItem,
  PromoItem,
  QuerySource,
  SeasonItem,
  SessionItem,
  SnapshotEvent,
  SnapshotSite,
  TagItem,
  TicketTypeItem,
  CategoryItem,
} from "@openodeon/schema";
import type { Flat } from "./blocks/contract.ts";
import type { Translate } from "./context.ts";
import type { DesignSettings } from "./design/manifest.ts";
import type { PagePromos, PromoDrawer } from "./promos.ts";
import type { TimeFormat } from "./time.ts";

/** A layout snapshot compiled for the web surface: `site`, `navigation`, `theme` and `pages`. */
export type WebSnapshot = LayoutSnapshot;
export type SnapshotPage = NonNullable<LayoutSnapshot["pages"]>[number];

/**
 * A published form as the `forms` feed serves it: flattened to one locale, the labels
 * of its fields and options included.
 */
export type FormItem = Flat<Form>;

/**
 * The item type of every feed with a fixed shape, flattened to one locale: the feeds of the
 * schema's entity list (`FeedCollection`), each with its item's type.
 */
export interface FeedItems {
  sessions: SessionItem;
  participants: ParticipantItem;
  activities: ActivityItem;
  /** The event's activity types: their names, fields and roles. */
  "activity-types": ActivityTypeItem;
  places: PlaceItem;
  categories: CategoryItem;
  seasons: SeasonItem;
  tags: TagItem;
  partners: PartnerItem;
  articles: ArticleItem;
  faqs: FaqItem;
  pages: PageItem;
  media: MediaItem;
  forms: FormItem;
  maps: EventMapItem;
  "map-features": MapFeatureItem;
  /** The custom collections' definitions, which present the items of `collection:<key>`. */
  collections: CustomCollectionItem;
  /** Promos with a public entry in the edition, whatever their dates. */
  promos: PromoItem;
  /** The edition's published ticket types that are not hidden. */
  "ticket-types": TicketTypeItem;
}
/** `A`, when it is exactly `B`. */
type Same<A, B> = [A] extends [B] ? ([B] extends [A] ? A : never) : never;
/** A feed of the entity list. `never` while `FeedItems` lacks one of them or names another. */
export type FeedName = Same<keyof FeedItems, FeedCollection>;
/** Feeds a `DataQuery` reads, by the source of their name; the others come from `SiteData.list`. */
export type QueryFeed = Extract<FeedName, QuerySource>;

/**
 * Feeds whose items have a detail page, and the `site.detailPages` key of each. A session has no
 * page: its schedule row leads to its first activity's, else its first headliner's (`sessionHref`).
 */
export const DETAIL_FEEDS = ["participants", "activities", "places", "articles"] as const;
export type DetailFeed = (typeof DETAIL_FEEDS)[number];

/**
 * The data of one edition in one locale: the snapshot's. The caller implements it over the core's
 * `Collection`s (napi in the site, wasm in the admin), so the renderer holds no binding.
 * `createSiteData` builds one from two functions.
 *
 * Every call is synchronous: the feeds a page reads (`routeFeeds`) are synced before rendering.
 * A feed the caller does not hold answers as an empty one.
 */
export interface SiteData {
  /**
   * The items a `DataQuery` resolves to, in order, with the core's resolver and the same `now` as
   * the render. An unknown source resolves to nothing.
   */
  query(query: DataQuery): unknown[];
  /** One item of a feed by id. Only public items are in a feed, so a draft is `undefined`. */
  get<F extends FeedName>(feed: F, id: string): FeedItems[F] | undefined;
  /**
   * Every item of a feed, in the feed's order. Optional: `createSiteData` implements it, and a
   * caller without it has no map (`maps` and `map-features` are read through it).
   */
  list?<F extends FeedName>(feed: F): FeedItems[F][];
  /** One item by its slug in this locale. */
  bySlug<F extends DetailFeed>(feed: F, slug: string): FeedItems[F] | undefined;
  /**
   * The same edition in another enabled locale, when the caller holds it. The renderer reads it
   * for the `hreflang` links of a detail page and to redirect a slug of another locale. Without
   * it, a detail page names no alternates and such a slug is a 404.
   */
  inLocale?(locale: string): SiteData | undefined;
  /**
   * Another edition of the event that the snapshot lists (`event.editions`), in this locale, when
   * the caller holds it: the feeds `routeFeeds` named `<feed>@<id>`, with queries resolved in that
   * edition's time zone and festival days. Without it, a block that names another edition renders
   * nothing and its items have no page.
   */
  edition?(id: string): SiteData | undefined;
}

/** Where the renderer points at files it does not serve itself. No trailing slash on `media`. */
export interface RenderUrls {
  /**
   * Prefix of media files: `/_/media` on the site, `/v1/media-files` in the admin. The
   * renderer appends `/{org}/{media}/{signature}[/{variant}]`.
   */
  media: string;
  /**
   * Prefix of resized images, when they are read from another host than `media`: a media host
   * with a CDN, `https://media.example/v1/media-files`. Absent: `media`. Originals, icons, social
   * images and a map's overlays stay under `media`.
   */
  images?: string;
  /** Prefix of the renderer's assets, with its trailing slash: `/_/assets/`. */
  assets: string;
  /**
   * Where a map's files are. Absent: the site's own paths, `/_/map/styles/{name}.json`
   * for a style and `/_/map/` for tile files (`<org>/<name>.pmtiles`). The admin's preview names
   * the API's, `/v1/map-styles/{name}` and `/v1/map-tiles/`.
   */
  map?: {
    /** A style by its name: a template with `{name}`. */
    style: string;
    /** Prefix of tile files (`<org>/<name>.pmtiles`), with its trailing slash. */
    tiles: string;
    /**
     * Build each map's style here, from the snapshot's theme, instead of naming the server's:
     * the editor's preview, whose theme is the draft while the server's styles have the live one.
     */
    local?: boolean;
  };
}

/**
 * File names of the built assets under `urls.assets`, from the build's manifest. Everything is
 * optional: without `js` no script is emitted (every page works without one), without `css` the
 * stylesheet is inline, and a font without an entry is asked for by its source name.
 */
export interface RenderAssets {
  /** The client runtime (`site.{hash}.js`), an ES module. */
  js?: string;
  /** `stylesheet()` written to a file (`site.{hash}.css`). Absent: the page inlines what it uses. */
  css?: string;
  /**
   * The module that asks for consent and loads the site's trackers (`trackers.{hash}.js`).
   * Absent: the page tracks nothing and shows no banner, whatever the site holds. The
   * editor's preview and a draft preview pass none.
   */
  trackers?: string;
  /**
   * The module that posts the site's own page counters to `/_/hit` (`insights.{hash}.js`),
   * on a page of a site whose `measurement` is on. Absent: the page counts nothing. The
   * editor's preview and a draft preview pass none.
   */
  insights?: string;
  /** Hashed name of each font file, by its name in `assets/fonts` (`inter.woff2`). */
  fonts?: Record<string, string>;
  /**
   * The map module (`map.{hash}.js`), which the runtime imports when a map comes near
   * the viewport. Absent: maps are not drawn, and their lists stand alone.
   */
  map?: string;
  /**
   * The checkout's module (`checkout.{hash}.js`): the basket, holding and paying. Absent: the
   * checkout says it needs JavaScript and does nothing.
   */
  checkout?: string;
  /**
   * The module of the order and ticket pages (`tickets.{hash}.js`): the order, the tickets with
   * their QR codes, a pass's bookings. Absent: those pages say they need JavaScript and do nothing.
   */
  tickets?: string;
}

/** A draft preview: the site under `/_/preview/{token}`. */
export interface RenderPreview {
  /** Path every internal link starts with: `/_/preview/{token}`. No trailing slash. */
  base: string;
  /** The moment `?as=` forces. It is carried on internal links. */
  as?: Moment;
}

/** A block or template that threw. It rendered nothing. */
export interface RenderError {
  blockId?: string;
  blockType?: string;
  error: unknown;
}

export interface RenderInput {
  /** The web snapshot of the locale the path's prefix names (`splitLocale`). */
  snapshot: WebSnapshot;
  data: SiteData;
  /**
   * The path without the preview base and without the locale prefix, starting with `/`:
   * `/`, `/programme`, `/artistes/les-etoiles`. `splitLocale` returns it.
   */
  path: string;
  /** The request's query. Only what the page knows of `RENDER_QUERY_PARAMS` is read (`pageQuery`). */
  query?: URLSearchParams | string | Record<string, string>;
  /** The instant to render at. The data accessor resolves `when` queries at the same one. */
  now: Date;
  /**
   * Where the edition is at `now`: the core's `moment(event, now)`, or the one a preview forces.
   * Blocks placed for other moments are left out.
   */
  moment: Moment;
  /**
   * Scheme and host of the canonical host (`https://festival.example`), for the canonical link,
   * `hreflang`, Open Graph and JSON-LD. Empty: those URLs stay root-relative.
   */
  origin: string;
  urls: RenderUrls;
  assets?: RenderAssets;
  preview?: RenderPreview;
  /**
   * `placeholder` draws a box where the `embed` and `video` blocks would frame another site (the
   * editor's preview). Default `live`.
   */
  frames?: "live" | "placeholder";
  /** Site strings in the snapshot's locale: `createI18n("site", locale, snapshot.strings).t`. */
  t: Translate;
  /**
   * Site strings in another enabled locale, for the language banner, which speaks the language it
   * suggests. Without it the page embeds its alternates and no banner text.
   */
  translate?: (locale: string) => Translate | undefined;
  /**
   * Draws the page's promos: the core's `drawPromos` and this render's seed, a fresh random one
   * for each render on the site. Without it the page shows none.
   */
  promos?: PromoDrawer;
  /** Called for each block that threw. */
  onError?: (error: RenderError) => void;
  /**
   * The footer goes without the "Built with openodeon" attribution: the operator white-labeled
   * the organization under the install's commercial license. Default: shown.
   */
  whiteLabel?: boolean;
  /**
   * The checkout's catalog of the edition (`GET /v1/events/{id}/checkout`), when it sells: a
   * session it lists sells natively and its ticket button leads to the checkout, and a `tickets`
   * block in the `sale` style lists the passes in its currency. Absent: nothing sells natively.
   */
  tickets?: TicketCatalog;
}

/**
 * What the checkout page needs of an edition's catalog that no feed serves, as
 * `GET /v1/events/{id}/checkout` answers it: the buyer-facing ticket settings in one locale, and
 * the price (minor units, tax included) of each public type sold for each session that sells
 * natively and has not ended. The types themselves are the `ticket-types` feed's.
 */
export interface TicketCatalog {
  eventId: string;
  editionId: string | null;
  /** The test checkout's catalog, read with the edition's test key: open whether or not sales are. */
  test?: boolean;
  open: boolean;
  locale: string;
  currency?: string;
  /** Markdown. */
  terms?: string;
  orderButtonLabel?: string;
  questions: FormItem["fields"];
  sessions: Record<string, { ticketTypeId: string; price: number }[]>;
}

export type RouteKind =
  | "page"
  | "participant"
  | "activity"
  | "place"
  | "article"
  | "collectionItem"
  | "notFound"
  | "redirect";

export interface RenderResult {
  /** 200, 404 (the 404 page, with the chrome) or 301 (`location` is set and `html` is empty). */
  status: 200 | 301 | 404;
  html: string;
  /** With 301: a path on this host (preview base and locale prefix included) or an https URL. */
  location?: string;
  /** With 301: `location` is the https URL of an organizer redirect, not a path on this host. */
  external?: true;
  kind: RouteKind;
  /** The page rendered, or the page a detail page lives under. */
  pageId?: string;
  /**
   * The query as the page cache keys it: what the page reads of it (`pageQuery`), sorted
   * (`day=2027-07-10&page=2`), without a leading `?`.
   */
  cacheQuery: string;
  /** The query holds `sent` or `error`: the response is `no-store`. */
  noStore: boolean;
  /** The page holds a query with `when`, so it also changes at session boundaries. */
  usesWhen: boolean;
  /** Blocks that threw and rendered nothing. */
  errors: RenderError[];
  /**
   * Set when the page has slots that promos were drawn for. `shown`: the page shows one, drawn
   * at random, so a cached copy lives for a minute at most. `nextChange`: the next instant a
   * promo of its slots starts or stops, past which no copy may be served.
   */
  promos?: { shown: boolean; nextChange?: string };
  /**
   * The next instant a block of the page changes by the clock alone (a form's `closesAt`), past
   * which no copy may be served. Absent when there is none.
   */
  nextChange?: string;
}

/** A link resolved for this request, or null when its target is not public. */
export interface ResolvedLink {
  href: string;
  label: string;
  /** Leaves the site: an `http(s)` address. */
  external: boolean;
}

export interface PageAlternate {
  locale: string;
  /** The page's site path in that locale, without the locale prefix. */
  path: string;
}

/** What every block, template and helper renders with. Built once per `renderSite` call. */
export interface RenderContext {
  snapshot: WebSnapshot;
  site: SnapshotSite;
  event: SnapshotEvent;
  pages: SnapshotPage[];
  data: SiteData;
  /** BCP 47 tag of the page. */
  locale: string;
  /** IANA time zone of the edition: times are shown in it. */
  timeZone: string;
  now: Date;
  moment: Moment;
  /** The site path being rendered, without locale prefix: `/programme`. */
  path: string;
  /** What the page reads of the request's query (`pageQuery`), and nothing else. */
  query: URLSearchParams;
  /** The page being rendered, or the page a detail page lives under. Absent on the 404 page. */
  page?: SnapshotPage;
  /**
   * The same page in every enabled locale that has it, this one included, as site paths of that
   * locale (`/programme`, `/artistes/les-etoiles`). The head, the language switcher and the
   * language banner read it. Empty on the 404 page.
   */
  alternates: PageAlternate[];
  /** The design's settings, checked. */
  settings: DesignSettings;
  origin: string;
  urls: RenderUrls;
  assets: RenderAssets;
  preview?: RenderPreview;
  frames: "live" | "placeholder";
  /** The page goes without the "Built with openodeon" attribution (`RenderInput.whiteLabel`). */
  whiteLabel?: boolean;
  t: Translate;
  translate?: (locale: string) => Translate | undefined;
  /** Dates and times in the edition's time zone and the page's locale. */
  format: TimeFormat;
  /**
   * Set while rendering in another edition than the one the snapshot shows (`inEdition`): the
   * context of the one it shows. `event`, `timeZone`, `format` and `data` are then that other
   * edition's.
   */
  shown?: RenderContext;
  /** The promos of the page, drawn before its blocks render. Absent when none was drawn. */
  promos?: PagePromos;
  /** The checkout's catalog while the edition sells natively (`RenderInput.tickets`). */
  tickets?: TicketCatalog;
  /** Reports a block that threw. */
  report(error: RenderError): void;
  /**
   * Says the page shows something else from `instant` on (epoch milliseconds), whatever the
   * moment and the data: a form closes then. The earliest is the result's `nextChange`.
   */
  changesAt?(instant: number): void;
}
