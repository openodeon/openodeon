/**
 * The test harness: the schema's fixtures as a web snapshot and feeds of any locale, flattened
 * and resolved by the Rust core (napi), with real catalog strings. Behaviour tests and golden
 * tests of the shell and of every block build on it.
 */
import * as core from "@openodeon/core-node";
import { createI18n } from "@openodeon/i18n";
import {
  Activity,
  activityItem,
  ActivityType,
  Article,
  blockRegistry,
  fixtureActivities,
  fixtureActivityEntries,
  fixtureActivityTypes,
  Faq,
  fixtureArticles,
  fixtureCollection,
  fixtureCollectionItems,
  fixtureFaqs,
  flattenCollectionItem,
  fixtureForm,
  fixtureLineup,
  fixtureMedia,
  fixturePages,
  fixtureParticipants,
  fixturePartnerEntries,
  fixturePartners,
  fixturePlaceEntries,
  fixturePlaces,
  fixturePromoEntries,
  fixturePromos,
  fixtureSeasons,
  fixtureSessions,
  fixtureVenueSessions,
  fixtureSite,
  fixtureSiteSnapshot,
  fixtureTags,
  fixtureCategories,
  fixtureMapFeatures,
  fixtureMaps,
  Form,
  isPublic,
  MapFeature,
  EventMap,
  Media,
  Participant,
  participantItem,
  Partner,
  partnerItem,
  Place,
  placeItem,
  Session,
  sessionItem,
  Site,
  Tag,
  Category,
  detailPageClashes,
  translatablePaths,
  type ActivityItem,
  type ActivityTypeItem,
  type BlockJson,
  type DataQuery,
  type LayoutSnapshot,
  type Moment,
  type PromoItem,
  type StoredBlock,
} from "@openodeon/schema";
import { describe, expect, it } from "vitest";
import {
  renderBlock,
  renderSite,
  type RenderInput,
  type RenderResult,
  type SiteData,
  type Translate,
} from "../src/index.ts";
import { memoryData, type MemoryFeeds } from "./memory-data.ts";
import { designSettings } from "../src/design/manifest.ts";
import { eventTimeFormat } from "../src/time.ts";
import type { MapConfig } from "../src/map-config.ts";
import { blockPromoRequests } from "../src/blocks/index.tsx";
import { drawPagePromos, type PromoDrawer } from "../src/promos.ts";
import type { FormItem, RenderContext } from "../src/types.ts";

/** Saturday of the fixture festival, 14:00 in Paris: the edition is on. */
export const NOW = new Date("2027-07-10T12:00:00Z");
export const ORIGIN = "https://festival.example";
export const URLS = { media: "/_/media", assets: "/_/assets/" };
export const ORG = "0a000000-0000-4000-8000-000000000001";
/** The style names the fixture map's `maps` item carries. */
export const STYLE_WEB = "5e1e0000000000000000000000000000000000000000000000000000000000a1";
export const STYLE_APP = "5e1e0000000000000000000000000000000000000000000000000000000000b2";

/** The locales every golden renders in: the default, a long one, the pseudo-locale. */
export const GOLDEN_LOCALES = ["en", "de", "en-XA"] as const;

const event = fixtureSiteSnapshot.event;

/** As a feed flattens: the locale's chain, then the event's other enabled locales. */
export function chainOf(locale: string): string[] {
  const chain = core.localeChain(locale, event.defaultLocale);
  chain.push(...event.enabledLocales.filter((l) => !chain.includes(l)));
  return chain;
}

function flat<T>(value: unknown, paths: string[], chain: string[]): T {
  return JSON.parse(core.flattenPaths(JSON.stringify(value), paths, chain)) as T;
}

const paths = (schema: Parameters<typeof translatablePaths>[0]) => translatablePaths(schema);

/** A stored block as a snapshot of the chain's first locale carries it. */
export function wireBlock(block: StoredBlock, chain: string[]): BlockJson {
  const { children, props, ...rest } = block;
  return {
    ...rest,
    props: flat(props, blockRegistry.get(block.type)!.translatable, chain),
    ...(children ? { children: children.map((c) => wireBlock(c, chain)) } : {}),
  };
}

