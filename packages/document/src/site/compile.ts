/**
 * `compileSite`: one layout snapshot from a site document and its pages (web) or
 * an app document and its controls (app), string overrides, the snapshot's `event`, a locale, a
 * capability set, a surface and a protocol. Pure: the same input always gives the same snapshot and
 * name. It imports no database and no Node code, so the server
 * runs it with the napi binding and the admin with the wasm one.
 *
 * Steps, in this order:
 *
 * 1. Surface: blocks whose type is not defined for the surface are left out.
 * 2. Flatten: the Rust core picks every translatable value through the locale's fallback chain.
 * 3. Capability compile: the Rust `compileLayout` with the catalog's fallback table (hide, unwrap).
 *    A block type an app's kill switch turns off counts as one the client lacks.
 * 4. The result is checked against the snapshot schema.
 */
import {
  APP_MEASUREMENT_DEFAULT,
  blockRegistry,
  capabilitySet,
  killedBlockTypes,
  capsHash,
  LAYOUT_SNAPSHOT_SCHEMA_VERSION,
  layoutSnapshotSchema,
  layoutSnapshotSchemaFor,
  PROTOCOL,
  queryEditions,
  Site,
  SITE_MEASUREMENT_DEFAULT,
  snapshotName,
  translatablePaths,
  type App,
  type AppControls,
  type BlockJson,
  type BlockRegistry,
  type LayoutSnapshot,
  type OverridesByLocale,
  type Page,
  type Proto,
  type SnapshotEdition,
  type SnapshotSeason,
  type SnapshotEvent,
  type StoredBlock,
  type Surface,
} from "@openodeon/schema";
import { ServiceError } from "../errors.ts";

/**
 * What `compileSite` needs of the Rust core: any binding has it (napi, wasm). Structured data
 * goes in and comes out as JSON strings.
 */
export interface SiteCore {
  localeChain(requested: string, defaultLocale: string): string[];
  pick(map: string, chain: string[]): string | null;
  /** `value` is any JSON value; `paths` are dot-separated, `*` for every element of a list. */
  flattenPaths(value: string, paths: string[], chain: string[]): string;
  /** `layout` holds `pages` and/or `screens`; `paths` is JSON `{ "<type>": ["path", ...] }`. */
  flattenBlocks(layout: string, paths: string, chain: string[]): string;
  /** `fallbacks` is JSON `{ "<type>": "<type>" | "unwrap" | null }`. Returns `{ layout, report }`. */
  compileLayout(layout: string, capabilities: string[], fallbacks: string): string;
}

/** A page to compile: the stored document, and whether it is outside the next publish. */
export type SitePageInput = Page & {
  /** Only in a draft preview: marks the page `draft: true` in the snapshot. */
  draft?: boolean;
};

/**
 * What a snapshot's `event` says beyond zone and dates, as the event and its current edition store
 * it: translatable, flattened to the snapshot's locale by `compileSite`.
 */
export interface EventTexts {
  /** The event's own name (the brand). */
  name?: Record<string, string>;
  /** What the event calls one activity and several ("Film", "Films"), both or neither. */
  activityName?: Record<string, string>;
  activityNamePlural?: Record<string, string>;
  /**
   * The event's other live editions, by id, with their names as stored. A snapshot lists those its
   * blocks name (`DataQuery.edition`) in `event.editions`.
   */
  editions?: Record<string, Omit<SnapshotEdition, "name"> & { name?: Record<string, string> }>;
  /** The event's live seasons, by id, with their names as stored: a snapshot lists them all. */
  seasons?: Record<string, Omit<SnapshotSeason, "name"> & { name?: Record<string, string> }>;
  /** The current edition's name (the year's). */
  editionName?: Record<string, string>;
}

/**
 * `event` with the event's name, what it calls its activities and the edition's name, for
 * `chain`.
 */
function eventWithTexts(
  event: SnapshotEvent,
  texts: EventTexts | undefined,
  chain: readonly string[],
): SnapshotEvent {
  if (!texts) return event;
  const first = <T>(map: Record<string, T> | undefined) =>
    chain.map((l) => map?.[l]).find((v) => v !== undefined);
  const name = first(texts.name);
  const activityName = first(texts.activityName);
  const activityNamePlural = first(texts.activityNamePlural);
  const editionName = first(texts.editionName);
  return {
    ...event,
    ...(name ? { name } : {}),
    ...(activityName && activityNamePlural ? { activityName, activityNamePlural } : {}),
    ...(editionName ? { editionName } : {}),
  };
}

