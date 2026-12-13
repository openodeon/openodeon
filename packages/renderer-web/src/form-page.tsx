/**
 * `renderFormPage`: a public form on a page of its own, `/form/{key}`, which the site serves on the
 * event's hostnames whether or not the site is published. The page holds the event's name and logo,
 * the form's title and intro, and the form as a `form` block draws it (`FormView`): no menu, no
 * footer, no trackers, no page counters.
 *
 * Two parameters of its address are the page's own, for an app that shows it in a web view:
 * `source=app` makes the form declare `app` as where its submissions come from and draws the page
 * for a sheet that already shows the form's title in its own bar (no bar, the title for screen
 * readers only, the form without its card, straight on the page's ground), and `theme=light`
 * or `theme=dark` draws the page on a light or a dark ground whatever the look's own. Both ride in
 * `_next`, so the page a post comes back to keeps them. An app knows the form was sent when its
 * web view goes to an address whose query holds `sent={key}`, and stays on the message: only a
 * page that is not an app's sends the visitor on to the form's `redirectUrl`.
 *
 * `renderFormPreview` draws the same document, or the form as a block of a page, in a state the
 * caller names: for the admin's form editor, which has no request and no post.
 *
 * Its look comes from the snapshot the caller has:
 *
 * - A web snapshot (the event's site is published): the site's design, theme, logo and icon.
 * - An app snapshot of a published app (`app.version`): the app's palette, corners and motion, its
 *   serif font design as Fraunces, and its icon as the logo, on the built-in design.
 * - Any other app snapshot (the festival pack's default app): the built-in design and its own look.
 */
import {
  APP_COLOR_PRESETS,
  contrastRatio,
  DESIGN_ID,
  HEX_COLOR,
  MIN_NON_TEXT_CONTRAST,
  type AppTheme,
  type FormErrorCode,
  type LayoutSnapshot,
  type SnapshotSite,
  type Theme,
  type ThemeColorKey,
} from "@openodeon/schema";
import { raw } from "hono/html";
import { appPalette, isDark } from "./app/tokens.ts";
import { blockCss } from "./blocks/index.tsx";
import { FormView, type FormSource } from "./blocks/form.tsx";
import { refreshContent } from "./head.tsx";
import { BlockHeading, Markdown } from "./blocks/helpers.tsx";
import { designCss } from "./design/css.ts";
import { designSettings, DESIGN_COLORS } from "./design/manifest.ts";
import {
  fontFaceCss,
  fontType,
  fontUrl,
  themeColor,
  themeCss,
  themeFontFiles,
  themeFonts,
} from "./design/theme.ts";
import { mediaImage, iconUrl } from "./media.ts";
import { messages } from "./messages.ts";
import { Picture } from "./picture.tsx";
import { cacheQuery, isFormOutcome, renderQuery } from "./query.ts";
import { timeFormat } from "./time.ts";
import type { FormItem, RenderAssets, RenderContext, RenderUrls, SiteData } from "./types.ts";
import type { Translate } from "./context.ts";
import { httpsUrl, localePrefix } from "./url.ts";

export interface FormPageInput {
  /**
   * The snapshot of the page's locale: the event's live web snapshot when its site is published,
   * else its app snapshot.
   */
  snapshot: LayoutSnapshot;
  /** The form, from the `forms` feed of that locale. */
  form: FormItem;
  /** The edition's data in that locale: `media` for the logo, and what the intro's links name. */
  data: SiteData;
  /**
   * What every address of the page starts with: `""` on the event's hostnames, `/form/{eventId}`
   * on a host that names no event. The form posts to `{base}/_/forms/{id}`.
   */
  base: string;
  /** The page's path after `base` and the locale prefix: `/form/{key}`, or `/{key}` under a base. */
  path: string;
  /**
   * The request's query: `sent`, `error`, `reason` and `fields` (the outcome of a post), and the
   * page's own `source` (`app`) and `theme` (`light`, `dark`).
   */
  query?: URLSearchParams | string | Record<string, string>;
  now: Date;
  urls: RenderUrls;
  /** `js`, `css` and `fonts` are used. The trackers and insights modules never are. */
  assets?: RenderAssets;
  /** Site strings in the snapshot's locale. */
  t: Translate;
}

export interface FormPageResult {
  html: string;
  /** The query holds `sent` or `error`: the response is `no-store`. */
  noStore: boolean;
  /** The query as a cache would key it, as `RenderResult.cacheQuery`, with `source` and `theme`. */
  cacheQuery: string;
  /** The instant the form closes, while it is still open: no copy may be served past it. */
  nextChange?: string;
}

/** The ground `?theme=` forces on the form's page. */
export type FormScheme = "light" | "dark";

const NIL = "00000000-0000-0000-0000-000000000000";

