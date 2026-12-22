/**
 * `renderSite`: one path of a website to an HTML document, a redirect or the 404 page. Pure: the
 * snapshot, the data, the clock, the strings and every URL prefix are inputs, and nothing reads a
 * global, so the same call gives the same page in Node and in the browser.
 */
import {
  customFeedKey,
  presentCollectionItem,
  REF_KEYWORD,
  type BlockJson,
  type CustomCollectionItem,
  type CustomItem,
  type LayoutSnapshot,
} from "@openodeon/schema";
import {
  BLOCK_RENDERERS,
  blockCss,
  blockPromoRequests,
  Blocks,
  variantOf,
} from "./blocks/index.tsx";
import { collectionItems, collectionSchemas } from "./collections.tsx";
import { designCss } from "./design/css.ts";
import {
  blockFeeds,
  editionData,
  editionFeed,
  findInEditions,
  inEdition,
  inEveryEdition,
  splitEditionFeed,
} from "./editions.ts";
import { Layout } from "./design/layout.tsx";
import { designSettings } from "./design/manifest.ts";
import {
  activityPage,
  articlePage,
  collectionItemPage,
  notFoundPage,
  participantPage,
  placePage,
  TEMPLATE_FEEDS,
  type TemplateResult,
} from "./design/pages.tsx";
import { fontFaceCss, themeCss, themeFontFiles } from "./design/theme.ts";
import { formRedirect } from "./blocks/form.tsx";
import { headModel } from "./head.tsx";
import type { InsightsView } from "./insights.tsx";
import { collectionItemSegment, findCollectionItem, holdsFormLink, pagePath } from "./links.ts";
import { socialImageUrl } from "./media.ts";
import {
  cacheQuery,
  flatBlocks,
  isFormOutcome,
  pageUsesWhen,
  visibleBlocks,
  type QueryInput,
} from "./query.ts";
import { mapTargetFeeds } from "./map.tsx";
import { DETAIL_SLOT_KEY, drawPagePromos, type KeyedRequest } from "./promos.ts";
import { readQuery } from "./page-query.ts";
import { matchRedirect } from "./redirects.ts";
import { editionEvent, webSite } from "./seo.ts";
import { eventTimeFormat } from "./time.ts";
import {
  DETAIL_FEEDS,
  type DetailFeed,
  type FeedItems,
  type PageAlternate,
  type RenderContext,
  type RenderError,
  type RenderInput,
  type RenderResult,
  type RouteKind,
  type SiteData,
  type SnapshotPage,
} from "./types.ts";
import { href, redirectLocation } from "./url.ts";

const DETAIL_KIND = {
  participants: "participant",
  activities: "activity",
  places: "place",
  articles: "article",
} as const;

type Route =
  | { kind: "page"; page: SnapshotPage }
  | {
      kind: "detail";
      feed: DetailFeed;
      parent: SnapshotPage;
      item: FeedItems[DetailFeed];
      /** The listed edition the item is of, when the one the snapshot shows does not hold it. */
      edition?: string;
    }
  | {
      kind: "item";
      collection: CustomCollectionItem;
      parent: SnapshotPage;
      item: CustomItem;
    }
  | { kind: "redirect"; path: string }
  | { kind: "notFound" };

function segmentsOf(path: string): string[] {
  return path
    .split("/")
    .filter(Boolean)
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return s;
      }
    });
}

/**
 * The page a first segment names: by its slug in this locale, else in lowercase, else by its slug
 * in another locale of the event. `exact` is false for the last two, which redirect.
 */
function findPage(pages: SnapshotPage[], segment: string) {
  const exact = pages.find((p) => p.slug === segment);
  if (exact) return { page: exact, exact: true };
  const lower = segment.toLowerCase();
  const page =
    pages.find((p) => p.slug === lower) ??
    pages.find((p) => Object.values(p.slugs).includes(lower));
  return page ? { page, exact: false } : undefined;
}