export interface CompileSiteInput {
  /** A snapshot is for one surface: `web` holds the site and its pages, `app` holds screens. */
  surface: Surface;
  locale: string;
  /** Block types the client renders. */
  caps: readonly string[];
  proto: Proto;
  event: SnapshotEvent;
  /** The event's name and the current edition's name, which `event` carries flattened. */
  texts?: EventTexts;
  /** The site document and its pages, in order. A web snapshot needs them. */
  site?: {
    /** The published version, or the number the next publish would get in a draft preview. */
    version: number;
    doc: Site;
    pages: SitePageInput[];
  };
  /** The app document of an app snapshot, and its published version (none: the default one). */
  app?: { version?: number; doc: App };
  /**
   * The event's published website, for an app snapshot's `siteUrl` and `pageUrls`: its base
   * address (`https://host`, no trailing slash), home page and the pages of its live version.
   */
  siteLinks?: SiteLinks;
  /** Where the pages of the event's forms are, for an app snapshot's `formsUrl`. */
  formPages?: FormPagesAddress;
  /**
   * Where the event's checkout is and the currency it sells in while it sells tickets, for an app
   * snapshot's `ticketsUrl` and `ticketsCurrency`.
   */
  ticketSales?: TicketSalesAddress;
  /** The app link to the app's home, for a draft app snapshot's `appLinkUrl`. */
  appLinkUrl?: string;
  /**
   * An app's kill switches, maintenance mode and question at launch. The build numbers come
   * resolved, below.
   */
  controls?: Pick<AppControls, "killSwitches" | "maintenance"> &
    Partial<Pick<AppControls, "notificationsAtLaunch">>;
  /** Organizer overrides of the surface's catalog (`site` or `app`), per locale. */
  strings?: OverridesByLocale;
  /** Builds below this get a forced update screen; 0 means none. */
  minSupportedBuild?: number;
  /** Builds below this get an update prompt; 0 means none. */
  recommendedBuild?: number;
  /** The install's logo.dev publishable key, which the snapshot carries. */
  logoDevToken?: string;
}

/** What an app snapshot needs of the live site version to address its pages. */
export interface SiteLinks {
  base: string;
  homePageId: string;
  pages: readonly { id: string; slug: Record<string, string> }[];
}

/**
 * Where the pages of an event's forms are (`formPagesAddress`): a form's page in a locale is
 * `{before}{/locale}{after}/{key}`, the locale's prefix left out for the event's default locale.
 */
export interface FormPagesAddress {
  before: string;
  after: string;
}

/** An event's checkout while it sells tickets (`ticketPagesAddress`), and its currency. */
export interface TicketSalesAddress {
  pages: FormPagesAddress;
  currency: string;
  /**
   * openodeon Go's draft: the checkout is the edition's test checkout, with this key, and these
   * sessions sell in it whether or not sales are open.
   */
  test?: { key: string; sessions: string[] };
}

/**
 * The address under which the forms' pages are in a locale the website serves, without a trailing
 * slash: a form's page is `{formsUrlOf}/{key}`. `locale` is null for the event's default locale,
 * which has no prefix.
 */
export function formsUrlOf(address: FormPagesAddress, locale: string | null): string {
  return `${address.before}${locale ? `/${locale}` : ""}${address.after}`;
}

export interface BuiltSnapshot {
  name: string;
  snapshot: LayoutSnapshot;
}

/**
 * What `compileLayout` does with a block type a client lacks: null to leave the block out, or
 * `"unwrap"` to put its children in its place (a block type always holds `@`, so the word cannot
 * be one). Built from the block catalog that codegen also emits, so the server and the apps'
 * generated tables agree.
 */
export function fallbackTable(
  registry: BlockRegistry = blockRegistry,
): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const d of registry.all()) out[d.type] = d.fallback === "unwrap" ? "unwrap" : null;
  return out;
}

/**
 * The overrides that apply to `locale`: its own and those of its prefixes (`fr` for `fr-CA`), the
 * most specific last. Overrides never fall back to another language.
 */