const feedsCache = new Map<string, MemoryFeeds>();

/**
 * The fixture entities as the feeds of `locale` serve them at `NOW`: public items, flattened.
 * `venue`: the fixture event as a venue, its shows (`fixtureVenueSessions`) beside the festival's.
 */
export function fixtureFeeds(locale: string, venue = false): MemoryFeeds {
  const key = venue ? `${locale}:venue` : locale;
  const cached = feedsCache.get(key);
  if (cached) return cached;
  const chain = chainOf(locale);
  const items = <T>(list: readonly object[], schema: Parameters<typeof translatablePaths>[0]) =>
    list
      .filter((i) => isPublic(i as { status?: string; publishedAt?: string }, NOW))
      .map((item) => {
        // As the feed does: the first locale of the chain that holds a value, lists included
        // (the core's `flatten` picks text only).
        const out: Record<string, unknown> = { ...item };
        for (const field of paths(schema)) {
          const map = out[field] as Record<string, unknown> | undefined;
          if (map === undefined) continue;
          const hit = chain.find((l) => map[l] !== undefined && map[l] !== "");
          if (hit === undefined) delete out[field];
          else out[field] = map[hit];
        }
        return out as T;
      });
  type P = Parameters<typeof participantItem>[0];
  const participants = items<P>(fixtureParticipants, Participant.schema);
  const lineup = fixtureLineup.filter((e) => isPublic(e, NOW));
  const lined = lineup.flatMap((entry) => {
    const p = participants.find((x) => x.id === entry.participantId);
    return p ? [participantItem(p, entry)] : [];
  });
  // As the feeds do: the event's activity types, and the activities whose entry is public with
  // their type's fields flattened.
  const types = fixtureActivityTypes.map((t) =>
    flat<ActivityTypeItem>(t, paths(ActivityType.schema), chain),
  );
  const pickText = (v: Record<string, unknown>) => {
    const hit = chain.find((l) => v[l] !== undefined && v[l] !== "");
    return hit === undefined ? undefined : v[hit];
  };
  const activities = fixtureActivityEntries
    .filter((e) => isPublic(e, NOW))
    .flatMap((entry): ActivityItem[] => {
      const raw = fixtureActivities.find((a) => a.id === entry.activityId);
      const a = items<Omit<ActivityItem, "position">>(raw ? [raw] : [], Activity.schema)[0];
      if (!raw || !a) return [];
      const schema = fixtureActivityTypes.find((t) => t.id === raw.activityTypeId)?.jsonSchema;
      const data =
        raw.data === undefined ? undefined : flattenCollectionItem(schema, raw.data, pickText);
      return [activityItem({ ...a, ...(data ? { data } : {}) }, entry)];
    });
  const feeds: MemoryFeeds = {
    // As the feed does: the title and picture derived from what is public of each session.
    sessions: items<Parameters<typeof sessionItem>[0]>(
      venue ? [...fixtureSessions, ...fixtureVenueSessions] : fixtureSessions,
      Session.schema,
    ).flatMap((s) => sessionItem(s, activities, lined, locale) ?? []),
    participants: lined,
    activities,
    "activity-types": types,
    // As the feed does: a place or a partner the edition holds, with its entry's position.
    places: fixturePlaceEntries
      .filter((e) => isPublic(e, NOW))
      .flatMap((entry) => {
        const p = items<Parameters<typeof placeItem>[0]>(fixturePlaces, Place.schema).find(
          (x) => x.id === entry.placeId,
        );
        return p ? [placeItem(p, entry)] : [];
      }),
    categories: items(fixtureCategories, Category.schema),
    tags: items(fixtureTags, Tag.schema),
    partners: fixturePartnerEntries
      .filter((e) => isPublic(e, NOW))
      .flatMap((entry) => {
        const p = items<Parameters<typeof partnerItem>[0]>(fixturePartners, Partner.schema).find(
          (x) => x.id === entry.partnerId,
        );
        return p ? [partnerItem(p, entry)] : [];
      }),
    articles: items(fixtureArticles, Article.schema),
    faqs: items(fixtureFaqs, Faq.schema),
    media: items<Record<string, unknown>>(fixtureMedia, Media.schema).map((m, i) => ({
      ...m,
      url: `https://api.example/v1/media-files/${ORG}/${m.id as string}/sig${i + 1}`,
    })) as MemoryFeeds["media"],
    // The server adds the names of the map's styles.
    maps: items<Record<string, unknown>>(fixtureMaps, EventMap.schema).map((m) => ({
      ...m,
      styles: { web: STYLE_WEB, app: STYLE_APP },
      tilesUrl: `https://api.example/v1/map-tiles/${ORG}/${(m.tiles as { name: string }).name}.pmtiles`,
    })) as MemoryFeeds["maps"],
    "map-features": items(fixtureMapFeatures, MapFeature.schema),
    // The labels of a form's fields and options are nested, so the core flattens them by path.
    forms: [fixtureForm]
      .filter((f) => isPublic(f, NOW))
      .map((f) => flat<FormItem>(f, paths(Form.schema), chain)),
    // The custom collection's definition, and its published items with their translatable
    // properties flattened by the schema.
    collections: [
      {
        ...fixtureCollection,
        name: flat<{ name: string }>({ name: fixtureCollection.name }, ["name"], chain).name,
      },
    ],
    [`collection:${fixtureCollection.key}`]: fixtureCollectionItems
      .filter((i) => isPublic(i, NOW))
      .map((i) => ({
        ...i,
        data: flattenCollectionItem(fixtureCollection.jsonSchema, i.data, (v) => {
          const hit = chain.find((l) => v[l] !== undefined && v[l] !== "");
          return hit === undefined ? undefined : v[hit];
        }),
      })),
  };
  // As the feed does: a promo whose entry is public, its image and link in the locale's chain,
  // the image with its media item's size and alt text.
  const pick = <T>(map: Record<string, T> | undefined) => {
    const hit = chain.find((l) => map?.[l] !== undefined);
    return hit === undefined ? undefined : map![hit];
  };
  feeds.promos = fixturePromoEntries
    .filter((e) => isPublic(e, NOW))
    .flatMap((entry) => {
      const promo = fixturePromos.find((p) => p.id === entry.promoId);
      const media = feeds.media!.find((m) => m.id === pick(promo?.imageId));
      if (!promo || !media) return [];
      const link = pick(promo.link);
      return [
        {
          id: promo.id,
          image: {
            id: media.id,
            url: media.url!,
            width: media.width!,
            height: media.height!,
            ...(media.alt ? { alt: media.alt } : {}),
          },
          ...(link ? { link } : {}),
          placements: entry.placements.map((p) => ({ ...p, weight: p.weight ?? 1 })),
          ...(entry.startsAt ? { startsAt: entry.startsAt } : {}),
          ...(entry.endsAt ? { endsAt: entry.endsAt } : {}),
        },
      ];
    });
  feedsCache.set(key, feeds);
  return feeds;
}

