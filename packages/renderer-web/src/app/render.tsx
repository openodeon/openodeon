/**
 * `renderAppScreen`: one screen of an app snapshot as an HTML document, drawn the way the iPhone
 * app draws it (`ScreenView`, `apps/ios/Sources/Navigation/AppShellView.swift`), for the admin's
 * phone frame. It is not the app: the shells draw natively, and this follows their layout by
 * hand. Pure, like `renderSite`: the snapshot, the data, the clock, the strings and every URL
 * prefix are inputs.
 *
 * The document holds the screen's content only. The bars over it (status, title, tabs) are the
 * frame's, which reads `layout` and `heroFirst` to draw them as the app would, and says how much
 * of the screen they cover (`insets`): the content scrolls under them, as in the app.
 */
import type { BlockJson, LayoutSnapshot, Moment } from "@openodeon/schema";
import { raw } from "hono/html";
import type { Translate } from "../context.ts";
import { blockEdition, editionFeed } from "../editions.ts";
import { holdsFormLink } from "../links.ts";
import { flatBlocks, showsAt } from "../query.ts";
import { eventTimeFormat } from "../time.ts";
import type { RenderAssets, RenderError, RenderUrls, SiteData } from "../types.ts";
import { drawPagePromos, type PromoDrawer } from "../promos.ts";
import {
  APP_BLOCK_RENDERERS,
  appBlockBar,
  appBlockCss,
  appPromoRequests,
  renderAppBlock,
  renderAppBlockScreen,
} from "./blocks/index.tsx";
import type { AppBarItem, AppContext, AppScreen } from "./contract.ts";
import { appCss } from "./css.ts";
import { APP_EDITION_SKIPPED } from "./editions.ts";
import { appMessages } from "./messages.ts";
import { appPromoCss } from "./promo.tsx";
import { themeFontFiles } from "../design/theme.ts";
import { appFontFaceCss, appTokens, tokensCss } from "./tokens.ts";
import { EmptyState } from "./ui.tsx";

export interface AppRenderInput {
  /** An app snapshot: its `app` section and screens, in the content locale. */
  snapshot: LayoutSnapshot;
  /** The screen to draw. */
  screenId: string;
  data: SiteData;
  now: Date;
  /** Where the edition is at `now`. Blocks placed for other moments are left out. */
  moment: Moment;
  /** What the person picked on this screen (`AppContext.query`). */
  query?: URLSearchParams | string | Record<string, string>;
  urls: RenderUrls;
  assets?: RenderAssets;
  frames?: "live" | "placeholder";
  media?: "live" | "placeholder";
  /** The apps' strings in the interface locale, with the snapshot's overrides. */
  t: Translate;
  /** The interface locale, when it is not the snapshot's: dates and numbers follow it. */
  locale?: string;
  /** The person's favorites (`session:<id>`). Default: none. */
  favorites?: Iterable<string>;
  /**
   * Draws the screen's promos: the core's `drawPromos` (wasm in the admin) and the seed the
   * preview holds, new when the editor asks to draw again. Without it the screen shows none.
   */
  promos?: PromoDrawer;
  /**
   * What the frame's bars cover of the screen, in points: the status and title bars at the top, the
   * tab bar at the bottom. The content keeps clear of them and scrolls under them; a hero that
   * opens the screen runs up under the top ones. Default: nothing.
   */
  insets?: { top: number; bottom: number };
  /** Called for each block that threw. */
  onError?: (error: RenderError) => void;
}

/**
 * How the app draws a screen: its blocks in a scrolling column, one block as the whole screen
 * (`schedule`, `map`), or the empty state when nothing shows.
 */
export type AppScreenLayout = "blocks" | "schedule" | "map" | "empty";

export interface AppRenderResult {
  html: string;
  layout: AppScreenLayout;
  /** The screen opens on a hero under the bar: the app centres the title over it. */
  heroFirst: boolean;
  /** The screen's title; empty when the snapshot has no such screen. */
  title: string;
  /** The buttons the screen has in the title bar besides the app's own: a schedule's. */
  bar: AppBarItem[];
  errors: RenderError[];
}

