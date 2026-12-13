/**
 * The preview engine: the draft documents, compiled in the browser with the wasm core,
 * over the published feeds, rendered by the site's own renderer into one HTML document.
 *
 *   previewInput(draft, page shown whole) → compileSite(core) → routeFeeds → collections
 *     → createSiteData → renderSite(frames: "placeholder") → HTML
 *
 * A `compileSite` failure throws `CompileFailure`. The pane then renders the snapshot of
 * `site.preview` with `renderSnapshot`, over the same collections.
 */
import {
  compileSite,
  previewInput,
  ServiceError,
  type PreviewEdition,
  type PreviewEvent,
  type PreviewSeason,
  type PreviewPage,
  type PreviewSite,
} from "@openodeon/document";
import {
  createSiteData,
  editionFeed,
  type SiteData,
  dataFeeds,
  isMoment,
  renderFormPreview,
  renderSite,
  routeFeeds,
  type FormItem,
  type FormPreviewInput,
  type RenderError,
  type RenderResult,
  type WebSnapshot,
} from "@openodeon/renderer-web";
import type {
  AppBarItem,
  AppMorePromo,
  AppScreenLayout,
  AppTokens,
  ThemeFontFiles,
} from "@openodeon/renderer-web/app";
import {
  Form,
  translatablePaths,
  type DataQuery,
  type LayoutSnapshot,
  type Moment,
  type OverridesByLocale,
} from "@openodeon/schema";
import type { PageDoc, SiteDoc } from "../../site/draft/edits.ts";
import type { AppCompileInput } from "./app.ts";
import type { PreviewCore } from "./core.ts";
import { FeedCollections, type FeedFetch } from "./feeds.ts";
import { loadSiteCatalogs, siteTranslator } from "./translator.ts";

/** The names of the renderer's client files in the admin (`virtual:odeon-site-assets`). */
export interface SiteAssetNames {
  base: string;
  css: string;
  fonts: Record<string, string>;
  /** The map module. Absent: maps are not drawn, their lists stand alone. */
  map?: string;
}

/** Where the admin's server serves media: the same path as `/_/media` on the site. */
export const MEDIA_PREFIX = "/v1/media-files";

export interface EngineOptions {
  core: PreviewCore;
  event: PreviewEvent;
  edition: PreviewEdition;
  /** The event's live editions: a block's query may name another one than `edition`. */
  editions?: readonly PreviewEdition[];
  assets: SiteAssetNames;
  fetchFeed?: FeedFetch;
  /** Block types to compile for. Default: every type this bundle knows. */
  caps?: readonly string[];
}

/** What the editor holds: the site document, its pages, the string overrides. */
export interface EngineDocuments {
  site: SiteDoc;
  pages: readonly PageDoc[];
  strings: OverridesByLocale;
}

export type MomentChoice = Moment | "auto";

export interface RenderRequest {
  docs: EngineDocuments;
  /** The page compiled whole, and shown unless `path` names another of its paths. */
  pageId: string;
  locale: string;
  moment: MomentChoice;
  now: Date;
  /** A path of the site after the locale prefix (a detail page): defaults to the page's own. */
  path?: string;
  query?: string;
}

export interface RenderTimings {
  compile: number;
  feeds: number;
  render: number;
  total: number;
}

export interface RenderOutcome {
  html: string;
  status: RenderResult["status"];
  kind: RenderResult["kind"];
  /** The page rendered, or the page a detail page lives under. */
  pageId?: string;
  path: string;
  moment: Moment;
  /** Blocks that threw and rendered nothing. */
  errors: RenderError[];
  snapshot: WebSnapshot;
  /** `draft`: compiled here; `server`: the snapshot of `site.preview`. */
  source: "draft" | "server";
  timings: RenderTimings;
}

export interface AppRenderRequest extends AppCompileInput {
  /** The screen shown. */
  screenId: string;
  moment: MomentChoice;
  now: Date;
  /** What was picked on the screen in the phone: a schedule's day, its view. */
  query?: string;
  /** What the phone's bars cover of the screen, in points (`AppRenderInput.insets`). */
  insets?: { top: number; bottom: number };
}