/** A promo as the feed serves it: a 1200 × 360 JPEG (fixture media 1's file), linked to a site. */
export function promoItem(
  n: number,
  placements: PromoItem["placements"],
  more: Partial<PromoItem> = {},
): PromoItem {
  const id = `9b0a0000-0000-4000-8000-${String(100 + n).padStart(12, "0")}`;
  return {
    id,
    image: {
      id: "3ed1a000-0000-4000-8000-000000000001",
      url: `https://api.example/v1/media-files/${ORG}/3ed1a000-0000-4000-8000-000000000001/sig1`,
      width: 1200,
      height: 360,
      alt: `Promo ${n}`,
    },
    link: { kind: "url", url: `https://brand-${n}.example/` },
    placements,
    ...more,
  };
}

/** The fixture data of `locale` with `promos` as the promos feed, and `more` feeds replaced. */
export function dataWithPromos(
  promos: PromoItem[],
  options: { locale?: string; now?: Date; feeds?: MemoryFeeds } = {},
): SiteData {
  const { locale = "en", now = NOW } = options;
  return memoryData({
    feeds: { ...fixtureFeeds(locale), promos, ...options.feeds },
    resolve: resolver(now),
  });
}

/** The seed renders draw promos with, unless a test names another. */
export const PROMO_SEED = 7;