/** The page a path's first segment names (`findPage`), the home page without one. */
function pageOf(snapshot: LayoutSnapshot, segment: string | undefined): SnapshotPage | undefined {
  const pages = snapshot.pages ?? [];
  return segment === undefined
    ? pages.find((p) => p.id === snapshot.site?.homePageId)
    : findPage(pages, segment)?.page;
}

/**
 * The query of a request as the page of `path` reads it (`readQuery`): what `renderSite` renders
 * from, and what the caller's page cache keys on, over the same data.
 */
export function pageQuery(
  snapshot: LayoutSnapshot,
  path: string,
  data: SiteData,
  query: QueryInput,
): URLSearchParams {
  const segments = segmentsOf(path);
  const page = segments.length <= 1 ? pageOf(snapshot, segments[0]) : undefined;
  return readQuery(snapshot, data, page, query, BLOCK_RENDERERS, variantOf);
}

/** The feeds whose detail pages live under a page: one at most, as the site document allows. */
function detailFeedsOf(snapshot: LayoutSnapshot, page: SnapshotPage): DetailFeed[] {
  return DETAIL_FEEDS.filter((feed) => snapshot.site?.detailPages?.[feed] === page.id);
}

/** The keys of the custom collections whose item pages live under a page. */
function collectionKeysOf(snapshot: LayoutSnapshot, page: SnapshotPage): string[] {
  return Object.entries(snapshot.site?.detailPages?.collections ?? {})
    .filter(([, id]) => id === page.id)
    .map(([key]) => key)
    .sort();
}

/** An item's presented title in one locale: what its path segment is made from. */
const titleOf = (collection: CustomCollectionItem, item: CustomItem) =>
  presentCollectionItem(collection.jsonSchema, item).title;

/**
 * The detail feeds of a snapshot: those with a page named in `site.detailPages`, in the edition
 * shown and in each one the snapshot lists (`<feed>@<id>`), and `collection:<key>` for each
 * custom collection named there. The site reads them in every enabled
 * locale, for alternates and sitemaps.
 */
export function detailFeedNames(snapshot: LayoutSnapshot): string[] {
  const pages = snapshot.site?.detailPages;
  return [
    ...inEveryEdition(
      snapshot.event,
      DETAIL_FEEDS.filter((feed) => pages?.[feed]),
    ),
    ...Object.keys(pages?.collections ?? {})
      .sort()
      .map((key) => `collection:${key}`),
  ];
}

function route(ctx: RenderContext, segments: string[]): Route {
  const [first, second] = segments;
  if (first === undefined) {
    const home = ctx.pages.find((p) => p.id === ctx.site.homePageId);
    return home ? { kind: "page", page: home } : { kind: "notFound" };
  }
  const found = findPage(ctx.pages, first);
  if (!found) return { kind: "notFound" };
  const { page } = found;
  if (segments.length === 1) {
    // The home page has one address, the root, and a slug has one spelling per locale.
    if (!found.exact || page.id === ctx.site.homePageId) {
      return { kind: "redirect", path: pagePath(ctx, page) };
    }
    return { kind: "page", page };
  }
  if (segments.length !== 2 || second === undefined) return { kind: "notFound" };
  const lower = second.toLowerCase();
  for (const feed of detailFeedsOf(ctx.snapshot, page)) {
    // In the edition shown, else in one the snapshot lists: an item keeps its page from one
    // edition to the next.
    const hit = findInEditions(ctx, feed, (data) => data.bySlug(feed, second));
    if (hit) {
      return found.exact
        ? {
            kind: "detail",
            feed,
            parent: page,
            item: hit.item,
            ...(hit.edition ? { edition: hit.edition } : {}),
          }
        : { kind: "redirect", path: `/${page.slug}/${hit.item.slug}` };
    }
    // The slug in lowercase, then the item's slug in another locale of the event.
    let mine =
      lower === second
        ? undefined
        : findInEditions(ctx, feed, (data) => data.bySlug(feed, lower))?.item;
    for (const locale of ctx.event.enabledLocales) {
      if (mine || locale === ctx.locale) continue;
      const other = ctx.data.inLocale?.(locale)?.bySlug(feed, lower);
      mine = other ? ctx.data.get(feed, other.id) : undefined;
    }
    if (mine?.slug) return { kind: "redirect", path: `/${page.slug}/${mine.slug}` };
  }
  // A custom item, by the id prefix its segment ends with; any other spelling redirects.
  const keys = collectionKeysOf(ctx.snapshot, page);
  const definitions = keys.length ? (ctx.data.list?.("collections") ?? []) : [];
  for (const key of keys) {
    const collection = definitions.find((c) => c.key === key);
    if (!collection) continue;
    const hit = findCollectionItem(collectionItems(ctx.data, key), second, (i) =>
      titleOf(collection, i),
    );
    if (!hit) continue;
    return found.exact && hit.exact
      ? { kind: "item", collection, parent: page, item: hit.item }
      : {
          kind: "redirect",
          path: `/${page.slug}/${collectionItemSegment(titleOf(collection, hit.item), hit.item.id)}`,
        };
  }
  return { kind: "notFound" };
}