export interface AppRenderOutcome {
  html: string;
  moment: Moment;
  /** Blocks that threw and rendered nothing. */
  errors: RenderError[];
  /** How the app draws the screen: its blocks, one block as the screen, or the empty state. */
  layout: AppScreenLayout;
  /** The screen opens on a hero under the bar: the app centres the title over it. */
  heroFirst: boolean;
  /** The buttons the screen has in the title bar besides the app's own: a schedule's. */
  bar: AppBarItem[];
  /** The theme as the app draws it: the palette, the radius, the spacing scale. */
  tokens: AppTokens;
  /** The theme's own font files that can be drawn, with their addresses. */
  fontFiles: ThemeFontFiles;
  /** The app snapshot compiled for the locale: its screens, tabs and theme as a phone gets them. */
  app: LayoutSnapshot;
  /** The screen shown, as the snapshot holds it; null when the draft has no such screen. */
  screen: LayoutSnapshot["screens"][number] | null;
  /** The promo the More list shows above its first row, while the app has a More tab. */
  morePromo: AppMorePromo | null;
  timings: RenderTimings;
}

/** The translatable values of a form: its own texts, and the labels inside `fields`. */
const FORM_PATHS = translatablePaths(Form.schema);
const FORM_LABEL_PATHS = FORM_PATHS.filter((p) => p.includes("."));

/** A form drawn in a state its editor names, over the look of a snapshot the editor read. */
export interface FormRenderRequest extends Pick<
  FormPreviewInput,
  "surface" | "variant" | "state" | "errors" | "scheme" | "app" | "open"
> {
  /** The form as its editor holds it, saved or not: its texts as `{ locale: text }` maps. */
  form: Record<string, unknown>;
  /** The event's live web snapshot of `locale`, or its app snapshot: the look and the event. */
  snapshot: LayoutSnapshot;
  locale: string;
  /** What stands for the label of an element that has none in any language yet. */
  untitled: string;
  now: Date;
}

/** `compileSite` refused the draft; `code` is its error code (`home_page_missing`, ...). */
export class CompileFailure extends Error {
  override readonly name = "CompileFailure";
  readonly code: string;
  constructor(code: string, cause: unknown) {
    super(`compileSite: ${code}`, { cause });
    this.code = code;
  }
}

/** The path of a page in a snapshot: `/` for the home page, else `/{slug}`. */
export function pagePath(snapshot: WebSnapshot, pageId: string): string {
  if (snapshot.site?.homePageId === pageId) return "/";
  const page = snapshot.pages?.find((p) => p.id === pageId);
  return page?.slug ? `/${page.slug}` : "/";
}

/** A whole number from 0 to 2^32 - 1, never from the clock. */
const randomSeed = () => crypto.getRandomValues(new Uint32Array(1))[0]!;

const ms = () => (typeof performance === "undefined" ? Date.now() : performance.now());

/** The feed a query reads, as the renderer's `blockFeeds` names it: `collection:<key>` for `custom`. */
export function queryFeed(q: Pick<DataQuery, "source" | "collection">): string | null {
  if (q.source !== "custom") return q.source;
  return q.collection ? `collection:${q.collection}` : null;
}

export class PreviewEngine {
  readonly feeds: FeedCollections;
  private readonly o: EngineOptions;
  private editions: readonly PreviewEdition[];
  private seasons: readonly PreviewSeason[] = [];
  /**
   * The seed promos are drawn with: kept from one render to the next, so a banner stays while the
   * editor works.
   */
  private readonly promoSeed = randomSeed();

  constructor(options: EngineOptions) {
    this.o = options;
    this.editions = options.editions ?? [];
    this.feeds = new FeedCollections(options.core, options.edition.id, options.fetchFeed);
  }

  /** The core's draw with the preview's seed, for both renderers. */
  private get promos() {
    return { draw: this.o.core.drawPromos.bind(this.o.core), seed: this.promoSeed };
  }

  /** The event's editions as they are now: one made since the engine loaded can be named too. */
  setEditions(editions: readonly PreviewEdition[]): void {
    this.editions = editions;
  }

  /** The event's seasons as they are now: what a query's `seasonId` is resolved with. */
  setSeasons(seasons: readonly PreviewSeason[]): void {
    this.seasons = seasons;
  }