/** The core's `drawPromos` with a seed, as the site passes it. */
export function promoDrawer(seed = PROMO_SEED): PromoDrawer {
  return { draw: core.drawPromos, seed };
}

/**
 * `ctx` with the promos of `blocks` drawn, as `renderSite` draws a page's before its blocks
 * render: for a test that renders blocks one by one.
 */
export function withPromos(
  ctx: RenderContext,
  blocks: readonly BlockJson[],
  drawer: PromoDrawer = promoDrawer(),
): RenderContext {
  const promos = drawPagePromos(
    drawer,
    ctx.data.list?.("promos") ?? [],
    blockPromoRequests(ctx, blocks),
    ctx.now,
    (error) => {
      throw error;
    },
  );
  return promos ? { ...ctx, promos } : ctx;
}

/** The fixture seasons as a snapshot of `locale` lists them in `event.seasons`. */
export function snapshotSeasons(locale: string): NonNullable<LayoutSnapshot["event"]["seasons"]> {
  const chain = chainOf(locale);
  return Object.fromEntries(
    fixtureSeasons.map((s) => [
      s.id,
      {
        name: chain.map((l) => s.name[l]).find((v) => v !== undefined && v !== ""),
        startsOn: s.startsOn,
        endsOn: s.endsOn,
      },
    ]),
  );
}

/**
 * The fixture snapshot's event as a venue: always open, no edition dates, and the fixture
 * seasons.
 */
export function venueEvent(snapshot: LayoutSnapshot): void {
  const { startsOn: _s, endsOn: _e, ...rest } = snapshot.event;
  snapshot.event = { ...rest, perpetual: true, seasons: snapshotSeasons(snapshot.locale) };
}

/** The core's resolver at `now`, in the fixture edition's time zone, with the fixture seasons. */
export function resolver(now: Date = NOW) {
  const context = JSON.stringify({
    now: now.toISOString(),
    timeZone: event.timeZone,
    dayStartsAt: event.dayStartsAt,
    seasons: snapshotSeasons("en"),
  });
  return (query: DataQuery, items: unknown[]) =>
    JSON.parse(
      core.resolveQuery(JSON.stringify(query), JSON.stringify(items), context),
    ) as unknown[];
}

/**
 * The fixture data of `locale`, with the event's other locales reachable through `inLocale`.
 * `venue`: with the venue's shows (`fixtureFeeds`).
 */
export function fixtureData(locale: string, now: Date = NOW, venue = false): SiteData {
  const one = (l: string, locales?: Record<string, SiteData>) =>
    memoryData({
      feeds: fixtureFeeds(l, venue),
      resolve: resolver(now),
      ...(locales ? { locales } : {}),
    });
  const others = Object.fromEntries(
    event.enabledLocales.filter((l) => l !== locale).map((l) => [l, one(l)]),
  );
  return one(locale, others);
}

/** The id the `video` fixture of the hero names: no fixture media holds it. */
export const VIDEO_ID = "3ed1a000-0000-4000-8000-000000000006";

/**
 * `data` with one more media item, a video under `VIDEO_ID`. The fixtures hold none, so the
 * hero's video fixture renders as an image hero until a test adds it.
 */
export function withVideo(data: SiteData, contentType = "video/mp4"): SiteData {
  const video = {
    id: VIDEO_ID,
    fileId: "f11e0000-0000-4000-8000-000000000006",
    contentType,
    size: 4_200_000,
    schemaVersion: 1,
    url: `https://api.example/v1/media-files/${ORG}/${VIDEO_ID}/sig6`,
  };
  return {
    ...data,
    query: data.query.bind(data),
    bySlug: data.bySlug.bind(data),
    get: ((feed: string, id: string) =>
      feed === "media" && id === VIDEO_ID ? video : data.get(feed as never, id)) as SiteData["get"],
  };
}

type SiteParts = Pick<LayoutSnapshot, "site" | "navigation">;

/**
 * The fixture site as the web snapshot of `locale`: every block fixture on the first page, which
 * is the home page. `change` edits a copy before it is returned.
 */