/**
 * The context blocks render with, the screen's promos drawn. `renderAppScreen` builds one; a test
 * or a harness may too.
 */
export function appContext(input: AppRenderInput, errors: RenderError[] = []): AppContext {
  const { snapshot } = input;
  if (!snapshot.app) throw new Error("renderAppScreen needs an app snapshot: this one has no app");
  const locale = input.locale ?? snapshot.locale;
  const screen = snapshot.screens.find((s) => s.id === input.screenId);
  const ctx: AppContext = {
    snapshot,
    app: snapshot.app,
    event: snapshot.event,
    ...(screen ? { screen } : {}),
    data: input.data,
    locale,
    timeZone: snapshot.event.timeZone,
    now: input.now,
    moment: input.moment,
    query: new URLSearchParams(input.query),
    urls: input.urls,
    assets: input.assets ?? {},
    frames: input.frames ?? "live",
    media: input.media ?? "live",
    t: input.t,
    format: eventTimeFormat(locale, snapshot.event, input.now),
    tokens: appTokens(snapshot.app.theme, themeFontFiles(snapshot.app.theme, input)),
    favorites: new Set(input.favorites ?? []),
    report(error) {
      errors.push(error);
      input.onError?.(error);
    },
  };
  // Every slot of the screen in one draw.
  const promos = drawPagePromos(
    input.promos,
    ctx.data.list?.("promos") ?? [],
    appPromoRequests(ctx, (screen?.blocks ?? []) as BlockJson[]),
    ctx.now,
    (error) => ctx.report({ blockType: "promo@1", error }),
  );
  if (promos) ctx.promos = promos;
  return ctx;
}

/**
 * The document of an app screen around `body`: the theme's tokens, the app's stylesheet with the
 * rules of the given block types (every block when absent), and the attributes the frame's
 * runtime reads.
 */
export function appDocument(
  ctx: AppContext,
  body: string,
  options: {
    layout?: AppScreenLayout;
    types?: Iterable<string>;
    insets?: { top: number; bottom: number };
  } = {},
): string {
  const inset = (n: number | undefined) => Math.max(0, Math.round(Number(n) || 0));
  const css =
    appFontFaceCss(ctx.tokens, ctx.urls, ctx.assets) +
    tokensCss(ctx.tokens) +
    `:root{--safe-top:${inset(options.insets?.top)}px;--safe-bottom:${inset(options.insets?.bottom)}px}` +
    appCss +
    appPromoCss +
    appBlockCss(options.types);
  return `<!doctype html>${String(
    <html
      lang={ctx.locale}
      class={ctx.tokens.dark ? "oa-dark" : undefined}
      data-motion={ctx.tokens.motion}
      data-app-layout={options.layout}
      data-app-screen={ctx.screen?.id}
      data-odeon-locale={ctx.locale}
    >
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width,initial-scale=1" />
        <style>{raw(css)}</style>
      </head>
      <body>{raw(body)}</body>
    </html>,
  )}`;
}

/** Whether a hero opens the screen under the bar: its first block, a hero over a picture. */
function opensOnHero(ctx: AppContext, screen: AppScreen | undefined): boolean {
  const first = screen?.blocks[0] as BlockJson | undefined;
  return (
    !!first &&
    first.type.startsWith("hero@") &&
    first.variant !== "minimal" &&
    first.variant !== "poster" &&
    showsAt(first, ctx.moment)
  );
}

function emptyState(ctx: AppContext, screen: AppScreen | undefined): string {
  const schedule = (screen?.blocks ?? []).some((b) => b.type.startsWith("schedule@"));
  return String(
    <main class="oa-screen oa-screen-empty">
      <EmptyState
        icon={schedule ? "calendar" : "squareDashed"}
        title={ctx.t(schedule ? appMessages.scheduleEmpty : appMessages.screenEmpty)}
        message={ctx.t(appMessages.screenEmptyHint)}
      />
    </main>,
  );
}

