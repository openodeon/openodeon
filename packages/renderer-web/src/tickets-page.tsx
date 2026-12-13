/**
 * The buyer's pages of native ticket sales, which the site serves on the event's hostnames whether
 * or not its site is published, built like a form's own page (`form-page.tsx`): the event's name
 * and logo, the page, and nothing else (no menu, footer, trackers or page counters), in the look of
 * the published site, else of the published app, else the built-in design.
 *
 * - `renderCheckoutPage`: `/tickets`. The same HTML for every visitor, cached like other pages,
 *   whatever the query: the passes and day tickets with a quantity each, the buyer's form (email,
 *   name, the edition's questions, the terms and their box, the no-withdrawal note, the order
 *   button), and in a data block what the page's script needs to draw the rest (the sessions that
 *   sell natively, the types, the strings). The basket, the availability, the held order and
 *   paying are the script's (`client/tickets/`): the page calls the ticketing endpoints itself,
 *   at `{api}`, which is `/_/api/v1/events/{eventId}` on the page's own origin.
 *   A code (F2) is the script's too: the field is in the page, what a code unlocks and its prices
 *   never are (a hidden type is in no cached page).
 * - `renderOrderPage` and `renderTicketPage`: `/order/{token}` and `/ticket/{token}` (under the
 *   page's locale prefix), private and never stored. The page holds no order: its script reads it
 *   with the token, confirms a payment on return, and draws the tickets, their QR codes and the
 *   receipt, with the sessions as the order names them.
 *
 * Every page says in a `<noscript>` that buying needs JavaScript, and is `noindex`.
 *
 * Opened from an app (`?source=app` or `?source=go`, the in-app browser of the event's app or of
 * openodeon Go), a page is drawn as part of the app (`fromApp`): no bar with the event's logo (the
 * in-app browser's own bar is there, tinted by the app), the app's palette, corners and system
 * font in place of the site's look, and the browser's `theme-color` the app's ground. The palette
 * is the event's live app's theme (`app.theme`), checked colour by colour as any theme is, its
 * text colours on its fills worked out for contrast (`themeForegrounds`), else the apps' shell
 * colours: what the app itself draws with. An app has one palette whatever the phone's light or
 * dark setting, and the page follows it, as the app does. Nothing of it comes from the address:
 * the variant is chosen by `source`, and the same for every visitor.
 */
import type { AppTheme, LayoutSnapshot, SessionItem, Theme } from "@openodeon/schema";
import { appTokens } from "./app/tokens.ts";
import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import { Attribution } from "./attribution.tsx";
import { FIELD_MESSAGES, FieldView } from "./blocks/form.tsx";
import { Markdown } from "./blocks/helpers.tsx";
import { designCss } from "./design/css.ts";
import { designSettings, DESIGN_COLORS } from "./design/manifest.ts";
import {
  fontFaceRule,
  fontType,
  fontUrl,
  themeColor,
  themeCss,
  themeFontFiles,
  themeFonts,
  type FontFace,
  type ThemeFontFiles,
} from "./design/theme.ts";
import { blockCss } from "./blocks/index.tsx";
import { formPageLook } from "./form-page.tsx";
import { dataJson } from "./head.tsx";
import { iconUrl, mediaImage } from "./media.ts";
import { messages } from "./messages.ts";
import { Picture } from "./picture.tsx";
import { pluralAttrs } from "./filters.tsx";
import { ticketMessages as m } from "./tickets-messages.ts";
import { moneyText } from "./ticketing.ts";
import { eventTimeFormat } from "./time.ts";
import type { Translate } from "./context.ts";
import type { RenderAssets, RenderContext, RenderUrls, SiteData, TicketCatalog } from "./types.ts";
import { ticketDay, ticketWhen } from "./ticket-dates.ts";

/** What every page of the three is drawn with. */
interface TicketsPageBase {
  /** The snapshot of the page's locale: the live web snapshot, else the app snapshot. */
  snapshot: LayoutSnapshot;
  /** `media` for the logo; for the checkout also `ticket-types`, `sessions`, `places`. */
  data: SiteData;
  /** The ticketing endpoints of the event as the page calls them: `/_/api/v1/events/{eventId}`. */
  api: string;
  /** What an order's page address starts with: `/order`, or `/order/{eventId}` without a host. */
  orderBase: string;
  /** What a ticket's page address starts with: `/ticket`, or `/ticket/{eventId}`. */
  ticketBase: string;
  /** The checkout's address in the page's locale. */
  checkout: string;
  now: Date;
  urls: RenderUrls;
  /** `css`, `fonts`, and `checkout` (the checkout) or `tickets` (the order and ticket pages). */
  assets?: RenderAssets;
  t: Translate;
  /**
   * The page is opened from an app (`?source=app|go`): drawn in the app's look, `theme` the live
   * app's (absent: the apps' shell colours).
   */
  fromApp?: { theme?: AppTheme | undefined };
  /**
   * The page goes without the "Built with openodeon" attribution: the operator white-labeled the
   * organization under the install's commercial license. Default: shown, but in an app's page.
   */
  whiteLabel?: boolean;
}

export interface CheckoutPageInput extends TicketsPageBase {
  /** The checkout's catalog (`GET /v1/events/{id}/checkout`) in the page's locale. */
  catalog: TicketCatalog;
}

export interface OrderPageInput extends TicketsPageBase {
  /** The order's token (`/order/{token}`) or the ticket's (`/ticket/{token}`). */
  token: string;
  /** The event the page is of. */
  eventId: string;
}

export interface TicketsPageResult {
  html: string;
  /** The instant the page shows something else (a type's sale opens or ends). */
  nextChange?: string;
}