function alternatesOf(ctx: RenderContext, r: Route): PageAlternate[] {
  if (r.kind === "page") {
    if (r.page.draft) return [];
    const home = r.page.id === ctx.site.homePageId;
    return ctx.event.enabledLocales.flatMap((locale) => {
      const slug = r.page.slugs[locale];
      return slug ? [{ locale, path: home ? "/" : `/${slug}` }] : [];
    });
  }
  if (r.kind === "detail") {
    return ctx.event.enabledLocales.flatMap((locale) => {
      if (locale === ctx.locale) return [{ locale, path: ctx.path }];
      const parent = r.parent.slugs[locale];
      const data = r.edition ? editionData(ctx.data, r.edition) : ctx.data;
      const slug = data?.inLocale?.(locale)?.get(r.feed, r.item.id)?.slug;
      return parent && slug ? [{ locale, path: `/${parent}/${slug}` }] : [];
    });
  }
  if (r.kind === "item") {
    const key = r.collection.key;
    return ctx.event.enabledLocales.flatMap((locale) => {
      if (locale === ctx.locale) return [{ locale, path: ctx.path }];
      const parent = r.parent.slugs[locale];
      const other = ctx.data.inLocale?.(locale);
      const item = other && collectionItems(other, key).find((i) => i.id === r.item.id);
      return parent && item
        ? [
            {
              locale,
              path: `/${parent}/${collectionItemSegment(titleOf(r.collection, item), item.id)}`,
            },
          ]
        : [];
    });
  }
  return [];
}

/**
 * Draws the promos of a page's slots, every one in one call, before anything renders. A block or
 * template reads them from `ctx.promos`.
 */
function drawPromos(ctx: RenderContext, input: RenderInput, requests: KeyedRequest[]): void {
  const promos = drawPagePromos(
    input.promos,
    ctx.data.list?.("promos") ?? [],
    requests,
    ctx.now,
    (error) => ctx.report({ blockType: "promo@1", error }),
  );
  if (promos) ctx.promos = promos;
}

function pageTemplate(ctx: RenderContext, page: SnapshotPage): TemplateResult {
  const home = page.id === ctx.site.homePageId;
  const blocks = visibleBlocks(page.blocks as BlockJson[], ctx.moment);
  const image = socialImageUrl(ctx, page.seo.imageId ?? ctx.site.seo.imageId);
  const event = home ? editionEvent(ctx, image) : null;
  return {
    head: {
      title: home ? "" : page.title,
      fullTitle: page.seo.title,
      description: page.seo.description,
      images: [page.seo.imageId],
      noindex: !!page.noindex || !!page.draft,
      refresh: formRedirect(ctx),
      jsonLd: home ? [webSite(ctx), ...(event ? [event] : [])] : [],
    },
    body: <Blocks ctx={ctx} blocks={blocks} title={page.title} titleHidden={home} />,
  };
}