/**
 * A web theme from the app's: its colours as the app draws them (the shell's where it sets none,
 * so no colour of the dark design shows through), its families, its corners and its motion.
 */
function themeOfApp(theme: AppTheme): Theme {
  const serif = theme.fontDesign === "serif";
  return {
    colors: appPalette(theme),
    fonts: { ...(serif ? { display: "fraunces", body: "fraunces" } : {}), ...theme.fonts },
    ...(theme.radius ? { radius: theme.radius } : {}),
    motion: theme.motion,
  };
}

/** The page's look from the snapshot: its theme, and the site it is drawn as. */
export function formPageLook(snapshot: LayoutSnapshot): {
  theme?: Theme;
  site: SnapshotSite;
} {
  const name = snapshot.event.name ?? snapshot.site?.title ?? snapshot.app?.name ?? "";
  if (snapshot.site) {
    return {
      ...(snapshot.theme ? { theme: snapshot.theme } : {}),
      site: { ...snapshot.site, title: name || snapshot.site.title },
    };
  }
  const app = snapshot.app?.version !== undefined ? snapshot.app : undefined;
  return {
    ...(app ? { theme: themeOfApp(app.theme) } : {}),
    site: {
      version: 1,
      title: name,
      homePageId: NIL,
      ...(app?.iconId ? { logoId: app.iconId, iconId: app.iconId } : {}),
      seo: {},
      design: { id: DESIGN_ID, settings: {} },
      redirects: [],
      measurement: false,
    },
  };
}

/**
 * The page's own rules: the form's title over the box, and the box in the middle of the page.
 *
 * - A control that takes the focus scrolls clear of the bottom edge by `scroll-padding`, which an
 *   on-screen keyboard's edge is too: it adds to the controls' own `scroll-margin` (`form.css.ts`)
 *   and leaves the top, where the sticky bar is, to that margin.
 * - In an app's web view (`.form-app`) the form has no card and the page is one tone: the document,
 *   the `theme-color` and what the fields sit on are all the ground (`--bg`), which the app's bar
 *   takes too. The controls are `--surface` under their edge, as in a form without a card.
 */
const pageCss = `
.form-page{scroll-padding-block-end:4rem}
.form-page .brand{margin:0}
.form-page main{padding-block:clamp(1.5rem,5vw,3.5rem)}
.form-page .form-box{margin-inline:auto}
.form-page .form-title{margin-block:0 .6rem}
.form-page .form-intro{margin-block-end:1.2rem}
.form-page .form{border:0;padding-block:0}
.form-app,.form-app body{background:var(--bg)}
.form-app main{padding-block:1.25rem 2rem}
.form-app .form-box{padding:0;border:0;border-radius:0;background:none}
.form-app .form-fields{--form-field:var(--surface)}
`;

/**
 * `theme` on a light or a dark ground. A look whose ground is already that keeps its colours.
 * Otherwise the grounds and the text are the app's preset of that scheme, and the primary and the
 * accent stay where they stand out from the new ground (3:1), with their own foregrounds.
 */
export function schemeTheme(theme: Theme | undefined, scheme: FormScheme): Theme | undefined {
  const own = Object.fromEntries(
    Object.entries(theme?.colors ?? {}).filter(
      ([, v]) => typeof v === "string" && HEX_COLOR.test(v),
    ),
  ) as Partial<Record<ThemeColorKey, string>>;
  const palette = { ...DESIGN_COLORS, ...own };
  if (isDark(palette.background) === (scheme === "dark")) return theme;
  const preset = APP_COLOR_PRESETS[scheme];
  const stands = (fill: "primary" | "accent") =>
    contrastRatio(palette[fill], preset.background) >= MIN_NON_TEXT_CONTRAST;
  return {
    fonts: {},
    motion: "full",
    ...theme,
    colors: {
      ...preset,
      ...(stands("primary") ? { primary: palette.primary, onPrimary: palette.onPrimary } : {}),
      ...(stands("accent") ? { accent: palette.accent, onAccent: palette.onAccent } : {}),
    },
  };
}

interface DocumentInput extends Omit<FormPageInput, "query"> {
  /** The outcome parameters, as `renderQuery` keeps them. */
  query: URLSearchParams;
  source: FormSource;
  scheme?: FormScheme | undefined;
  /** The theme in place of the snapshot's look. */
  theme?: Theme | undefined;
  /** `page`: the form's own page. `block`: the form as a block of a page, alone in the document. */
  surface: "page" | "block";
  variant: "card" | "inline";
  /** A block's heading and intro. */
  blockHeading?: string | undefined;
  blockIntro?: string | undefined;
  /** The parameters the page comes back with after a post: `source=app&theme=dark`. */
  carried: string;
  /**
   * Whether the sent page of a form with a `redirectUrl` goes there. A preview names the address
   * and stays.
   */
  forward: boolean;
  open?: string | undefined;
}