/** The pages' own rules, beside the design and the form's. */
const pageCss = `
.tickets-page main{padding-block:clamp(1.5rem,5vw,3rem) 4rem}
.tp-built{max-inline-size:44rem;margin-inline:auto;padding-inline:var(--gutter);padding-block:0 2rem;text-align:center}
.tickets-page .brand{margin:0}
.tp{max-inline-size:44rem;margin-inline:auto;padding-inline:var(--gutter);display:grid;gap:1.5rem}
.tp h1{margin:0}
.tp h2{margin:0;font-size:clamp(1.2rem,2.4vw,1.5rem)}
.tp h3{margin:0;font-size:1.05rem}
.tp-card{display:grid;gap:1rem;padding:clamp(1rem,4vw,1.75rem);background:var(--surface);border:1px solid var(--line);border-radius:var(--radius)}
.tp-note{margin:0;padding-block:.8rem;padding-inline:1rem;border-radius:var(--radius);background:var(--surface-2);border-inline-start:4px solid var(--text)}
.tp-note strong{display:block}
.tp-test{background:color-mix(in srgb,var(--accent) 22%,var(--surface));border-inline-start-color:var(--accent-icon);font-weight:700}
.tp-alert{margin:0;padding-block:.8rem;padding-inline:1rem;border-radius:var(--radius);background:var(--surface-2);border:2px solid var(--text);font-weight:600}
.tp-alert:focus{outline:3px solid var(--accent-icon);outline-offset:2px}
.tp-alert ul{margin-block:.4rem 0;margin-inline:0;padding-inline-start:1.2rem;font-weight:400}
.tp-alert .tp-actions{margin-block-start:.6rem}
.tp-actions{display:flex;flex-wrap:wrap;gap:.6rem;align-items:center;margin:0}
.tp-actions .cta{min-block-size:3rem}
.tp-save{display:grid;gap:.75rem}
.tp-save .cta{inline-size:100%;min-block-size:3rem}
.tp-returning{display:flex;gap:.6rem;align-items:center;margin:0;font-weight:600}
.tp-returning .tp-spinner{inline-size:1.25rem;block-size:1.25rem;border-width:2px}
.tp h1[tabindex="-1"]:focus,.tp h2[tabindex="-1"]:focus{outline:none}
.tp-steps{display:flex;flex-wrap:wrap;gap:.25rem 1.25rem;margin:-.75rem 0 0;padding:0;list-style:none;counter-reset:tp-step;font-size:.9rem;color:var(--muted)}
.tp-steps li{display:flex;align-items:center;gap:.45rem;counter-increment:tp-step}
.tp-steps li::before{content:counter(tp-step);display:inline-grid;place-items:center;inline-size:1.5rem;block-size:1.5rem;border-radius:999px;border:1px solid currentColor;font-size:.8rem;font-weight:700;font-variant-numeric:tabular-nums}
.tp-steps li[aria-current]{color:var(--text);font-weight:700}
.tp-steps li[aria-current]::before{background:var(--text);border-color:var(--text);color:var(--bg)}
.tp-quiet{display:inline-flex;align-items:center;min-block-size:2.75rem;padding-block:.4rem;padding-inline:.25rem;border:0;background:none;color:var(--text);font:inherit;font-weight:600;text-decoration:underline;text-underline-offset:.2em;cursor:pointer}
.tp-quiet:hover{text-decoration-thickness:2px}
.tp-quiet:focus-visible,.tp-ghost:focus-visible{outline:3px solid var(--accent-icon);outline-offset:2px}
.tp-foot{position:sticky;inset-block-end:0;z-index:1;display:grid;gap:.6rem;margin-inline:calc(-1*clamp(1rem,4vw,1.75rem));margin-block-end:calc(-1*clamp(1rem,4vw,1.75rem));padding-block:.9rem;padding-inline:clamp(1rem,4vw,1.75rem);background:var(--surface);border-block-start:1px solid var(--line);border-end-start-radius:var(--radius);border-end-end-radius:var(--radius)}
.tp-foot .tp-total{padding:0;border:0}
.tp-foot .tp-actions{justify-content:space-between}
.tp-foot .tp-muted{font-size:.85rem}
.tp-release{display:grid;gap:.6rem;margin:0;padding-block:.8rem;padding-inline:1rem;border:2px solid var(--text);border-radius:var(--radius);background:var(--bg)}
.tp-release p{margin:0}
.tp-held{display:flex;flex-wrap:wrap;gap:.25rem .75rem;align-items:baseline;margin:0;font-size:.95rem}
.tp-held-by-pay{margin:0;color:var(--muted);font-size:.9rem;font-variant-numeric:tabular-nums}
.tp-code-details summary{display:inline-flex;align-items:center;gap:.4rem;min-block-size:2.75rem;font-weight:700;cursor:pointer;text-decoration:underline;text-underline-offset:.2em}
.tp-code-details summary:focus-visible{outline:3px solid var(--accent-icon);outline-offset:2px}
.tp-code-details[open] summary{margin-block-end:.4rem}
.tp-ghost{display:inline-flex;align-items:center;min-block-size:2.75rem;padding-block:.4rem;padding-inline:1rem;border:1px solid var(--text);border-radius:var(--radius);background:transparent;color:var(--text);font:inherit;font-weight:600;cursor:pointer;text-decoration:none}
.tp-list{list-style:none;margin:0;padding:0;display:grid;gap:.6rem}
.tp-type{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.3rem 1rem;align-items:center;padding-block:.9rem;padding-inline:1rem;border:1px solid var(--line);border-radius:var(--radius);background:var(--bg)}
.tp-type-name{font-weight:700;hyphens:auto;overflow-wrap:break-word}
.tp-type-meta{margin:0;color:var(--muted);font-size:.9rem}
.tp-type-price{font-weight:700}
.tp-type-state{grid-column:1/-1;margin:0;font-size:.9rem;font-weight:600}
.tp-type-state[data-state="soldOut"],.tp-type-state[data-state="ended"],.tp-type-state[data-state="comingSoon"],.tp-type-state[data-state="inCheckout"]{color:var(--text)}
.tp-type-state::before{content:"• "}
.tp-qty{display:flex;align-items:center;gap:.25rem;justify-self:end;margin:0}
.tp-qty input{inline-size:2.75rem;min-block-size:2.75rem;padding:0;font:inherit;font-weight:700;font-variant-numeric:tabular-nums;text-align:center;color:var(--text);background:transparent;border:0;-moz-appearance:textfield;appearance:textfield}
.tp-qty input::-webkit-inner-spin-button,.tp-qty input::-webkit-outer-spin-button{-webkit-appearance:none;margin:0}
.tp-qty input:focus-visible{outline:3px solid var(--accent-icon);outline-offset:2px;border-radius:var(--radius)}
.tp-qty input:disabled{opacity:.5}
.tp-step{display:inline-grid;place-items:center;inline-size:2.75rem;block-size:2.75rem;padding:0;border:1px solid color-mix(in srgb,var(--muted) 65%,transparent);border-radius:999px;background:var(--surface);color:var(--text);font:inherit;font-size:1.35rem;font-weight:700;line-height:1;cursor:pointer;touch-action:manipulation}
.tp-step:hover:not(:disabled){border-color:var(--text)}
.tp-step:focus-visible{outline:3px solid var(--accent-icon);outline-offset:2px}
.tp-step:disabled{opacity:.35;cursor:default}
.tp-step:active:not(:disabled){transform:scale(.96)}
.tp-step{transition:transform 120ms ease-out,border-color 120ms ease}
[data-motion="off"] .tp-step{transition:none}
.tp-type[data-tp-chosen]{border-color:var(--text);box-shadow:inset 0 0 0 1px var(--text)}
.tp-reserving-text{display:flex;gap:1rem;align-items:center;margin:0}
.tp-spinner{flex:none;inline-size:1.75rem;block-size:1.75rem;border-radius:50%;border:3px solid var(--line);border-block-start-color:var(--text);animation:tp-spin .9s linear infinite}
[data-motion="off"] .tp-spinner{animation:none}
@media (prefers-reduced-motion: reduce){.tp-spinner{animation:none}}
@keyframes tp-spin{to{transform:rotate(1turn)}}
.tp-session{display:grid;gap:.6rem}
.tp-session-list{display:grid;gap:1.5rem}
.tp-session-list:empty{display:none}
.tp-session-list>.tp-session+.tp-session,.tp-session-list:not(:empty)+.tp-session{padding-block-start:1.25rem;border-block-start:1px solid var(--line)}
.tp-session-head{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:.15rem 1rem;align-items:start}
.tp-session-head .tp-quiet{min-block-size:2.75rem;margin-block:-.6rem}
.tp-session-when{margin:0;color:var(--muted);font-size:.95rem;grid-column:1}
.tp-total{display:flex;justify-content:space-between;gap:1rem;align-items:baseline;margin:0;padding-block-start:.8rem;border-block-start:1px solid var(--line);font-size:1.1rem}
.tp-total>span:last-child{text-align:end}
.tp-total b{font-family:var(--font-display);font-size:1.4rem}
.tp-timer{font-variant-numeric:tabular-nums;font-weight:700}
.tp-lines{inline-size:100%;border-collapse:collapse}
.tp-lines th,.tp-lines td{padding-block:.5rem;padding-inline:0 .75rem;text-align:start;vertical-align:top;border-block-end:1px solid var(--line)}
.tp-lines td:last-child,.tp-lines th:last-child{text-align:end;padding-inline-end:0}
.tp-lines tfoot td,.tp-lines tfoot th{border:0;font-weight:700}
.tp-terms{max-block-size:14rem;overflow:auto;padding-block:.8rem;padding-inline:1rem;border:1px solid var(--line);border-radius:var(--radius);background:var(--bg)}
.tp-terms:focus-visible{outline:3px solid var(--accent-icon);outline-offset:2px}
.tp-form{margin-block-start:.75rem}
.tp-form .form-fields{--form-field:var(--bg)}
[data-tp-order]{display:grid;gap:1.5rem}
.tp-ticket{display:grid;gap:.8rem;grid-template-columns:minmax(0,1fr);padding:1rem;border:1px solid var(--line);border-radius:var(--radius);background:var(--bg);break-inside:avoid}
.tp-qr{justify-self:center;inline-size:min(100%,17rem);background:#fff;padding:0;border-radius:4px;line-height:0}
.tp-qr svg{display:block;inline-size:100%;block-size:auto}
.tp-badge{display:inline-block;padding-block:.15em;padding-inline:.6em;border-radius:var(--radius);border:1px solid var(--text);font-size:.85rem;font-weight:700}
.tp-receipt dl{display:grid;grid-template-columns:auto minmax(0,1fr);gap:.2rem 1rem;margin:0}
.tp-receipt dd{margin:0}
.tp-muted{color:var(--muted);margin:0}
.tp-field-row{display:flex;flex-wrap:wrap;gap:.6rem;align-items:end}
.tp-field-row .form-field{flex:1 1 14rem}
.tp-was{color:var(--muted);font-weight:400}
.tp-code-tag{margin-inline-start:.4rem;font-size:.85rem;font-weight:600}
.tp-type-price .tp-code-tag{display:block;margin-inline-start:0}
.tp-code-applied{display:flex;flex-wrap:wrap;gap:.6rem 1rem;align-items:center;justify-content:space-between;margin:0}
.tp-code-applied p{margin:0}
.tp-code .form-field{flex:1 1 12rem}
.tp-bookings{display:grid;gap:.8rem}
.tp-ticket>.tp-bookings{grid-column:1/-1}
.tp-bookings h4{margin:0;font-size:1rem}
.tp-day{display:grid;gap:.6rem}
details.tp-day>summary{display:flex;align-items:center;gap:.5rem;min-block-size:2.75rem;cursor:pointer}
details.tp-day>summary h3{display:inline}
details.tp-day>summary:focus-visible{outline:3px solid var(--accent-icon);outline-offset:2px}
.tp-share-url{inline-size:100%;font:inherit;padding:.5rem;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface);color:var(--text)}
@media (max-width:22rem){.tp-type{grid-template-columns:minmax(0,1fr)}.tp-qty{justify-self:start}}
@media (min-width:40rem){.tp-ticket{grid-template-columns:minmax(0,1fr) 15rem;align-items:start}.tp-qr{grid-column:2;grid-row:1/span 4}}
.tp-find{border:1px solid var(--line);border-radius:var(--radius);padding-block:.25rem;padding-inline:clamp(1rem,4vw,1.75rem)}
.tp-find>summary{display:flex;align-items:center;min-block-size:2.75rem;font-weight:700;cursor:pointer}
.tp-find>summary:focus-visible{outline:3px solid var(--accent-icon);outline-offset:2px}
.tp-find[open]{padding-block-end:clamp(1rem,4vw,1.75rem)}
.tp-find[open]>summary{margin-block-end:.5rem}
.tp-find>.tp-find-body{display:grid;gap:1rem}
.tp-code-details>summary,.tp-find>summary,details.tp-day>summary{list-style:none}
.tp-code-details>summary::-webkit-details-marker,.tp-find>summary::-webkit-details-marker,details.tp-day>summary::-webkit-details-marker{display:none}
.tp-code-details>summary::after,.tp-find>summary::after,details.tp-day>summary::after{content:"";flex:none;inline-size:.45em;block-size:.45em;margin-inline:.35rem;border-inline-end:2px solid currentColor;border-block-end:2px solid currentColor;transform:translateY(-.15em) rotate(45deg);transition:transform 150ms ease-out}
.tp-code-details[open]>summary::after,.tp-find[open]>summary::after,details.tp-day[open]>summary::after{transform:translateY(.1em) rotate(-135deg)}
[data-motion="off"] summary::after{transition:none}
.tp-ticket-of{margin:0;color:var(--muted);font-size:.85rem;font-weight:600;letter-spacing:.02em}
@media print{.tp-actions,.tp-find,.tp-noprint,.skip,.tp-steps,.tp-save{display:none!important}.tickets-page,.tickets-page body{background:#fff!important;color:#000!important}.tickets-page .bar{position:static;background:#fff;border:0}.tickets-page main{padding:0}.tp-card,.tp-ticket{border-color:#000;background:#fff;color:#000}.tp-muted,.tp-ticket-of{color:#000}.tp-ticket{page-break-inside:avoid}}
`;