  private get locales() {
    return [this.o.event.locales.defaultLocale, ...this.o.event.locales.enabledLocales];
  }

  /** Loads the site's strings of the event's locales. The apps' load with the app renderer. */
  async prepare(): Promise<void> {
    await loadSiteCatalogs(this.locales);
  }

  /** The draft as the web snapshot of a locale, the page shown whole and the others without blocks. */
  compile(req: Pick<RenderRequest, "docs" | "pageId" | "locale" | "now">): WebSnapshot {
    try {
      const input = previewInput({
        site: req.docs.site as unknown as PreviewSite,
        pages: req.docs.pages as unknown as PreviewPage[],
        strings: req.docs.strings,
        event: this.o.event,
        edition: this.o.edition,
        editions: this.editions,
        seasons: this.seasons,
        locale: req.locale,
        now: req.now.toISOString(),
        page: req.pageId,
        ...(this.o.caps ? { caps: this.o.caps } : {}),
      });
      return compileSite(this.o.core, input).snapshot as WebSnapshot;
    } catch (error) {
      throw new CompileFailure(error instanceof ServiceError ? error.code : "internal", error);
    }
  }

  /** The moment shown: the one chosen, or where the edition is at `now`. A venue is always open. */
  momentAt(snapshot: LayoutSnapshot, choice: MomentChoice, now: Date): Moment {
    if (snapshot.event.perpetual) return "open";
    if (choice !== "auto") return choice;
    const m = (
      JSON.parse(this.o.core.moment(JSON.stringify(snapshot.event), now.toISOString())) as {
        moment: string;
      }
    ).moment;
    return isMoment(m) ? m : "during";
  }

  /**
   * The data of a locale over the collections, once `feeds` and the feeds only the data names
   * (the custom collections a map's features stand for) are read.
   */
  private async dataOf(
    snapshot: LayoutSnapshot,
    locale: string,
    now: Date,
    feeds: string[],
  ): Promise<SiteData> {
    if (!this.feeds.has(locale, feeds)) await this.feeds.ensure(locale, feeds);
    const listed = snapshot.event.editions ?? {};
    /** The data of the edition shown, or of another one the snapshot lists, in its own zone. */
    const make = (edition?: string): SiteData => {
      const zone = edition ? listed[edition]! : snapshot.event;
      const context = JSON.stringify({
        now: now.toISOString(),
        timeZone: zone.timeZone,
        dayStartsAt: zone.dayStartsAt,
        ...(snapshot.event.seasons ? { seasons: snapshot.event.seasons } : {}),
      });
      return createSiteData({
        query: (q: DataQuery) => {
          const feed = queryFeed(q);
          const c = feed ? this.feeds.collection(locale, editionFeed(feed, edition)) : undefined;
          return c ? (JSON.parse(c.resolve(JSON.stringify(q), context)) as unknown[]) : [];
        },
        // `undefined` falls back to the query, for every feed but those no query reads.
        items: (feed) =>
          (feed === "forms" ||
          feed === "maps" ||
          feed === "map-features" ||
          feed === "collections" ||
          feed === "promos" ||
          feed === "activity-types"
            ? this.feeds.items(locale, editionFeed(feed, edition))
            : undefined) as unknown[],
        ...(edition ? {} : { edition: (id: string) => (listed[id] ? make(id) : undefined) }),
      });
    };
    const data = make();
    const more = dataFeeds(feeds, data);
    if (!more.length) return data;
    const all = [...feeds, ...more];
    if (!this.feeds.has(locale, all)) await this.feeds.ensure(locale, all);
    return make();
  }

  /** Where the renderers point at files: media on the API, the client's assets, the map's files. */
  private get urls() {
    return {
      media: MEDIA_PREFIX,
      assets: this.o.assets.base,
      // The API's paths of the map's files, on this origin. Each map's style is built
      // here, in the draft theme's colours.
      map: { style: "/v1/map-styles/{name}", tiles: "/v1/map-tiles/", local: true },
    };
  }