function formDocument(input: DocumentInput): {
  html: string;
  nextChange?: string;
} {
  const { form, query } = input;
  const look = formPageLook(input.snapshot);
  const own = input.theme ?? look.theme;
  const theme = input.scheme ? schemeTheme(own, input.scheme) : own;
  // An app snapshot has no theme of its own at the top: the page's is set there for the helpers.
  const { theme: _own, ...rest } = input.snapshot;
  const snapshot: LayoutSnapshot = { ...rest, ...(theme ? { theme } : {}) };
  const { site } = look;
  let nextChange = Number.POSITIVE_INFINITY;
  const ctx: RenderContext = {
    snapshot,
    site,
    event: snapshot.event,
    pages: snapshot.pages ?? [],
    data: input.data,
    locale: snapshot.locale,
    timeZone: snapshot.event.timeZone,
    now: input.now,
    moment: "before",
    path: input.path,
    query,
    alternates: [],
    settings: designSettings(site.design.settings),
    origin: "",
    urls: input.urls,
    assets: { ...input.assets },
    frames: "live",
    t: input.t,
    format: timeFormat(snapshot.locale, snapshot.event.timeZone, snapshot.event.dayStartsAt),
    report() {},
    changesAt(instant) {
      nextChange = Math.min(nextChange, instant);
    },
  };
  const { t } = ctx;
  const self = `${input.base}${localePrefix(ctx.locale, ctx.event.defaultLocale)}${input.path}`;
  const page = input.surface === "page";
  const app = page && input.source === "app";
  // An app's web view stays on the message, which the app closes on.
  const forwards = input.source !== "app";
  const onward =
    forwards && input.forward && query.get("sent") === form.key ? httpsUrl(form.redirectUrl) : null;
  const heading = form.title || site.title;
  const title = form.title && site.title ? `${form.title} · ${site.title}` : heading;
  const logo = mediaImage(ctx, site.logoId, { width: 240 });
  const icon32 = iconUrl(ctx, site.iconId, 32);
  const icon180 = iconUrl(ctx, site.iconId, 180);
  const fontFiles = themeFontFiles(theme, ctx);
  const fonts = fontFaceCss(theme, ctx.urls, ctx.assets, fontFiles);
  // As on a page: the sheet as a file when the build has one, else the design and the form inline.
  const css = ctx.assets.css
    ? fonts + themeCss(theme, fontFiles) + pageCss
    : fonts + designCss + blockCss(["form@1"]) + themeCss(theme, fontFiles) + pageCss;
  const html = `<!doctype html>${String(
    <html
      lang={ctx.locale}
      class={app ? "form-page form-app" : page ? "form-page" : undefined}
      data-motion={theme?.motion ?? "full"}
      data-page="form"
      data-odeon-locale={ctx.locale}
    >
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        {onward ? <meta http-equiv="refresh" content={refreshContent(onward)} /> : null}
        <meta name="robots" content="noindex" />
        <meta name="theme-color" content={themeColor(theme, DESIGN_COLORS.background)} />
        {icon32 && icon180 ? (
          <>
            <link rel="icon" type="image/png" sizes="32x32" href={icon32} />
            <link rel="apple-touch-icon" href={icon180} />
          </>
        ) : null}
        {themeFonts(theme, fontFiles).map((font) => (
          <link
            rel="preload"
            as="font"
            type={fontType(font)}
            href={fontUrl(font, ctx.urls, ctx.assets)}
            crossorigin="anonymous"
          />
        ))}
        {ctx.assets.css ? (
          <link rel="stylesheet" href={`${ctx.urls.assets}${ctx.assets.css}`} />
        ) : null}
        <style>{raw(css)}</style>
        {ctx.assets.js ? <script type="module" src={`${ctx.urls.assets}${ctx.assets.js}`} /> : null}
      </head>
      <body>
        <a class="skip" href="#main">
          {t(messages.navSkip)}
        </a>
        {/* An app shows the page under a bar of its own. */}
        {page && !app ? (
          <header class={ctx.settings.wideHeader ? "bar bar-wide" : "bar"}>
            <div class="bar-inner">
              <p class="brand">
                {logo ? (
                  <Picture image={logo} sizes="240px">
                    <img
                      src={logo.src}
                      srcset={logo.srcset}
                      sizes={logo.srcset ? "240px" : undefined}
                      width={logo.width}
                      height={logo.height}
                      alt={site.title}
                    />
                  </Picture>
                ) : (
                  <span>{site.title}</span>
                )}
              </p>
            </div>
          </header>
        ) : null}
        <main id="main">
          <FormView
            ctx={ctx}
            form={form}
            anchor={`form-${form.key}`}
            variant={input.variant}
            level={page ? 1 : 2}
            forwards={forwards}
            heading={
              page ? (
                // An app's sheet shows the title in its bar: here it is the document's only.
                <h1 class={app ? "visually-hidden" : "h2 form-title"}>{heading}</h1>
              ) : (
                <BlockHeading text={input.blockHeading} />
              )
            }
            intro={
              page ? (
                <Markdown ctx={ctx} text={form.intro} class="form-intro" />
              ) : input.blockIntro ? (
                <p class="lede">{input.blockIntro}</p>
              ) : null
            }
            action={`${input.base}/_/forms/${form.id}`}
            next={input.carried ? `${self}?${input.carried}` : self}
            source={input.source}
            // A path of the website leads somewhere only on the hostnames of a published site.
            sitePaths={Boolean(input.snapshot.site) && input.base === ""}
            open={input.open}
          />
        </main>
      </body>
    </html>,
  )}`;
  return {
    html,
    ...(Number.isFinite(nextChange) ? { nextChange: new Date(nextChange).toISOString() } : {}),
  };
}