/** The app's own default look, which a theme fills in (`appTokens`). */
const APP_DEFAULTS: AppTheme = {
  colors: {},
  density: "regular",
  fontDesign: "default",
  motion: "full",
};

/**
 * A page opened from an app, in the app's look: its palette (each colour checked, the shell's where
 * it sets none), fonts, corners and motion as a theme, and the rules of the `from-app` page: the
 * app's fonts (its families, the system font where it names none), the browser's colour scheme of
 * the palette, headings at the app's weight.
 */
function appLook(
  app: AppTheme | undefined,
  files: ThemeFontFiles = {},
): {
  theme: Theme;
  css: string;
  /** The fonts the app's theme names, which the page loads in place of the website's. */
  faces: FontFace[];
  ground: string;
  scheme: "dark" | "light";
} {
  const own = app ?? APP_DEFAULTS;
  const tokens = appTokens({ ...APP_DEFAULTS, ...own }, files);
  const theme: Theme = {
    colors: tokens.colors,
    fonts: {},
    ...(own.radius ? { radius: own.radius } : {}),
    motion: tokens.motion,
  };
  // The font stacks are the renderer's own constants: nothing of the theme is written here.
  const css =
    `.from-app{--font-display:${tokens.fonts.display};--font-body:${tokens.fonts.body};` +
    `color-scheme:${tokens.dark ? "dark" : "light"}}` +
    `.from-app h1,.from-app h2,.from-app h3{font-weight:700;letter-spacing:0;text-transform:none}` +
    `.from-app.tickets-page main{padding-block:1.25rem 3rem}`;
  return {
    theme,
    css,
    faces: tokens.faces,
    ground: themeColor(theme, DESIGN_COLORS.background),
    scheme: tokens.dark ? "dark" : "light",
  };
}