export function fixtureSnapshot(
  locale: string,
  change?: (snapshot: LayoutSnapshot) => void,
): LayoutSnapshot {
  const chain = chainOf(locale);
  const site = flat<Record<string, unknown>>(fixtureSite, paths(Site.schema), chain);
  const base = fixtureSiteSnapshot;
  const snapshot: LayoutSnapshot = structuredClone({
    ...base,
    locale,
    site: {
      ...base.site!,
      title: site.title as string,
      seo: { ...base.site!.seo, description: site.seoDescription as string },
      headerButton: site.headerButton as NonNullable<SiteParts["site"]>["headerButton"],
    },
    navigation: {
      header: site.navigation as NonNullable<SiteParts["navigation"]>["header"],
      footer: site.footer as NonNullable<SiteParts["navigation"]>["footer"],
    },
    pages: fixturePages.map((p) => {
      const page = flat<Record<string, string | undefined>>(
        { slug: p.slug, title: p.title, seoTitle: p.seoTitle, seoDescription: p.seoDescription },
        ["slug", "title", "seoTitle", "seoDescription"],
        chain,
      );
      const seo: { title?: string; description?: string } = {};
      if (page.seoTitle) seo.title = page.seoTitle;
      if (page.seoDescription) seo.description = page.seoDescription;
      return {
        id: p.id,
        slug: page.slug!,
        slugs: Object.fromEntries(
          event.enabledLocales.map((l) => [l, (p.slug as Record<string, string>)[l] ?? p.slug.en!]),
        ),
        title: page.title!,
        seo,
        ...(p.noindex ? { noindex: true } : {}),
        blocks: (p.blocks ?? []).map((b) => wireBlock(b, chain)),
      };
    }) as LayoutSnapshot["pages"],
  });
  change?.(snapshot);
  // The site document refuses two types of detail pages under one page.
  const clashes = detailPageClashes(snapshot.site?.detailPages ?? {});
  if (clashes.length) throw new Error(`detail pages share a parent: ${JSON.stringify(clashes)}`);
  return snapshot;
}

/**
 * Adds an empty page to a snapshot, under one slug in every locale, and returns its id: the parent
 * of one type's detail pages beside the fixture's two pages.
 */
