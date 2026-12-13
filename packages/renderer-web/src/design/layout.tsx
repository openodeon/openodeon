/**
 * The document: `<html lang>`, the head, the skip link, the header bar with its menu, the
 * page, the footer. The hooks the client runtime relies on are the `data-odeon-*` attributes; the
 * README lists them.
 *
 * The menu button shows once the runtime marks `<html class="js">`. Without JavaScript the menu
 * is open under the bar.
 */
import { raw } from "hono/html";
import type { Child } from "hono/jsx";
import { Attribution } from "../attribution.tsx";
import { dataJson, Head, JsonLd, type HeadModel } from "../head.tsx";
import { LinkLogo } from "../link-logo.tsx";
import { messages } from "../messages.ts";
import { languageName, navModel, type NavModel } from "../nav.ts";
import { Picture } from "../picture.tsx";
import type { RenderContext, RouteKind } from "../types.ts";
import { hrefInLocale } from "../url.ts";
import { Insights, type InsightsView } from "../insights.tsx";
import { ConsentOpen, Tracking } from "../trackers.tsx";
import { fontType, fontUrl, themeFontFiles, themeFonts } from "./theme.ts";
import { pluralAttrs } from "../filters.tsx";
import { checkoutHref } from "../ticketing.ts";
import { ticketMessages } from "../tickets-messages.ts";

/**
 * The basket or held order of the edition's checkout, while the buyer has one (J4): a link the
 * runtime shows and fills from the stored basket (`client/basket-link.ts`), hidden as rendered so
 * every visitor gets the same page. The texts are its attributes: the count of tickets in each
 * plural form, and the time a hold has left. Beside it, Empty basket (while nothing is held), and
 * the note and Undo that follow it.
 */
function BasketLink({ ctx }: { ctx: RenderContext }) {
  return (
    <p
      class="basket-link-bar"
      data-odeon-basket={ctx.tickets!.eventId}
      data-emptied={ctx.t(ticketMessages.basketEmptied)}
      hidden
    >
      <a
        class="basket-link"
        href={checkoutHref(ctx)}
        data-odeon-basket-held={ctx.t(ticketMessages.heldBanner, { time: "{time}" })}
        {...pluralAttrs(ctx, ticketMessages.basketBanner)}
      />
      {/* Emptying (not a held order's: that is the checkout's "Cancel order"), and its Undo. */}
      <button type="button" class="basket-link-action" data-odeon-basket-empty hidden>
        {ctx.t(ticketMessages.emptyBasket)}
      </button>
      <span role="status" data-odeon-basket-note />
      <button type="button" class="basket-link-action" data-odeon-basket-undo hidden>
        {ctx.t(ticketMessages.undo)}
      </button>
    </p>
  );
}

/** The id of the data block holding the page's alternates, for the language banner. */
export const ALTERNATES_ID = "odeon-alternates";