/** The render context a page's helpers take: a page of one locale, with no site page under it. */
function contextOf(input: TicketsPageBase, changesAt: (instant: number) => void) {
  const site = formPageLook(input.snapshot);
  const look = input.fromApp ? { ...site, theme: appLook(input.fromApp.theme).theme } : site;
  const { theme: _own, ...rest } = input.snapshot;
  const snapshot: LayoutSnapshot = { ...rest, ...(look.theme ? { theme: look.theme } : {}) };
  const ctx: RenderContext = {
    snapshot,
    site: look.site,
    event: snapshot.event,
    pages: snapshot.pages ?? [],
    data: input.data,
    locale: snapshot.locale,
    timeZone: snapshot.event.timeZone,
    now: input.now,
    moment: "before",
    path: "/",
    query: new URLSearchParams(),
    alternates: [],
    settings: designSettings(look.site.design.settings),
    origin: "",
    urls: input.urls,
    assets: { ...input.assets },
    frames: "live",
    t: input.t,
    format: eventTimeFormat(snapshot.locale, snapshot.event, input.now),
    report() {},
    changesAt,
  };
  return { ctx, theme: look.theme };
}

/** `t` of a message whose `{name}`s the page's script fills: each kept as it is. */
const template = (t: Translate, message: Parameters<Translate>[0], names: readonly string[]) =>
  t(message, Object.fromEntries(names.map((n) => [n, `{${n}}`])));

/** The document around a page's main content. */
function documentOf(
  input: TicketsPageBase,
  ctx: RenderContext,
  theme: ReturnType<typeof formPageLook>["theme"],
  page: "checkout" | "order" | "ticket",
  title: string,
  main: Child,
  data: unknown,
): string {
  const { site } = formPageLook(input.snapshot);
  const t = ctx.t;
  const logo = mediaImage(ctx, site.logoId, { width: 240 });
  const icon32 = iconUrl(ctx, site.iconId, 32);
  const icon180 = iconUrl(ctx, site.iconId, 180);
  const app = input.fromApp
    ? appLook(input.fromApp.theme, themeFontFiles(input.fromApp.theme, ctx))
    : null;
  const script = page === "checkout" ? ctx.assets.checkout : ctx.assets.tickets;
  // An app's page loads the fonts of the app's theme and none of the website's: a role the app
  // draws in the system's font is drawn so here.
  const fontFiles = app ? {} : themeFontFiles(theme, ctx);
  const faces = app ? app.faces : themeFonts(theme, fontFiles);
  const fonts = faces.map((f) => fontFaceRule(f, ctx.urls, ctx.assets)).join("");
  const css =
    (ctx.assets.css
      ? fonts + themeCss(theme, fontFiles) + pageCss
      : fonts + designCss + blockCss(["form@1"]) + themeCss(theme, fontFiles) + pageCss) +
    (app?.css ?? "");
  return `<!doctype html>${String(
    <html
      lang={ctx.locale}
      class={app ? "tickets-page from-app" : "tickets-page"}
      data-motion={theme?.motion ?? "full"}
      data-page={page}
      data-odeon-locale={ctx.locale}
    >
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        {/* In an app, the first paint is the app's ground, before the stylesheet arrives: no
            white page between the app and the checkout. */}
        {app ? (
          <>
            <meta name="color-scheme" content={app.scheme} />
            <style>{raw(`html{background:${app.ground};color-scheme:${app.scheme}}`)}</style>
          </>
        ) : null}
        <title>{title === site.title ? title : `${title} · ${site.title}`}</title>
        <meta name="robots" content="noindex" />
        {page === "checkout" ? null : <meta name="referrer" content="no-referrer" />}
        <meta name="theme-color" content={themeColor(theme, DESIGN_COLORS.background)} />
        {icon32 && icon180 ? (
          <>
            <link rel="icon" type="image/png" sizes="32x32" href={icon32} />
            <link rel="apple-touch-icon" href={icon180} />
          </>
        ) : null}
        {faces.map((font) => (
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
        {script ? <script type="module" src={`${ctx.urls.assets}${script}`} /> : null}
      </head>
      <body>
        <a class="skip" href="#main">
          {t(messages.navSkip)}
        </a>
        {/* In an app, the in-app browser's bar stands where the event's would. */}
        {app ? null : (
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
        )}
        <main id="main">
          <div class="tp">
            {main}
            <noscript>
              <p class="tp-note">{t(m.noscript)}</p>
            </noscript>
          </div>
        </main>
        {/* An app's page has no chrome of the website's, the attribution included. */}
        {app || input.whiteLabel ? null : (
          <footer class="tp-built">
            <Attribution t={t} />
          </footer>
        )}
        <script type="application/json" id={`odeon-${page}`}>
          {raw(dataJson(data))}
        </script>
      </body>
    </html>,
  )}`;
}