/** Draws one screen of an app snapshot. A screen the snapshot does not hold is the empty state. */
export function renderAppScreen(input: AppRenderInput): AppRenderResult {
  const errors: RenderError[] = [];
  const ctx = appContext(input, errors);
  const { screen } = ctx;
  const blocks = (screen?.blocks ?? []) as BlockJson[];
  const types = flatBlocks(blocks).map((b) => b.type);

  const rendered = blocks.map((block) => ({ block, html: renderAppBlock(ctx, block) }));
  const shown = rendered.filter((r) => r.html !== "");
  const heroFirst = opensOnHero(ctx, screen);

  let layout: AppScreenLayout = "blocks";
  let body: string;
  // A screen that shows one block the app draws as a screen is that screen.
  const whole = shown.length === 1 ? renderAppBlockScreen(ctx, shown[0]!.block) : null;
  if (shown.length === 0) {
    layout = "empty";
    body = emptyState(ctx, screen);
  } else if (whole !== null) {
    layout = shown[0]!.block.type.startsWith("map@") ? "map" : "schedule";
    body = `<main class="oa-screen oa-screen-whole">${whole}</main>`;
  } else {
    body = `<main class="oa-screen${heroFirst ? " oa-screen-hero" : ""}">${shown
      .map((r) => r.html)
      .join("")}</main>`;
  }
  return {
    html: appDocument(ctx, body, {
      layout,
      types,
      ...(input.insets ? { insets: input.insets } : {}),
    }),
    layout,
    heroFirst: layout === "blocks" && heroFirst,
    title: screen?.title ?? "",
    bar: whole !== null ? appBlockBar(ctx, shown[0]!.block) : [],
    errors,
  };
}

/**
 * The feeds a screen may read, known from the snapshot alone, so the caller can sync them before
 * it renders: `media`, the feeds links resolve against (`forms` when a block of the screen holds a
 * `form` link), the sources of the screen's queries (in
 * any moment) and what its blocks declare. A custom collection is `collection:<key>`, read with
 * `collections`, whose schema presents its items. A block whose query names another edition the
 * snapshot lists reads that edition's feeds (`<feed>@<id>`), but its maps, which the apps do not
 * draw. One that names an edition the snapshot does not list reads nothing.
 */
export function appScreenFeeds(snapshot: LayoutSnapshot, screenId: string): string[] {
  const feeds = new Set<string>([
    "media",
    "participants",
    "activities",
    "places",
    "articles",
    "sessions",
  ]);
  const screen = snapshot.screens.find((s) => s.id === screenId);
  const { event } = snapshot;
  // A `form` link, in a button, a link list, a card or a hero, resolves against `forms`.
  if (holdsFormLink(screen?.blocks)) feeds.add("forms");
  for (const block of flatBlocks((screen?.blocks ?? []) as BlockJson[])) {
    const renderer = APP_BLOCK_RENDERERS.get(block.type);
    if (!renderer) continue;
    const edition = blockEdition(block, event.editionId);
    if (edition && !event.editions?.[edition]) continue;
    const add = (feed: string) => {
      if (edition && APP_EDITION_SKIPPED.includes(feed)) return;
      feeds.add(editionFeed(feed, edition));
    };
    for (const feed of renderer.reads) add(feed);
    // Promos are the edition shown's: a block of another edition holds no slot.
    if (renderer.promo && !edition) feeds.add("promos");
    const query = block.props.query as { source?: unknown; collection?: unknown } | undefined;
    if (typeof query?.source !== "string") continue;
    if (query.source !== "custom") add(query.source);
    else if (typeof query.collection === "string") {
      add(`collection:${query.collection}`);
      feeds.add("collections");
    }
  }
  return [...feeds].sort();
}