function searchOf(query: RenderInput["query"]): string {
  const search = new URLSearchParams(query).toString();
  return search ? `?${search}` : "";
}

/** The site path of a locale's home is `/`; any other path has no trailing slash. */
function withSearch(location: string, search: string): string {
  if (!search) return location;
  const hash = location.indexOf("#");
  const head = hash === -1 ? location : location.slice(0, hash);
  const tail = hash === -1 ? "" : location.slice(hash);
  return `${head}${head.includes("?") ? `&${search.slice(1)}` : search}${tail}`;
}

/** The whole static stylesheet: the design and every written block. For a build that ships it as a file. */
export function stylesheet(): string {
  return designCss + blockCss();
}

/**
 * Renders one path of a site. See the README for what the caller does first (`splitLocale`,
 * picking the snapshot, syncing `routeFeeds`) and what it does with the result.
 */
export function renderSite(input: RenderInput): RenderResult {
  const { snapshot } = input;
  if (!snapshot.site) throw new Error("renderSite needs a web snapshot: this one has no site");
  const { site } = snapshot;
  const query = pageQuery(snapshot, input.path, input.data, input.query);
  const errors: RenderError[] = [];
  let nextChange = Number.POSITIVE_INFINITY;
  const segments = segmentsOf(input.path);
  const path = `/${segments.map(encodeURIComponent).join("/")}`;
  const ctx: RenderContext = {
    snapshot,
    site,
    event: snapshot.event,
    pages: snapshot.pages ?? [],
    data: input.data,
    locale: snapshot.locale,
    timeZone: snapshot.event.timeZone,
    now: input.now,
    moment: input.moment,
    path,
    query,
    alternates: [],
    settings: designSettings(site.design.settings),
    origin: input.origin.replace(/\/+$/, ""),
    urls: input.urls,
    assets: input.assets ?? {},
    ...(input.preview
      ? { preview: { ...input.preview, base: input.preview.base.replace(/\/+$/, "") } }
      : {}),
    frames: input.frames ?? "live",
    ...(input.whiteLabel ? { whiteLabel: true } : {}),
    t: input.t,
    ...(input.translate ? { translate: input.translate } : {}),
    ...(input.tickets?.open ? { tickets: input.tickets } : {}),
    format: eventTimeFormat(snapshot.locale, snapshot.event, input.now),
    report(error) {
      errors.push(error);
      input.onError?.(error);
    },
    changesAt(instant) {
      nextChange = Math.min(nextChange, instant);
    },
  };
  const result = (
    status: RenderResult["status"],
    kind: RouteKind,
    rest: Partial<RenderResult> = {},
  ): RenderResult => ({
    status,
    html: "",
    kind,
    cacheQuery: cacheQuery(query),
    noStore: isFormOutcome(query),
    usesWhen: false,
    errors,
    ...rest,
  });
  const redirect = (location: string) => result(301, "redirect", { location });
  const search = searchOf(input.query);

  // One spelling per address: no trailing slash, no empty segment.
  const asked = input.path.startsWith("/") ? input.path : `/${input.path}`;
  if (asked !== `/${asked.split("/").filter(Boolean).join("/")}`) {
    return redirect(withSearch(href(ctx, path), search));
  }

  const r = route(ctx, segments);
  if (r.kind === "redirect") return redirect(withSearch(href(ctx, r.path), search));
  if (r.kind === "page" || r.kind === "detail" || r.kind === "item") {
    ctx.page = r.kind === "page" ? r.page : r.parent;
  }
  ctx.alternates = alternatesOf(ctx, r);

  let template: TemplateResult;
  let kind: RouteKind;
  let types: string[] = [];
  let view: InsightsView | undefined;
  if (r.kind === "page") {
    kind = "page";
    drawPromos(
      ctx,
      input,
      blockPromoRequests(ctx, visibleBlocks(r.page.blocks as BlockJson[], ctx.moment)),
    );
    template = pageTemplate(ctx, r.page);
    types = flatBlocks(r.page.blocks as BlockJson[]).map((b) => b.type);
  } else if (r.kind === "detail") {
    kind = DETAIL_KIND[r.feed];
    view = { k: DETAIL_KIND[r.feed], id: r.item.id };
    // An item of another edition than the one shown is rendered in its own. Promos are the
    // edition shown's: such a page draws none, as a block of another edition holds no slot.
    const own = inEdition(ctx, r.edition) ?? ctx;
    if (r.feed !== "articles" && r.edition === undefined) {
      const slot = DETAIL_KIND[r.feed];
      drawPromos(ctx, input, [{ key: DETAIL_SLOT_KEY, request: { slot, targetId: r.item.id } }]);
    }
    template =
      r.feed === "participants"
        ? participantPage(own, r.parent, r.item as FeedItems["participants"])
        : r.feed === "activities"
          ? activityPage(own, r.parent, r.item as FeedItems["activities"])
          : r.feed === "places"
            ? placePage(own, r.parent, r.item as FeedItems["places"])
            : articlePage(own, r.parent, r.item as FeedItems["articles"]);
  } else if (r.kind === "item") {
    kind = "collectionItem";
    template = collectionItemPage(ctx, r.parent, r.collection, collectionSchemas(ctx.data), r.item);
  } else {
    // Only here are the organizer's redirects consulted: content always wins.
    const rule = matchRedirect(site.redirects, path);
    const location = rule ? redirectLocation(ctx, rule.to) : null;
    if (location?.startsWith("/")) return redirect(location);
    if (location) return result(301, "redirect", { location, external: true });
    kind = "notFound";
    template = notFoundPage(ctx);
  }

  const fontFiles = themeFontFiles(snapshot.theme, ctx);
  const faces = fontFaceCss(snapshot.theme, ctx.urls, ctx.assets, fontFiles);
  const themed = faces + themeCss(snapshot.theme, fontFiles);
  // Inline, a page carries the design and the blocks it holds. As a file, the sheet is whole.
  const css = ctx.assets.css
    ? themed
    : faces + designCss + blockCss(types) + themeCss(snapshot.theme, fontFiles);
  const html = `<!doctype html>${String(
    <Layout ctx={ctx} head={headModel(ctx, template.head)} kind={kind} css={css} view={view}>
      {template.body}
      {template.after}
    </Layout>,
  )}`;
  return result(kind === "notFound" ? 404 : 200, kind, {
    html,
    ...(ctx.page ? { pageId: ctx.page.id } : {}),
    usesWhen: r.kind === "page" && pageUsesWhen(r.page),
    ...(Number.isFinite(nextChange) ? { nextChange: new Date(nextChange).toISOString() } : {}),
    ...(ctx.promos
      ? {
          promos: {
            shown: ctx.promos.shown,
            ...(ctx.promos.nextChange ? { nextChange: ctx.promos.nextChange } : {}),
          },
        }
      : {}),
  });
}