/** The live region and the alert every page has, which the script fills. */
function Notices() {
  return (
    <>
      <div class="visually-hidden" role="status" aria-live="polite" data-tp-live />
      <div class="tp-alert" role="alert" tabindex={-1} data-tp-alert hidden />
    </>
  );
}

/** A session as the basket shows it: its title, when and where. */
function sessionLabel(ctx: RenderContext, s: SessionItem) {
  const when = s.startsAt
    ? ticketWhen(ctx.locale, ctx.timeZone, s.startsAt, true, +ctx.now)
    : undefined;
  const place = s.placeId ? ctx.data.get("places", s.placeId)?.name : undefined;
  return { title: s.title, ...(when ? { when } : {}), ...(place ? { place } : {}) };
}

/** The strings of the checkout's script, each `{name}` kept for it. */
function checkoutStrings(t: Translate) {
  return {
    free: t(m.free),
    quantity: t(m.quantity),
    less: template(t, m.less, ["type"]),
    more: template(t, m.more, ["type"]),
    remove: t(m.remove),
    removeSession: template(t, m.removeSession, ["session"]),
    sessionGone: t(m.sessionGone),
    holding: t(m.holding),
    continue: t(m.continue),
    basketEmptied: t(m.basketEmptied),
    undo: t(m.undo),
    releasing: t(m.releasing),
    released: t(m.released),
    releasedApp: t(m.releasedApp),
    releaseStarted: t(m.releaseStarted),
    fewLeft: t(m.fewLeft),
    inCheckout: t(m.inCheckout),
    soldOut: t(m.soldOut),
    comingSoon: t(m.comingSoon),
    ended: t(m.ended),
    heldFor: template(t, m.heldFor, ["time"]),
    heldAnnounce: template(t, m.heldAnnounce, ["minutes"]),
    expired: t(m.expired),
    line: template(t, m.line, ["quantity", "type"]),
    total: t(m.total),
    taxIncluded: template(t, m.taxIncluded, ["tax"]),
    missing: template(t, m.missing, ["lines"]),
    stockShort: t(m.stockShort),
    stockShortLine: template(t, m.stockShortLine, ["type", "available"]),
    stockShortConfirm: t(m.stockShortConfirm),
    stockShortKeep: t(m.stockShortKeep),
    soldOutLines: template(t, m.soldOutLines, ["lines"]),
    busy: t(m.busy),
    rateLimited: template(t, m.rateLimited, ["minutes"]),
    tooManyHeld: t(m.tooManyHeld),
    chooseOne: t(m.chooseOne),
    salesClosed: t(m.salesClosed),
    belowMinimum: t(m.belowMinimum),
    lineUnavailable: template(t, m.lineUnavailable, ["type"]),
    lineMin: template(t, m.lineMin, ["type", "count"]),
    lineMax: template(t, m.lineMax, ["type", "count"]),
    lineNotOnSale: template(t, m.lineNotOnSale, ["type"]),
    lineEnded: template(t, m.lineEnded, ["type"]),
    lineCancelled: template(t, m.lineCancelled, ["type"]),
    testUnavailable: t(m.testUnavailable),
    failed: t(m.failed),
    offline: t(m.offline),
    holder: template(t, m.holder, ["n"]),
    pay: t(m.pay),
    paying: t(m.paying),
    checkFields: t(m.checkFields),
    holdLost: t(m.holdLost),
    attemptsExhausted: t(m.attemptsExhausted),
    paymentUnavailable: t(m.paymentUnavailable),
    paymentRefusedTest: template(t, m.paymentRefusedTest, ["message"]),
    alreadyPaid: t(m.alreadyPaid),
    seeOrder: t(m.seeOrder),
    required: t(m.required),
    invalidEmail: t(m.invalidEmail),
    acceptRequired: t(m.acceptRequired),
    codeApply: t(m.codeApply),
    codeChecking: t(m.codeChecking),
    codeApplied: template(t, m.codeApplied, ["code"]),
    codeRemoved: t(m.codeRemoved),
    codeInvalid: t(m.codeInvalid),
    codeRate: template(t, m.codeRate, ["minutes"]),
    codePercent: template(t, m.codePercent, ["value"]),
    codeSubtract: template(t, m.codeSubtract, ["amount"]),
    codeSet: template(t, m.codeSet, ["amount"]),
    codeNone: t(m.codeNone),
    codeMaxPerOrder: template(t, m.codeMaxPerOrder, ["count"]),
    codeValidUntil: template(t, m.codeValidUntil, ["date"]),
    priceWas: t(m.priceWas),
    priceWithCode: template(t, m.priceWithCode, ["code"]),
    codeLine: template(t, m.codeLine, ["type"]),
    codeLimit: template(t, m.codeLimit, ["type", "available"]),
    codeLost: t(m.codeLost),
    belowMinimumCode: t(m.belowMinimumCode),
    codeUpdating: t(m.codeUpdating),
    codeOrderUpdated: template(t, m.codeOrderUpdated, ["code"]),
    codeOrderRemoved: t(m.codeOrderRemoved),
    discount: template(t, m.discount, ["code"]),
    validOn: template(t, m.validOn, ["days"]),
  };
}

/** The messages of the form rules' codes, as a form says them, for the buyer's form. */
function fieldMessages(t: Translate) {
  return Object.fromEntries(
    Object.entries(FIELD_MESSAGES).map(([code, message]) => [code, t(message)]),
  );
}

/**
 * `/tickets`: see the file's comment. A type of the `edition` or `days` scope shows with a
 * quantity; the sessions in the basket are the script's to draw, from the data block.
 */