export function localeStrings(
  overrides: OverridesByLocale | undefined,
  locale: string,
): Record<string, string> {
  const out: Record<string, string> = {};
  if (!overrides) return out;
  const parts = locale.split("-");
  for (let n = 1; n <= parts.length; n++) {
    const prefix = parts.slice(0, n).join("-").toLowerCase();
    for (const [tag, messages] of Object.entries(overrides)) {
      if (tag.toLowerCase() === prefix) Object.assign(out, messages);
    }
  }
  return out;
}

const defined = <T extends Record<string, unknown>>(o: T): T =>
  Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

const SITE_PATHS = translatablePaths(Site.schema);
const PAGE_PATHS = ["slug", "title", "seoTitle", "seoDescription"];

interface FlatSite {
  title?: string;
  homePageId?: string;
  logoId?: string;
  iconId?: string;
  seoTitle?: string;
  seoDescription?: string;
  seoImageId?: string;
  theme: unknown;
  design: unknown;
  navigation: unknown;
  footer: unknown;
  headerButton?: unknown;
  redirects: unknown;
  detailPages: unknown;
  trackers?: unknown[];
  consentText?: string;
  privacyLink?: unknown;
  measurement?: boolean;
}

interface FlatPage {
  id: string;
  slug?: string;
  title?: string;
  seoTitle?: string;
  seoDescription?: string;
  seoImageId?: string;
  noindex?: boolean;
}