  /**
   * One screen of the app draft: the app snapshot of the locale, the screen drawn by the
   * app screen renderer, with the apps' own strings. A `compileSite` failure throws
   * `CompileFailure`.
   */
  async renderApp(req: AppRenderRequest): Promise<AppRenderOutcome> {
    const {
      appMorePromo,
      appScreenFeeds,
      appTokens,
      appTranslator,
      compileApp,
      themeFontFiles,
      loadAppCatalogs,
      renderAppScreen,
    } = await import("./app-render.ts");
    await loadAppCatalogs(this.locales);
    const start = ms();
    let snapshot: LayoutSnapshot;
    try {
      snapshot = compileApp(
        this.o.core,
        this.o.event,
        this.o.edition,
        req,
        this.editions,
        this.seasons,
      );
    } catch (error) {
      throw new CompileFailure(error instanceof ServiceError ? error.code : "internal", error);
    }
    const compiled = ms();
    const screen = snapshot.screens.find((s) => s.id === req.screenId) ?? null;
    // The More list, which the phone draws around the frame, has a promo slot of its own.
    const more = (snapshot.app?.navigation.more.length ?? 0) > 0;
    const feeds = appScreenFeeds(snapshot, req.screenId);
    const data = await this.dataOf(
      snapshot,
      req.locale,
      req.now,
      more ? [...new Set([...feeds, "media", "promos"])] : feeds,
    );
    const renderStart = ms();
    const moment = this.momentAt(snapshot, req.moment, req.now);
    const result = renderAppScreen({
      snapshot,
      screenId: req.screenId,
      data,
      now: req.now,
      moment,
      ...(req.query ? { query: req.query } : {}),
      ...(req.insets ? { insets: req.insets } : {}),
      urls: this.urls,
      assets: {
        fonts: this.o.assets.fonts,
        ...(this.o.assets.map ? { map: this.o.assets.map } : {}),
      },
      frames: "placeholder",
      t: appTranslator(req.locale, snapshot.strings).t,
      promos: this.promos,
    });
    // The theme's own font files, which the phone's bars draw with as the screen does.
    const fontFiles = themeFontFiles(snapshot.app!.theme, { data, urls: this.urls });
    const morePromo = more
      ? appMorePromo({
          data,
          now: req.now,
          urls: this.urls,
          promos: this.promos,
          onError: (error) => result.errors.push({ blockType: "promo@1", error }),
        })
      : null;
    const end = ms();
    return {
      html: result.html,
      moment,
      errors: result.errors,
      layout: result.layout,
      heroFirst: result.heroFirst,
      bar: result.bar,
      tokens: appTokens(snapshot.app!.theme, fontFiles),
      fontFiles,
      app: snapshot,
      screen,
      morePromo,
      timings: {
        compile: compiled - start,
        feeds: renderStart - compiled,
        render: end - renderStart,
        total: end - start,
      },
    };
  }

  /**
   * A form's draft as a locale's visitor gets it, the way the `forms` feed flattens one: each
   * text in the locale, else the default one; a label, which is required, in any enabled locale
   * before it falls back to `untitled` (a choice's to its stored value).
   */
  flattenForm(form: Record<string, unknown>, locale: string, untitled: string): FormItem {
    const { defaultLocale, enabledLocales } = this.o.event.locales;
    const chain = this.o.core.localeChain(locale, defaultLocale);
    const wider = [...chain, ...enabledLocales.filter((l) => !chain.includes(l))];
    const labels = this.o.core.flattenPaths(JSON.stringify(form), FORM_LABEL_PATHS, wider);
    const flat = JSON.parse(this.o.core.flattenPaths(labels, FORM_PATHS, chain)) as FormItem;
    type Labelled = { value?: string; label?: string; options?: Labelled[] };
    for (const f of (flat.fields ?? []) as Labelled[]) {
      f.label ??= untitled;
      for (const o of f.options ?? []) o.label ??= o.value || untitled;
    }
    return flat;
  }