export function renderCheckoutPage(input: CheckoutPageInput): TicketsPageResult {
  let nextChange = Number.POSITIVE_INFINITY;
  const { ctx, theme } = contextOf(input, (at) => {
    nextChange = Math.min(nextChange, at);
  });
  const { t } = ctx;
  const { catalog } = input;
  const now = input.now.getTime();
  const open = catalog.open && Boolean(catalog.currency);
  const currency = catalog.currency ?? "EUR";
  // The public types only: one that needs a code (in the feed) or is hidden (never in it) comes to
  // the script from the code's check, so the page, the same for every visitor, holds neither.
  const types = (ctx.data.list?.("ticket-types") ?? [])
    .filter(
      (x) => x.kind !== "addon" && !x.requiresCode && (x as { hidden?: boolean }).hidden !== true,
    )
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const passes = open
    ? types.filter((x) => x.scope !== "session" && (!x.saleUntil || Date.parse(x.saleUntil) > now))
    : [];
  for (const x of passes) {
    for (const at of [x.saleFrom, x.saleUntil]) {
      const instant = at ? Date.parse(at) : Number.NaN;
      if (instant > now) ctx.changesAt?.(instant);
    }
  }
  const sessions: Record<string, unknown> = {};
  if (open) {
    for (const [id, prices] of Object.entries(catalog.sessions)) {
      const s = ctx.data.get("sessions", id);
      if (!s) continue;
      sessions[id] = { ...sessionLabel(ctx, s), types: prices };
    }
  }
  const days = (list: readonly string[]) => {
    try {
      return new Intl.ListFormat(ctx.locale, { type: "conjunction" }).format(
        list.map((d) => ticketDay(ctx.locale, ctx.timeZone, d, +ctx.now)),
      );
    } catch {
      return list.join(", ");
    }
  };
  const price = (amount: number) =>
    amount === 0 ? t(m.free) : moneyText(ctx.locale, amount, currency);
  const questions = catalog.questions.filter((q) => q.type !== "step");
  const data = {
    eventId: catalog.eventId,
    editionId: catalog.editionId,
    locale: ctx.locale,
    timeZone: ctx.timeZone,
    open,
    ...(catalog.test ? { test: true } : {}),
    currency,
    api: input.api,
    orderBase: input.orderBase,
    types: Object.fromEntries(
      types.map((x) => [
        x.id,
        {
          name: x.name,
          scope: x.scope,
          price: x.price,
          ...(x.minPerOrder ? { min: x.minPerOrder } : {}),
          ...(x.maxPerOrder ? { max: x.maxPerOrder } : {}),
          ...(x.personalized ? { personalized: true } : {}),
        },
      ]),
    ),
    sessions,
    questions: questions.map((q) => ({
      key: q.key,
      type: q.type,
      ...(q.required ? { required: true } : {}),
      ...(q.options ? { options: q.options.map((o) => o.value) } : {}),
      ...(q.min !== undefined ? { min: q.min } : {}),
      ...(q.max !== undefined ? { max: q.max } : {}),
      ...(q.showIf ? { showIf: q.showIf } : {}),
    })),
    strings: checkoutStrings(t),
    fieldMessages: fieldMessages(t),
    banner: pluralAttrs(ctx, m.basketBanner),
  };
  const title = t(m.checkoutTitle);
  const main = !open ? (
    <>
      <h1>{title}</h1>
      <p class="tp-note">{t(m.closed)}</p>
    </>
  ) : (
    <>
      <h1>{title}</h1>
      {/* Where the buyer is: the script marks the current step. */}
      <ol class="tp-steps" aria-label={t(m.steps)} data-tp-steps hidden>
        <li data-tp-progress="pick">{t(m.stepTickets)}</li>
        <li data-tp-progress="details">{t(m.stepDetails)}</li>
        <li>{t(m.stepPayment)}</li>
      </ol>
      <p class="tp-note tp-test" data-tp-test hidden>
        {t(m.testMode)}
      </p>
      <Notices />
      <section class="tp-code" data-tp-code-box hidden>
        <details class="tp-code-details" data-tp-code-details>
          <summary>{t(m.codeTitle)}</summary>
          <form class="tp-field-row form-fields" novalidate data-tp-code-form>
            <div class="form-field">
              <label for="tp-code">{t(m.codeLabel)}</label>
              <p class="form-help" id="tp-code-help">
                {t(m.codeHelp)}
              </p>
              <input
                type="text"
                id="tp-code"
                name="code"
                maxlength={60}
                autocomplete="off"
                autocapitalize="characters"
                spellcheck={false}
                aria-describedby="tp-code-help"
              />
            </div>
            <p class="tp-actions">
              <button type="submit" class="tp-ghost" data-tp-code-apply>
                {t(m.codeApply)}
              </button>
            </p>
          </form>
        </details>
        <div class="tp-code-applied tp-note" data-tp-code-applied hidden>
          <p>
            <strong data-tp-code-name />
            <br />
            <span class="tp-muted" data-tp-code-effect />
          </p>
          <button type="button" class="tp-ghost" data-tp-code-remove>
            {t(m.codeRemove)}
          </button>
        </div>
      </section>
      <section class="tp-card tp-reserving" data-tp-step="reserving" hidden>
        <p class="tp-reserving-text" role="status">
          <span class="tp-spinner" aria-hidden="true" />
          <span>
            <strong>{t(m.reserving)}</strong>
            <br />
            <span class="tp-muted">{t(m.reservingNote)}</span>
          </span>
        </p>
      </section>
      <section class="tp-card" data-tp-step="pick" aria-labelledby="tp-pick-title" hidden>
        <h2 id="tp-pick-title">{t(m.pickTitle)}</h2>
        <div class="tp-session-list" data-tp-sessions aria-label={t(m.sessionTickets)} />
        {passes.length ? (
          <section class="tp-session" aria-labelledby="tp-passes-title">
            <h3 id="tp-passes-title">{t(m.passes)}</h3>
            <ul class="tp-list">
              {passes.map((x) => {
                const id = `tp-q-${x.id}`;
                return (
                  <li class="tp-type" data-tp-type={x.id}>
                    <div>
                      <span class="tp-type-name" id={`${id}-name`}>
                        {x.name}
                      </span>
                      {x.days?.length ? (
                        <p class="tp-type-meta">{t(m.validOn, { days: days(x.days) })}</p>
                      ) : null}
                      {x.description ? <p class="tp-type-meta">{x.description}</p> : null}
                      <p class="tp-type-meta tp-type-price" data-tp-price>
                        {price(x.price)}
                      </p>
                    </div>
                    <p class="tp-qty">
                      <label for={id} class="visually-hidden">
                        {x.name}: {t(m.quantity)}
                      </label>
                      <button
                        type="button"
                        class="tp-step"
                        data-tp-by="-1"
                        aria-controls={id}
                        aria-label={t(m.less, { type: x.name })}
                        disabled
                      >
                        <span aria-hidden="true">−</span>
                      </button>
                      <input
                        type="number"
                        id={id}
                        value="0"
                        min="0"
                        max={String(x.maxPerOrder ?? 10)}
                        step="1"
                        inputmode="numeric"
                        data-tp-qty={x.id}
                        aria-describedby={`${id}-state`}
                      />
                      <button
                        type="button"
                        class="tp-step"
                        data-tp-by="1"
                        aria-controls={id}
                        aria-label={t(m.more, { type: x.name })}
                      >
                        <span aria-hidden="true">+</span>
                      </button>
                    </p>
                    <p class="tp-type-state" id={`${id}-state`} data-tp-state hidden />
                  </li>
                );
              })}
            </ul>
          </section>
        ) : null}
        <section class="tp-session" aria-labelledby="tp-unlocked-title" data-tp-unlocked hidden>
          <h3 id="tp-unlocked-title">{t(m.codeUnlocked)}</h3>
          <ul class="tp-list" data-tp-unlocked-list />
        </section>
        <p class="tp-muted" data-tp-empty>
          {t(m.empty)}
        </p>
        <div data-tp-short hidden />
        {/* Kept in view at the bottom while the list scrolls: the total, Continue, and emptying. */}
        <div class="tp-foot">
          <p class="tp-total" data-tp-estimate hidden>
            <span>
              {t(m.total)}
              <br />
              <small class="tp-muted">{t(m.taxNote)}</small>
            </span>
            <b data-tp-estimate-amount />
          </p>
          <p class="tp-actions">
            <button type="button" class="cta" data-tp-hold data-busy-text={t(m.holding)}>
              {t(m.continue)}
            </button>
            <button type="button" class="tp-quiet" data-tp-empty-basket hidden>
              {t(m.emptyBasket)}
            </button>
          </p>
        </div>
      </section>
      <section class="tp-card" data-tp-step="details" aria-labelledby="tp-order-title" hidden>
        <h2 id="tp-order-title">{t(m.orderTitle)}</h2>
        <p class="tp-held" data-tp-held hidden>
          <span data-tp-held-text />
        </p>
        <div data-tp-lines />
        <p class="tp-actions">
          <button type="button" class="tp-ghost" data-tp-change>
            {t(m.change)}
          </button>
          <button type="button" class="tp-quiet" data-tp-release aria-expanded="false">
            {t(m.release)}
          </button>
        </p>
        <div class="tp-release" data-tp-release-ask hidden>
          <p id="tp-release-text">{t(m.releaseAsk)}</p>
          <p class="tp-actions">
            <button
              type="button"
              class="tp-ghost"
              data-tp-release-confirm
              aria-describedby="tp-release-text"
            >
              {t(m.releaseConfirm)}
            </button>
            <button type="button" class="cta" data-tp-release-keep>
              {t(m.releaseKeep)}
            </button>
          </p>
        </div>
        <form class="tp-form form-box" novalidate data-tp-form aria-labelledby="tp-details-title">
          <div class="form-fields">
            <h2 id="tp-details-title">{t(m.detailsTitle)}</h2>
            <FieldView
              ctx={ctx}
              id="tp-email"
              field={{
                key: "email",
                type: "email",
                label: t(m.email),
                help: t(m.emailHelp),
                required: true,
              }}
              error={undefined}
              infoTag="h3"
            />
            <FieldView
              ctx={ctx}
              id="tp-name"
              field={{ key: "name", type: "text", label: t(m.name), required: true }}
              error={undefined}
              infoTag="h3"
            />
            <fieldset class="form-field form-group" data-tp-holders hidden>
              <legend>{t(m.holdersTitle)}</legend>
              <div class="form-fields" data-tp-holder-list />
            </fieldset>
            {questions.map((q) => (
              <FieldView
                ctx={ctx}
                id={`tp-question-${q.key}`}
                field={q}
                error={undefined}
                infoTag="h3"
              />
            ))}
            {catalog.terms ? (
              <section class="form-field" aria-labelledby="tp-terms-title">
                <h3 id="tp-terms-title">{t(m.terms)}</h3>
                <div class="tp-terms" tabindex={0} role="region" aria-labelledby="tp-terms-title">
                  <Markdown ctx={ctx} text={catalog.terms} />
                </div>
              </section>
            ) : null}
            <FieldView
              ctx={ctx}
              id="tp-accept"
              field={{
                key: "acceptTerms",
                type: "checkbox",
                label: t(m.acceptTerms),
                required: true,
              }}
              error={undefined}
              infoTag="h3"
            />
            <p class="tp-muted">{t(m.noWithdrawal)}</p>
            <p class="tp-total">
              <span>{t(m.total)}</span>
              <span>
                <b data-tp-total />
                <br />
                <small class="tp-muted" data-tp-tax />
              </span>
            </p>
            <p class="tp-actions">
              <button
                type="submit"
                class="cta"
                data-tp-pay
                data-free-text={t(m.getFree)}
                data-pay-text={catalog.orderButtonLabel || t(m.pay)}
              >
                {catalog.orderButtonLabel || t(m.pay)}
              </button>
            </p>
            <p class="tp-held-by-pay" aria-hidden="true" data-tp-held-echo hidden />
          </div>
        </form>
      </section>
    </>
  );
  const html = documentOf(input, ctx, theme, "checkout", title, main, data);
  return {
    html,
    ...(Number.isFinite(nextChange) ? { nextChange: new Date(nextChange).toISOString() } : {}),
  };
}