/**
 * The feeds a path may read, known from the snapshot alone, so the caller can sync them before
 * it renders: `media`, the feeds links may resolve against (`forms` when the site, its
 * navigation or the page holds a `form` link), the sources of the page's queries
 * (in any moment) and what its blocks or its template declare. A custom collection is
 * `collection:<key>`, read with `collections`, whose schema presents its items: on a page that
 * lists it, and on the pages of its items. `promos` only where a promo can show: a page with a
 * `promo@1`, lineup, schedule or places block, and a participant's, an activity's or a place's
 * page.
 */
export function routeFeeds(snapshot: LayoutSnapshot, path: string): string[] {
  const feeds = new Set<string>(["media"]);
  if (!snapshot.site) return [...feeds];
  // Entity links, in the chrome or in text, resolve against the feeds that have detail pages, in
  // the edition shown and in those the snapshot lists.
  const { event } = snapshot;
  for (const feed of DETAIL_FEEDS) {
    if (snapshot.site.detailPages?.[feed])
      for (const f of inEveryEdition(event, [feed])) feeds.add(f);
  }
  if (holdsFormLink(snapshot.site) || holdsFormLink(snapshot.navigation)) feeds.add("forms");
  const segments = segmentsOf(path);
  const page = pageOf(snapshot, segments[0]);
  if (!page) return [...feeds].sort();
  if (segments.length <= 1) {
    for (const feed of blockFeeds(page.blocks as BlockJson[], event, BLOCK_RENDERERS))
      feeds.add(feed);
    if (holdsFormLink(page.blocks)) feeds.add("forms");
    // The home page names the venue and the lineup in its structured data.
    if (page.id === snapshot.site.homePageId)
      for (const f of ["places", "participants"]) feeds.add(f);
  } else {
    // An item's page is rendered in the edition it is found in, and lists its sessions in the
    // others.
    for (const feed of detailFeedsOf(snapshot, page)) {
      for (const f of inEveryEdition(event, [feed, ...TEMPLATE_FEEDS[feed]])) feeds.add(f);
      // A participant's, an activity's and a place's page hold a promo slot, of the edition
      // shown.
      if (feed !== "articles") feeds.add("promos");
    }
    // A custom item's page presents it with its collection's schema; `dataFeeds` adds what its
    // references point at.
    for (const key of collectionKeysOf(snapshot, page)) {
      feeds.add(`collection:${key}`);
      feeds.add("collections");
    }
  }
  return [...feeds].sort();
}