export function renderFormPage(input: FormPageInput): FormPageResult {
  const all = new URLSearchParams(input.query);
  const query = renderQuery(input.query);
  // The page's own parameters: only the values it knows are kept and carried.
  const own = new URLSearchParams();
  if (all.get("source") === "app") own.set("source", "app");
  const scheme = all.get("theme");
  if (scheme === "light" || scheme === "dark") own.set("theme", scheme);
  const { html, nextChange } = formDocument({
    ...input,
    query,
    source: own.has("source") ? "app" : "link",
    scheme: (own.get("theme") as FormScheme | null) ?? undefined,
    surface: "page",
    variant: "card",
    carried: own.toString(),
    forward: true,
  });
  return {
    html,
    noStore: isFormOutcome(query),
    cacheQuery: [cacheQuery(query), own.toString()].filter(Boolean).join("&"),
    ...(nextChange ? { nextChange } : {}),
  };
}

export interface FormPreviewInput {
  /** The form as its editor holds it, flattened to the locale shown (`FormItem`). */
  form: FormItem;
  /**
   * The snapshot the look, the event and the locale come from, as `renderFormPage` takes it: a
   * web snapshot, or an app snapshot for an event without a published site.
   */
  snapshot: LayoutSnapshot;
  /** A theme in place of the snapshot's look. */
  theme?: Theme;
  /** `page` (the default): the form's own page. `block`: the form as a block of a page. */
  surface?: "page" | "block";
  /** A block's variant, heading and intro. The form's own page is a card under its title. */
  variant?: "card" | "inline";
  heading?: string;
  intro?: string;
  /**
   * What is shown: the empty form, the form refused with `errors`, the success message, or the
   * closed notice.
   */
  state?: "filling" | "errors" | "sent" | "closed";
  /** With `errors`: the fields refused. Without any, the form could not be sent at all. */
  errors?: readonly { key: string; code: FormErrorCode }[];
  /** A light or a dark ground, as `?theme=` forces it. */
  scheme?: FormScheme;
  /** The page as an app's web view shows it (`?source=app`): no bar, no title, no card. */
  app?: boolean;
  /** The key of the element being edited: the runtime opens its step. */
  open?: string;
  /** `media` for the logo, and what the intro's links name. */
  data: SiteData;
  now: Date;
  urls: RenderUrls;
  /** `js`: the preview bundle in the admin's frame. `css` and `fonts` as for a page. */
  assets?: RenderAssets;
  t: Translate;
}

/**
 * The form's own page, or the form as a block, in a state the caller names: nothing is posted and
 * no request is read. Field wrappers carry `data-odeon-field="{key}"`, for a caller that marks one.
 */
export function renderFormPreview(input: FormPreviewInput): { html: string } {
  const { form, state = "filling" } = input;
  const query = new URLSearchParams();
  if (state === "sent") query.set("sent", form.key);
  if (state === "errors") {
    query.set("error", form.key);
    const fields = (input.errors ?? []).map((e) => `${e.key}:${e.code}`).join(",");
    if (fields) query.set("fields", fields);
  }
  const { html } = formDocument({
    snapshot: input.snapshot,
    // A closed form is one whose closing time has passed.
    form: state === "closed" ? { ...form, closesAt: new Date(0).toISOString() } : form,
    data: input.data,
    base: "",
    path: `/form/${form.key}`,
    now: input.now,
    urls: input.urls,
    ...(input.assets ? { assets: input.assets } : {}),
    t: input.t,
    query,
    source: input.app ? "app" : "link",
    scheme: input.scheme,
    theme: input.theme,
    surface: input.surface ?? "page",
    variant: input.variant ?? "card",
    blockHeading: input.heading,
    blockIntro: input.intro,
    carried: "",
    forward: false,
    open: input.open,
  });
  return { html };
}