/** The strings of the order and ticket pages' script. */
function orderStrings(t: Translate) {
  return {
    orderCode: template(t, m.orderCode, ["code"]),
    ticketOf: template(t, m.ticketOf, ["n", "count"]),
    loading: t(m.loading),
    notFound: t(m.notFound),
    confirming: t(m.confirming),
    stateHeld: t(m.stateHeld),
    statePending: t(m.statePending),
    stateExpired: t(m.stateExpired),
    stateCancelled: t(m.stateCancelled),
    backToTickets: t(m.backToTickets),
    paidIntro: template(t, m.paidIntro, ["email"]),
    ticketsTitle: t(m.ticketsTitle),
    ticketHolder: template(t, m.ticketHolder, ["name"]),
    qrLabel: template(t, m.qrLabel, ["type"]),
    ticketCancelled: t(m.ticketCancelled),
    ticketBlocked: t(m.ticketBlocked),
    testTicket: t(m.testTicket),
    testMode: t(m.testMode),
    share: t(m.share),
    shareText: template(t, m.shareText, ["type"]),
    copied: t(m.copied),
    shareLink: t(m.shareLink),
    calendar: t(m.calendar),
    editHolder: t(m.editHolder),
    holderName: t(m.holderName),
    save: t(m.save),
    cancel: t(m.cancel),
    saved: t(m.saved),
    receipt: t(m.receipt),
    receiptNumber: template(t, m.receiptNumber, ["number"]),
    receiptDate: template(t, m.receiptDate, ["date"]),
    receiptSeller: t(m.receiptSeller),
    receiptTaxId: template(t, m.receiptTaxId, ["id"]),
    receiptTax: template(t, m.receiptTax, ["rate", "tax", "gross"]),
    refundReceipt: t(m.refundReceipt),
    refundOf: template(t, m.refundOf, ["number"]),
    refundTotal: t(m.refundTotal),
    refundTax: template(t, m.refundTax, ["rate", "tax", "gross"]),
    total: t(m.total),
    line: template(t, m.line, ["quantity", "type"]),
    print: t(m.print),
    saveToApp: t(m.saveToApp),
    saveToAppNote: t(m.saveToAppNote),
    backToApp: t(m.backToApp),
    backToAppNote: t(m.backToAppNote),
    returningToApp: t(m.returningToApp),
    returnByButton: t(m.returnByButton),
    receiptDiscount: template(t, m.receiptDiscount, ["amount", "code"]),
    free: t(m.free),
    failed: t(m.failed),
    offline: t(m.offline),
    required: t(m.required),
    findSent: t(m.findSent),
    findRate: t(m.findRate),
    invalidEmail: t(m.invalidEmail),
    ...passStrings(t),
  };
}