function Menu({ ctx, nav }: { ctx: RenderContext; nav: NavModel }) {
  const current = nav.languages.find((l) => l.current);
  return (
    <nav class="menu" id="site-nav" aria-label={ctx.t(messages.navMain)} data-odeon-nav>
      <ul>
        {nav.items.map((item, i) =>
          item.href === null ? (
            <li class="has-children">
              <button
                type="button"
                class={item.current ? "current" : undefined}
                aria-expanded="false"
                aria-controls={`nav-sub-${i}`}
                data-odeon-submenu
              >
                {item.label}
              </button>
              <ul id={`nav-sub-${i}`}>
                {item.children.map((c) => (
                  <li>
                    <a
                      href={c.href}
                      aria-current={c.current ? "page" : undefined}
                      rel={c.external ? "noopener" : undefined}
                    >
                      {c.label}
                    </a>
                  </li>
                ))}
              </ul>
            </li>
          ) : (
            <li>
              <a
                href={item.href}
                aria-current={item.current ? "page" : undefined}
                rel={item.external ? "noopener" : undefined}
              >
                {item.label}
              </a>
            </li>
          ),
        )}
      </ul>
      {nav.button ? (
        // The phone's copy of the header button: under 900 pixels it leaves the bar for the menu.
        <a
          class="cta menu-cta"
          href={nav.button.href}
          rel={nav.button.external ? "noopener" : undefined}
        >
          {nav.button.label}
        </a>
      ) : null}
      {nav.languages.length ? (
        <details class="languages" data-odeon-languages>
          <summary aria-label={`${ctx.t(messages.navLanguages)}: ${current?.name ?? ""}`}>
            <svg aria-hidden="true" viewBox="0 0 24 24" width="16" height="16">
              <circle cx="12" cy="12" r="9" />
              <path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18" />
            </svg>
            {ctx.locale.toUpperCase()}
          </summary>
          <ul>
            {nav.languages.map((l) => (
              <li>
                <a
                  href={l.href}
                  hreflang={l.locale}
                  lang={l.locale}
                  data-odeon-locale={l.locale}
                  aria-current={l.current ? "true" : undefined}
                >
                  {l.name}
                </a>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </nav>
  );
}

/**
 * The page's alternates as a JSON data block, with the banner's text in each locale that has a
 * translator: `{ locale, alternates: [{ locale, href, text?, action?, dismiss? }] }`. The runtime
 * matches `navigator.languages` against it and fills the banner. Nothing on a page without
 * another locale.
 */
function Alternates({ ctx }: { ctx: RenderContext }) {
  const others = ctx.alternates.filter((a) => a.locale !== ctx.locale);
  if (others.length === 0) return null;
  const data = {
    locale: ctx.locale,
    alternates: others.map((a) => {
      const t = ctx.translate?.(a.locale);
      const language = languageName(a.locale);
      return {
        locale: a.locale,
        href: hrefInLocale(ctx, a.locale, a.path),
        ...(t
          ? {
              text: t(messages.languageBannerText, { language }),
              action: t(messages.languageBannerSwitch, { language }),
              dismiss: t(messages.languageBannerDismiss),
            }
          : {}),
      };
    }),
  };
  return (
    <>
      <script type="application/json" id={ALTERNATES_ID}>
        {raw(dataJson(data))}
      </script>
      <div class="language-banner" data-odeon-language-banner hidden>
        <p data-odeon-language-text />
        <a data-odeon-language-link href="" />
        <button type="button" data-odeon-language-dismiss />
      </div>
    </>
  );
}

export function Layout({
  ctx,
  head,
  kind,
  css,
  view,
  children,
}: {
  ctx: RenderContext;
  head: HeadModel;
  kind: RouteKind;
  /** The inline styles: the whole sheet, or the theme alone when the sheet is a file. */
  css: string;
  /** The entity a detail page shows, for the page counters. */
  view?: InsightsView | undefined;
  children: Child;
}) {
  const { t } = ctx;
  const nav = navModel(ctx);
  const brand = nav.brand.logo ? (
    <Picture image={nav.brand.logo} sizes="240px">
      <img
        src={nav.brand.logo.src}
        srcset={nav.brand.logo.srcset}
        sizes={nav.brand.logo.srcset ? "240px" : undefined}
        width={nav.brand.logo.width}
        height={nav.brand.logo.height}
        alt={nav.brand.name}
      />
    </Picture>
  ) : null;
  return (
    <html
      lang={ctx.locale}
      data-motion={ctx.snapshot.theme?.motion ?? "full"}
      data-page={kind}
      data-odeon-locale={ctx.locale}
      data-odeon-preview={ctx.preview ? "" : undefined}
    >
      <head>
        <Head ctx={ctx} head={head} />
        {themeFonts(ctx.snapshot.theme, themeFontFiles(ctx.snapshot.theme, ctx)).map((font) => (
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
        <JsonLd head={head} />
        {ctx.assets.js ? <script type="module" src={`${ctx.urls.assets}${ctx.assets.js}`} /> : null}
      </head>
      <body>
        <a class="skip" href="#main">
          {t(messages.navSkip)}
        </a>
        {ctx.preview ? (
          <p class="preview-bar" data-odeon-preview-bar>
            {t(messages.previewNote)}
          </p>
        ) : null}
        <Alternates ctx={ctx} />
        <header class={ctx.settings.wideHeader ? "bar bar-wide" : "bar"} data-odeon-region="header">
          <div class="bar-inner">
            <a class="brand" href={nav.brand.href}>
              {brand ?? <span>{nav.brand.name}</span>}
            </a>
            {nav.button ? (
              <a
                class="cta bar-cta"
                href={nav.button.href}
                rel={nav.button.external ? "noopener" : undefined}
              >
                {nav.button.label}
              </a>
            ) : null}
            <button
              type="button"
              class="menu-toggle"
              data-odeon-menu
              aria-expanded="false"
              aria-controls="site-nav"
            >
              <span class="menu-icon" aria-hidden="true" />
              <span class="menu-label">{t(messages.navMenu)}</span>
            </button>
            <Menu ctx={ctx} nav={nav} />
          </div>
        </header>
        {ctx.tickets && !ctx.preview ? <BasketLink ctx={ctx} /> : null}
        <main id="main">{children}</main>
        <footer class="colophon" data-odeon-region="footer">
          <div class="colophon-inner">
            <p class="colophon-name">{brand ?? nav.brand.name}</p>
            {nav.footer.html ? (
              <div class="md" dangerouslySetInnerHTML={{ __html: nav.footer.html }} />
            ) : null}
            {nav.footer.links.length ? (
              <nav aria-label={t(messages.navFooter)}>
                {nav.footer.links.map((l) => (
                  <a href={l.href} rel={l.external ? "noopener" : undefined}>
                    {l.external ? <LinkLogo ctx={ctx} url={l.href} /> : null}
                    {l.label}
                  </a>
                ))}
              </nav>
            ) : null}
            <ConsentOpen ctx={ctx} />
            {ctx.whiteLabel ? null : <Attribution t={t} />}
          </div>
        </footer>
        <Tracking ctx={ctx} />
        <Insights ctx={ctx} view={view} />
      </body>
    </html>
  );
}