/**
 * The feeds of what a collection's root properties point at, but media: `x-odeon-ref`, alone or
 * in a list. A session is named by its title and leads where its first activity or headliner does.
 */
function collectionRefFeeds(schema: unknown): string[] {
  const feeds: Record<string, string[]> = {
    participant: ["participants"],
    activity: ["activities"],
    place: ["places"],
    session: ["sessions", "activities", "participants"],
  };
  const props = (schema as { properties?: Record<string, Record<string, unknown>> } | null)
    ?.properties;
  const out: string[] = [];
  for (const node of Object.values(props ?? {})) {
    const items = node.items as Record<string, unknown> | undefined;
    const target = node[REF_KEYWORD] ?? items?.[REF_KEYWORD];
    if (typeof target !== "string") continue;
    out.push(...(feeds[target] ?? (customFeedKey(target) === null ? [] : [target])));
  }
  return out;
}

/**
 * Feeds a path reads that only its data names, once `feeds` (`routeFeeds`) are synced: the custom
 * collections the map's features stand for, and `collections`, whose schemas name their
 * items; what the properties of a custom collection the path lists point at, whose
 * names its cards show; and `forms` when a promo opens a form. The caller syncs them too, then
 * renders.
 */
export function dataFeeds(feeds: readonly string[], data: SiteData): string[] {
  const more = new Set<string>();
  // The features of the edition shown, and of each other edition a block of the page names.
  for (const name of feeds) {
    const { feed, edition } = splitEditionFeed(name);
    if (feed !== "map-features") continue;
    const of = edition ? editionData(data, edition) : data;
    const targets = mapTargetFeeds(of?.list?.("map-features") ?? []);
    for (const f of targets) more.add(editionFeed(f, edition));
    if (targets.length) more.add("collections");
  }
  // A promo's link may open a form.
  if (feeds.includes("promos") && data.list?.("promos").some((p) => p.link?.kind === "form")) {
    more.add("forms");
  }
  if (feeds.includes("collections")) {
    for (const c of data.list?.("collections") ?? []) {
      if (!feeds.includes(`collection:${c.key}`)) continue;
      for (const f of collectionRefFeeds(c.jsonSchema)) more.add(f);
    }
  }
  return [...more].filter((f) => !feeds.includes(f));
}