/** The strings of a pass's bookings, on its page and the order page. */
function passStrings(t: Translate) {
  return {
    passBookings: t(m.passBookings),
    passNoBookings: t(m.passNoBookings),
    passUsesLeft: template(t, m.passUsesLeft, ["left", "max"]),
    passUnlimited: t(m.passUnlimited),
    passNoOverlap: t(m.passNoOverlap),
    passSessions: t(m.passSessions),
    passNoSessions: t(m.passNoSessions),
    passManage: t(m.passManage),
    passBookedWith: t(m.passBookedWith),
    book: t(m.book),
    bookSession: template(t, m.bookSession, ["session"]),
    booking: t(m.booking),
    booked: template(t, m.booked, ["session"]),
    cancelBooking: t(m.cancelBooking),
    cancelBookingOf: template(t, m.cancelBookingOf, ["session"]),
    bookingCancelled: template(t, m.bookingCancelled, ["session"]),
    closesAt: template(t, m.closesAt, ["date"]),
    sessionBooked: t(m.sessionBooked),
    sessionCancelled: t(m.sessionCancelled),
    sessionClosed: t(m.sessionClosed),
    sessionNotOpen: template(t, m.sessionNotOpen, ["date"]),
    sessionNoUses: t(m.sessionNoUses),
    sessionOverlaps: template(t, m.sessionOverlaps, ["session"]),
    sessionSoldOut: t(m.sessionSoldOut),
    bookFailedAlready: t(m.bookFailedAlready),
    bookFailedRate: template(t, m.bookFailedRate, ["minutes"]),
    bookFailedPass: t(m.bookFailedPass),
    bookFailedUnavailable: t(m.bookFailedUnavailable),
    bookFailedCheckedIn: t(m.bookFailedCheckedIn),
  };
}

/** "Find my orders": an email field and a button, which the script sends. */
function FindOrders({ ctx }: { ctx: RenderContext }) {
  const { t } = ctx;
  return (
    <details class="tp-find" data-tp-find-box>
      <summary>{t(m.findTitle)}</summary>
      <div class="tp-find-body">
        <p class="tp-muted">{t(m.findIntro)}</p>
        <form class="tp-field-row form-fields" novalidate data-tp-find>
          <FieldView
            ctx={ctx}
            id="tp-find-email"
            field={{ key: "email", type: "email", label: t(m.email), required: true }}
            error={undefined}
            infoTag="h3"
          />
          <p class="tp-actions">
            <button type="submit" class="tp-ghost">
              {t(m.findSend)}
            </button>
          </p>
        </form>
        <p role="status" class="tp-muted" data-tp-find-status />
      </div>
    </details>
  );
}

/** The data block of the order and ticket pages. */
function orderData(input: OrderPageInput, ctx: RenderContext, kind: "order" | "ticket") {
  return {
    kind,
    token: input.token,
    eventId: input.eventId,
    locale: ctx.locale,
    timeZone: ctx.timeZone,
    api: input.api,
    orderBase: input.orderBase,
    ticketBase: input.ticketBase,
    checkout: input.checkout,
    strings: orderStrings(ctx.t),
  };
}

/** `/order/{token}`: see the file's comment. */
export function renderOrderPage(input: OrderPageInput): TicketsPageResult {
  const { ctx, theme } = contextOf(input, () => {});
  const { t } = ctx;
  const main = (
    <>
      <h1 data-tp-title>{t(m.orderTitle)}</h1>
      <Notices />
      <div data-tp-order aria-busy="true">
        <p class="tp-muted">{t(m.loading)}</p>
      </div>
      <FindOrders ctx={ctx} />
    </>
  );
  return {
    html: documentOf(
      input,
      ctx,
      theme,
      "order",
      t(m.orderTitle),
      main,
      orderData(input, ctx, "order"),
    ),
  };
}

/** `/ticket/{token}`: one ticket, with a view or a manage token. */
export function renderTicketPage(input: OrderPageInput): TicketsPageResult {
  const { ctx, theme } = contextOf(input, () => {});
  const { t } = ctx;
  const main = (
    <>
      <h1 data-tp-title>{t(m.ticketTitle)}</h1>
      <Notices />
      <div data-tp-order aria-busy="true">
        <p class="tp-muted">{t(m.loading)}</p>
      </div>
      <FindOrders ctx={ctx} />
    </>
  );
  return {
    html: documentOf(
      input,
      ctx,
      theme,
      "ticket",
      t(m.ticketTitle),
      main,
      orderData(input, ctx, "ticket"),
    ),
  };
}