export function addPage(snapshot: LayoutSnapshot, slug: string, title = slug): string {
  const n = snapshot.pages!.length + 1;
  const id = `9a9e0000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  snapshot.pages!.push({
    id,
    slug,
    slugs: Object.fromEntries(snapshot.event.enabledLocales.map((l) => [l, slug])),
    title,
    seo: {},
    blocks: [],
  });
  return id;
}

/** Site strings of a locale from the real catalog, with the snapshot's overrides. */
export function translator(locale: string, overrides?: Record<string, string>): Translate {
  const i18n = createI18n("site", locale, overrides);
  return (message, values) => i18n.t(message, values);
}

export interface RenderOptions extends Partial<Omit<RenderInput, "snapshot" | "path">> {
  locale?: string;
  change?: (snapshot: LayoutSnapshot) => void;
  snapshot?: LayoutSnapshot;
}

/** Renders a path of the fixture site. English, during the festival, unless told otherwise. */
export function render(path: string, options: RenderOptions = {}): RenderResult {
  const { locale = "en", change, snapshot: given, ...input } = options;
  const snapshot = given ?? fixtureSnapshot(locale, change);
  const now = input.now ?? NOW;
  return renderSite({
    snapshot,
    data: fixtureData(snapshot.locale, now),
    path,
    now,
    moment: "during",
    origin: ORIGIN,
    urls: URLS,
    t: translator(snapshot.locale, snapshot.strings),
    translate: (l) => translator(l),
    promos: promoDrawer(),
    ...input,
  });
}

/** A render context over the fixtures, for rendering one block or calling a helper. */
export function fixtureContext(
  locale = "en",
  options: {
    moment?: Moment;
    now?: Date;
    query?: string;
    change?: (s: LayoutSnapshot) => void;
    /** The fixture event as a venue (`venueEvent`), with its shows (`fixtureFeeds`). */
    venue?: boolean;
  } = {},
): RenderContext {
  const snapshot = fixtureSnapshot(locale, (s) => {
    if (options.venue) venueEvent(s);
    options.change?.(s);
  });
  const now = options.now ?? NOW;
  return {
    snapshot,
    site: snapshot.site!,
    event: snapshot.event,
    pages: snapshot.pages!,
    data: fixtureData(locale, now, options.venue),
    locale,
    timeZone: snapshot.event.timeZone,
    now,
    moment: options.moment ?? (options.venue ? "open" : "during"),
    path: "/",
    query: new URLSearchParams(options.query),
    page: snapshot.pages![0]!,
    alternates: [],
    settings: designSettings(snapshot.site!.design.settings),
    origin: ORIGIN,
    urls: URLS,
    assets: {},
    frames: "live",
    t: translator(locale, snapshot.strings),
    format: eventTimeFormat(locale, snapshot.event, now),
    report(error) {
      throw error.error;
    },
  };
}

/** One tag per line, so a golden diff points at the element that changed. */
export const pretty = (html: string) => `${html.replace(/></g, ">\n<")}\n`;

/**
 * Golden HTML of every fixture of a block, in the default locale, German and the pseudo-locale: `test/blocks/golden/<name>/<fixture>.<locale>.html.golden`. A fixture marked `venue` renders against the fixture event as a venue. A block's test file
 * in `test/blocks/` calls it once (`goldenBlock("hero")`). A fixture that renders nothing has an empty golden.
 * Update with `vitest -u`.
 */
export function goldenBlock(name: string): void {
  const definition = blockRegistry.latest(name);
  if (!definition) throw new Error(`no block named ${name}`);
  describe(`${definition.type} golden HTML`, () => {
    for (const fixture of definition.fixtures) {
      for (const locale of GOLDEN_LOCALES) {
        it(`${fixture.name} in ${locale}`, async () => {
          const block = wireBlock(fixture.block, chainOf(locale));
          const ctx = withPromos(fixtureContext(locale, { venue: fixture.venue }), [block]);
          const html = renderBlock(ctx, block);
          await expect(pretty(html)).toMatchFileSnapshot(
            `golden/${name}/${fixture.name}.${locale}.html.golden`,
          );
        });
      }
    }
  });
}

/** The JSON of the block's map frame. */
export const mapConfigOf = (html: string): MapConfig =>
  JSON.parse(
    /<script type="application\/json" data-odeon-map-config="">(.*?)<\/script>/s.exec(html)![1]!,
  ) as MapConfig;

/** An option of a visitor filter as the server renders it. */
export interface RenderedOption {
  value: string;
  label: string;
  href: string | undefined;
  checked: boolean;
  disabled: boolean;
  count: number | undefined;
}

/** The visitor filters of a rendered block, by parameter, in order, with their options. */
export function filtersOf(html: string): Record<string, RenderedOption[]> {
  const out: Record<string, RenderedOption[]> = {};
  const attr = (attrs: string, name: string) =>
    new RegExp(`\\b${name}="([^"]*)"`).exec(attrs)?.[1]?.replaceAll("&amp;", "&");
  for (const part of html.split('data-odeon-filter="').slice(1)) {
    const param = part.slice(0, part.indexOf('"'));
    out[param] = [
      ...part.matchAll(/<a ([^>]*data-odeon-filter-value="[^"]*"[^>]*)>(.*?)<\/a>/gs),
    ].map(([, attrs, inner]) => {
      const text = /data-odeon-filter-text="">([^<]*)</.exec(inner!)?.[1];
      const count = /data-odeon-filter-count="">(\d+)</.exec(inner!)?.[1];
      return {
        value: attr(attrs!, "data-odeon-filter-value")!,
        label: (text ?? inner!).trim(),
        href: attr(attrs!, "href"),
        checked: attr(attrs!, "aria-checked") === "true",
        disabled: attr(attrs!, "aria-disabled") === "true",
        count: count === undefined ? undefined : Number(count),
      };
    });
  }
  return out;
}

/** The names of a filter's controls of the bar, or of its chips' group, in order. */
export const filterNames = (html: string): string[] =>
  [
    ...html.matchAll(
      /<(?:details class="filter" data-odeon-filter="[^"]+" data-odeon-filter-name|div class="chips filter-chips" role="group" aria-label)="([^"]+)"/g,
    ),
  ].map((m) => m[1]!);