export function compileSite(
  core: SiteCore,
  input: CompileSiteInput,
  registry: BlockRegistry = blockRegistry,
): BuiltSnapshot {
  const caps = capabilitySet([...input.caps]);
  const { surface, locale } = input;
  const killSwitches = surface === "app" ? [...(input.controls?.killSwitches ?? [])].sort() : [];
  const killed = new Set(killedBlockTypes(killSwitches));
  const rendered = caps.filter((t) => !killed.has(t));
  const chain = core.localeChain(locale, input.event.defaultLocale);
  const event = eventWithTexts(input.event, input.texts, chain);
  const wider = [...chain, ...event.enabledLocales.filter((l) => !chain.includes(l))];

  // 1: keep the blocks of this surface.
  const onSurface = (block: StoredBlock): StoredBlock[] => {
    const def = registry.get(block.type);
    if (!def?.surfaces.includes(surface)) return [];
    const { children, ...rest } = block;
    return [{ ...rest, ...(children ? { children: children.flatMap(onSurface) } : {}) }];
  };
  const prepare = (blocks: readonly StoredBlock[] | undefined) => (blocks ?? []).flatMap(onSurface);

  const pagesIn = surface === "web" ? (input.site?.pages ?? []) : [];
  const screensIn = surface === "app" ? (input.app?.doc.screens ?? []) : [];
  const stored = {
    pages: pagesIn.map((p) => ({ blocks: prepare(p.blocks as StoredBlock[] | undefined) })),
    screens: screensIn.map((s) => ({ blocks: prepare(s.blocks) })),
  };

  // 2: flatten to the locale.
  const paths = Object.fromEntries(registry.all().map((d) => [d.type, d.translatable]));
  const flat = JSON.parse(
    core.flattenBlocks(JSON.stringify(stored), JSON.stringify(paths), chain),
  ) as Record<"pages" | "screens", { blocks: BlockJson[] }[]>;

  // 3: fall back or drop for the capability set.
  const compiled = (
    JSON.parse(
      core.compileLayout(JSON.stringify(flat), rendered, JSON.stringify(fallbackTable(registry))),
    ) as { layout: typeof flat }
  ).layout;

  // A fallback changes a block's type; a variant only means something for the type it was set on.
  const variants = ({ variant, children, ...b }: BlockJson): BlockJson => ({
    ...b,
    ...(variant !== undefined && registry.get(b.type)?.variants.includes(variant)
      ? { variant }
      : {}),
    ...(children ? { children: children.map(variants) } : {}),
  });
  const blocksOf = (entry: { blocks: BlockJson[] } | undefined) =>
    (entry?.blocks ?? []).map(variants);

  // The other editions the blocks left read, by id in order: what their queries are resolved with.
  const named = queryEditions([...compiled.pages, ...compiled.screens].flatMap((e) => e.blocks));
  const editions: Record<string, SnapshotEdition> = {};
  for (const id of [...named].sort()) {
    const edition = input.texts?.editions?.[id];
    if (!edition || id === event.editionId) continue;
    const { name: names, ...rest } = edition;
    const name = chain.map((l) => names?.[l]).find((v) => v !== undefined);
    editions[id] = { ...rest, ...(name ? { name } : {}) };
  }

  const seasons: Record<string, SnapshotSeason> = {};
  for (const [id, season] of Object.entries(input.texts?.seasons ?? {})) {
    const { name: names, ...rest } = season;
    const name = chain.map((l) => names?.[l]).find((v) => v !== undefined);
    seasons[id] = { ...(name ? { name } : {}), ...rest };
  }

  const common = {
    proto: PROTOCOL.current,
    schemaVersion: LAYOUT_SNAPSHOT_SCHEMA_VERSION,
    locale,
    capsHash: capsHash(caps),
    minSupportedBuild: input.minSupportedBuild ?? 0,
    recommendedBuild: input.recommendedBuild ?? 0,
    ...(input.logoDevToken ? { logoDevToken: input.logoDevToken } : {}),
    event: {
      ...event,
      ...(Object.keys(editions).length ? { editions } : {}),
      ...(Object.keys(seasons).length ? { seasons } : {}),
    },
    strings: localeStrings(input.strings, locale),
  };
  const pick = (map: unknown, locales: string[]) =>
    map === undefined ? undefined : (core.pick(JSON.stringify(map), locales) ?? undefined);
  /** A required text through the chain, else through the event's other locales. */
  const textOf = (map: Record<string, string>) => pick(map, chain) ?? pick(map, wider)!;
  /** A page's slug in locale `l`: through `l`'s chain, else the event's other locales. */
  const slugIn = (slug: unknown, l: string) => {
    const own = core.localeChain(l, event.defaultLocale);
    return (
      pick(slug, own) ??
      pick(slug, [...own, ...event.enabledLocales.filter((x) => !own.includes(x))])
    );
  };
  /**
   * The site's home page in the snapshot's locale and every page's address there: the
   * default locale at the root, another under `/<locale>`, the home page with a trailing slash.
   * The site serves enabled locales only: a snapshot of another tag uses its chain's first one.
   */
  /** The locale the site serves the snapshot's in: an enabled one, the chain's first. */
  const served = chain.find((l) => event.enabledLocales.includes(l)) ?? event.defaultLocale;
  const siteAddresses = (links: SiteLinks) => {
    const prefix = served === event.defaultLocale ? "" : `/${served}`;
    const siteUrl = `${links.base}${prefix}/`;
    const pageUrls: Record<string, string> = {};
    for (const p of links.pages) {
      const slug = p.id === links.homePageId ? "" : slugIn(p.slug, served);
      if (slug !== undefined) pageUrls[p.id] = slug ? `${links.base}${prefix}/${slug}` : siteUrl;
    }
    return { siteUrl, pageUrls };
  };

  let draft: unknown;
  if (surface === "app") {
    const app = input.app;
    if (!app) throw new ServiceError("app_not_found", 404);
    const { doc } = app;
    const titles = new Map(doc.screens.map((s) => [s.id, textOf(s.title)]));
    const tab = (t: App["tabs"][number]) => ({
      id: t.id,
      screenId: t.screenId,
      label: (t.label && pick(t.label, chain)) ?? titles.get(t.screenId)!,
      icon: t.icon,
    });
    const maintenance = input.controls?.maintenance;
    draft = {
      ...common,
      event: {
        ...common.event,
        ...(input.siteLinks ? siteAddresses(input.siteLinks) : {}),
        // The forms' pages are served like the site's: the default locale without a prefix.
        ...(input.formPages
          ? {
              formsUrl: formsUrlOf(input.formPages, served === event.defaultLocale ? null : served),
            }
          : {}),
        // So is the checkout, while the event sells tickets.
        ...(input.ticketSales
          ? {
              ticketsUrl:
                formsUrlOf(
                  input.ticketSales.pages,
                  served === event.defaultLocale ? null : served,
                ) + (input.ticketSales.test ? `?test=${input.ticketSales.test.key}` : ""),
              ticketsCurrency: input.ticketSales.currency,
              ...(input.ticketSales.test
                ? {
                    ticketsTest: true,
                    ...(input.ticketSales.test.sessions.length
                      ? { ticketsTestSessions: input.ticketSales.test.sessions }
                      : {}),
                  }
                : {}),
            }
          : {}),
        ...(input.appLinkUrl ? { appLinkUrl: input.appLinkUrl } : {}),
      },
      ...(maintenance?.enabled
        ? { maintenance: { message: pick(maintenance.message, chain) ?? "" } }
        : {}),
      killSwitches,
      screens: screensIn.map((s, i) => ({
        id: s.id,
        title: titles.get(s.id)!,
        blocks: blocksOf(compiled.screens[i]),
      })),
      app: defined({
        version: app.version,
        name: doc.name && pick(doc.name, chain),
        iconId: doc.iconId,
        // The launch screen, unless the document turns it off.
        ...(doc.splashEnabled === false
          ? {}
          : { splashId: doc.splashId, splashColor: doc.splashColor }),
        homeScreenId: doc.homeScreenId,
        navigation: { tabs: doc.tabs.map(tab), more: doc.more.map(tab) },
        theme: doc.theme,
        measurement: doc.measurement ?? APP_MEASUREMENT_DEFAULT,
        notificationsAtLaunch:
          input.controls?.notificationsAtLaunch === "off"
            ? undefined
            : input.controls?.notificationsAtLaunch,
      }),
    };
  } else {
    const site = input.site;
    if (!site) throw new ServiceError("site_not_found", 404);
    const flatSite = JSON.parse(
      core.flattenPaths(JSON.stringify(site.doc), SITE_PATHS, chain),
    ) as FlatSite;
    const flatPages = JSON.parse(
      core.flattenPaths(
        JSON.stringify(pagesIn.map(({ blocks: _blocks, ...p }) => p)),
        PAGE_PATHS.map((p) => `*.${p}`),
        chain,
      ),
    ) as FlatPage[];
    const homePageId = site.doc.homePageId;
    if (!homePageId || !pagesIn.some((p) => p.id === homePageId)) {
      throw new ServiceError("home_page_missing", 422);
    }
    draft = {
      ...common,
      screens: [],
      site: defined({
        version: site.version,
        // A required text no locale of the chain holds comes from the event's other locales.
        title: flatSite.title ?? pick(site.doc.title, wider),
        homePageId,
        logoId: flatSite.logoId,
        iconId: flatSite.iconId,
        seo: defined({
          title: flatSite.seoTitle,
          description: flatSite.seoDescription,
          imageId: flatSite.seoImageId,
        }),
        headerButton: flatSite.headerButton,
        design: flatSite.design,
        redirects: flatSite.redirects,
        detailPages: flatSite.detailPages,
        trackers: flatSite.trackers?.length ? flatSite.trackers : undefined,
        consentText: flatSite.consentText,
        privacyLink: flatSite.privacyLink,
        measurement: flatSite.measurement ?? SITE_MEASUREMENT_DEFAULT,
      }),
      navigation: { header: flatSite.navigation, footer: flatSite.footer },
      theme: flatSite.theme,
      pages: pagesIn.map((p, i) => {
        const f = flatPages[i]!;
        const slugs: Record<string, string> = {};
        for (const l of event.enabledLocales) {
          const slug = slugIn(p.slug, l);
          if (slug !== undefined) slugs[l] = slug;
        }
        return defined({
          id: p.id,
          slug: f.slug ?? pick(p.slug, wider),
          slugs,
          title: f.title ?? pick(p.title, wider),
          seo: defined({
            title: f.seoTitle,
            description: f.seoDescription,
            imageId: f.seoImageId,
          }),
          noindex: f.noindex,
          draft: p.draft ? true : undefined,
          blocks: blocksOf(compiled.pages[i]),
        });
      }),
    };
  }

  // 4: the strict schema.
  const schema =
    registry === blockRegistry ? layoutSnapshotSchema : layoutSnapshotSchemaFor(registry);
  const snapshot = schema.parse(draft) as LayoutSnapshot;
  return { name: snapshotName(snapshot), snapshot };
}
