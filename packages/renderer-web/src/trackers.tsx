/**
 * Trackers and the consent banner on a page.
 *
 * The renderer writes no vendor script. It writes what the site's trackers are, as a JSON data
 * block, the banner's markup with its texts, `hidden`, and one module of the renderer's own
 * (`assets.trackers`), which asks, remembers the answer and loads each vendor's script from the
 * vendor. A page of a site without trackers gets none of the three.
 *
 * A caller that passes no `assets.trackers` gets no tracking at all: the editor's preview and a
 * draft preview never count as a visit.
 */
import {
  consentCategories,
  TRACKER_KINDS,
  type BlockJson,
  type ConsentCategory,
  type Tracker,
} from "@openodeon/schema";
import { raw } from "hono/html";
import { dataJson } from "./head.tsx";
import { resolveLink } from "./links.ts";
import { messages } from "./messages.ts";
import { flatBlocks } from "./query.ts";
import type { RenderContext } from "./types.ts";

/** The id of the data block the trackers module reads. */
export const TRACKERS_ID = "odeon-trackers";

/** The trackers a page loads: those of a kind this renderer knows, with an id of its shape. */
export function pageTrackers(ctx: Pick<RenderContext, "site" | "assets">): Tracker[] {
  if (!ctx.assets.trackers) return [];
  return (ctx.site.trackers ?? []).filter((t) => {
    const kind = TRACKER_KINDS[t.kind] as
      | (typeof TRACKER_KINDS)[keyof typeof TRACKER_KINDS]
      | undefined;
    return kind?.pattern.test(t.value) === true;
  });
}

const httpsUrl = (value: unknown): value is string =>
  typeof value === "string" && /^https:\/\/[^\s/]/i.test(value);

/**
 * The addresses tickets are sold at: the links and shops of every tickets block of the site. A
 * click on a link to one of them is the `ticket_click` event.
 */
export function ticketUrls(ctx: Pick<RenderContext, "event" | "pages">): string[] {
  const out = new Set<string>();
  const add = (value: unknown) => {
    if (httpsUrl(value)) out.add(value);
  };
  const link = (value: unknown) => {
    const l = value as { kind?: string; url?: string } | undefined;
    if (l?.kind === "url") add(l.url);
  };
  for (const page of ctx.pages) {
    for (const block of flatBlocks(page.blocks as BlockJson[])) {
      if (!block.type.startsWith("tickets@")) continue;
      link(block.props.link);
      add(block.props.shop);
      for (const item of (block.props.items as { link?: unknown }[] | undefined) ?? []) {
        link(item.link);
      }
    }
  }
  return [...out];
}

const TEXT: Record<string, keyof typeof messages> = {
  analytics: "consentTextAnalytics",
  marketing: "consentTextMarketing",
  "analytics marketing": "consentTextBoth",
};
const CATEGORY: Record<
  ConsentCategory,
  { name: keyof typeof messages; hint: keyof typeof messages }
> = {
  analytics: { name: "consentAnalytics", hint: "consentAnalyticsHint" },
  marketing: { name: "consentMarketing", hint: "consentMarketingHint" },
};

/**
 * The data block, the banner and the module, at the end of `<body>`. The banner is `hidden`: the
 * module shows it to a visitor who has a choice left to make.
 */
export function Tracking({ ctx }: { ctx: RenderContext }) {
  const trackers = pageTrackers(ctx);
  if (!trackers.length) return null;
  const { t } = ctx;
  const categories = consentCategories(trackers);
  const config = {
    trackers: trackers.map(({ kind, value, host }) => ({ kind, value, ...(host ? { host } : {}) })),
    categories,
    tickets: ticketUrls(ctx),
  };
  const policy = resolveLink(ctx, ctx.site.privacyLink);
  return (
    <>
      <script type="application/json" id={TRACKERS_ID}>
        {raw(dataJson(config))}
      </script>
      {categories.length ? (
        <section class="consent" aria-labelledby="consent-title" data-odeon-consent="" hidden>
          <h2 class="consent-title" id="consent-title">
            {t(messages.consentTitle)}
          </h2>
          <p class="consent-text">
            {ctx.site.consentText || t(messages[TEXT[categories.join(" ")] ?? "consentTextBoth"])}
            {policy ? (
              <>
                {" "}
                <a href={policy.href} rel={policy.external ? "noopener" : undefined}>
                  {policy.label}
                </a>
              </>
            ) : null}
          </p>
          <ul class="consent-choices" data-odeon-consent-choices="" hidden>
            {categories.map((category) => (
              <li>
                <label>
                  <input type="checkbox" data-odeon-consent-category={category} />
                  <span>
                    <b>{t(messages[CATEGORY[category].name])}</b>
                    <small>{t(messages[CATEGORY[category].hint])}</small>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <p class="consent-actions">
            <button type="button" class="cta cta-secondary" data-odeon-consent-action="choose">
              {t(messages.consentChoose)}
            </button>
            <button type="button" class="cta cta-secondary" data-odeon-consent-action="save" hidden>
              {t(messages.consentSave)}
            </button>
            <button type="button" class="cta cta-secondary" data-odeon-consent-action="refuse">
              {t(messages.consentRefuse)}
            </button>
            <button type="button" class="cta cta-secondary" data-odeon-consent-action="accept">
              {t(messages.consentAccept)}
            </button>
          </p>
        </section>
      ) : null}
      <script type="module" src={`${ctx.urls.assets}${ctx.assets.trackers}`} />
    </>
  );
}

/** The footer's way back to the banner. Hidden: the module shows it when there is a choice. */
export function ConsentOpen({ ctx }: { ctx: RenderContext }) {
  if (!consentCategories(pageTrackers(ctx)).length) return null;
  return (
    <button type="button" class="colophon-consent" data-odeon-consent-open="" hidden>
      {ctx.t(messages.consentOpen)}
    </button>
  );
}