  /**
   * A form on its own page, or as a block of a page, in the state asked for: the renderer's
   * `renderFormPreview` over the snapshot's look, with the logo from the published `media` feed
   * and the site's strings.
   */
  async renderForm(req: FormRenderRequest): Promise<{ html: string }> {
    const { form, snapshot, locale, untitled, now, ...shown } = req;
    const data = await this.dataOf(snapshot, locale, now, ["media"]);
    return renderFormPreview({
      ...shown,
      form: this.flattenForm(form, locale, untitled),
      snapshot,
      data,
      now,
      urls: this.urls,
      assets: { css: this.o.assets.css, fonts: this.o.assets.fonts },
      // An app snapshot's strings are the app catalog's overrides: the site's catalog alone.
      t: siteTranslator(locale, snapshot.site ? snapshot.strings : {}).t,
    });
  }

  async render(req: RenderRequest): Promise<RenderOutcome> {
    const start = ms();
    const snapshot = this.compile(req);
    const compiled = ms();
    return this.renderSnapshot(snapshot, req, "draft", compiled - start, start);
  }

  /** Renders a snapshot compiled elsewhere (`site.preview`), over the same collections. */
  async renderSnapshot(
    snapshot: WebSnapshot,
    req: Omit<RenderRequest, "docs">,
    source: "draft" | "server" = "server",
    compileMs = 0,
    start = ms(),
  ): Promise<RenderOutcome> {
    const { locale, now } = req;
    let path = req.path ?? pagePath(snapshot, req.pageId);
    const feedsStart = ms();
    const data = await this.dataOf(snapshot, locale, now, routeFeeds(snapshot, path));
    const renderStart = ms();
    const moment = this.momentAt(snapshot, req.moment, now);
    const feedsMs = renderStart - feedsStart;
    const errors: RenderError[] = [];
    const once = (p: string) =>
      renderSite({
        snapshot,
        data,
        path: p,
        ...(req.query ? { query: req.query } : {}),
        now,
        moment,
        origin: "",
        urls: this.urls,
        assets: {
          css: this.o.assets.css,
          fonts: this.o.assets.fonts,
          ...(this.o.assets.map ? { map: this.o.assets.map } : {}),
        },
        frames: "placeholder",
        t: siteTranslator(locale, snapshot.strings).t,
        translate: (l) => siteTranslator(l).t,
        promos: this.promos,
        onError: (e) => errors.push(e),
      });
    let result = once(path);
    // A slug spelled another way: show where it leads, once.
    if (result.status === 301 && result.location?.startsWith("/")) {
      const to = new URL(result.location, "http://x");
      path = to.pathname;
      const prefix = `/${locale}`;
      if (locale !== snapshot.event.defaultLocale && path.startsWith(`${prefix}/`))
        path = path.slice(prefix.length);
      result = once(path);
    }
    const end = ms();
    return {
      html: result.html,
      status: result.status,
      kind: result.kind,
      ...(result.pageId ? { pageId: result.pageId } : {}),
      path,
      moment,
      errors,
      snapshot,
      source,
      timings: {
        compile: compileMs,
        feeds: feedsMs,
        render: end - renderStart,
        total: end - start,
      },
    };
  }

  /**
   * How many items a query gives now in a locale, over the published feeds, its `limit` applied:
   * the query widget's live count. Reads the feed when the locale does not hold it yet.
   */
  async count(locale: string, query: DataQuery, now: Date = new Date()): Promise<number> {
    const source = queryFeed(query);
    if (!source) return 0;
    // Over the feed of the edition the query names, in that edition's zone.
    const other =
      query.edition && query.edition !== this.o.edition.id
        ? this.editions.find((e) => e.id === query.edition)
        : undefined;
    if (query.edition && query.edition !== this.o.edition.id && !other) return 0;
    const of = other ?? this.o.edition;
    const feed = editionFeed(source, other?.id);
    if (!this.feeds.has(locale, [feed])) await this.feeds.ensure(locale, [feed]);
    const c = this.feeds.collection(locale, feed);
    if (!c) return 0;
    const context = JSON.stringify({
      now: now.toISOString(),
      timeZone: of.timeZone,
      ...(of.dayStartsAt ? { dayStartsAt: of.dayStartsAt } : {}),
      ...(this.seasons.length
        ? { seasons: Object.fromEntries(this.seasons.map((s) => [s.id, s])) }
        : {}),
    });
    return (JSON.parse(c.resolve(JSON.stringify(query), context)) as unknown[]).length;
  }

  dispose(): void {
    this.feeds.dispose();
  }
}
