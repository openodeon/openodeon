/**
 * The site's own page counters on a page.
 *
 * A page of a site whose `measurement` is on gets a JSON data block, `script#odeon-insights`, with
 * what its hits name, and one module, `assets.insights`, which posts them to the site's own origin
 * (`/_/hit`). The partners' logos and links carry `data-odeon-partner` (the sponsors block), and the
 * module finds the map's frames by `[data-odeon-map]`. The page view names the page's id and the
 * path the page was served at, so a detail page counts both under its parent page and by its own
 * address.
 *
 * A caller that passes no `assets.insights` counts nothing: the editor's preview and a draft
 * preview never count as a visit. The 404 page counts nothing either.
 */
import type { StatKind } from "@openodeon/schema";
import { raw } from "hono/html";
import { dataJson } from "./head.tsx";
import { ticketUrls } from "./trackers.tsx";
import type { RenderContext } from "./types.ts";
import { absoluteUrl } from "./url.ts";

/** The id of the data block the insights module reads. */
export const INSIGHTS_ID = "odeon-insights";

/** The entity a detail page shows, counted as a `view` with the page view. */
export interface InsightsView {
  k: Extract<StatKind, "participant" | "activity" | "place" | "article">;
  id: string;
}

/**
 * What the module reads: the page, the path it was served at, the entity of a detail page, the
 * ticket shops' addresses.
 */
export interface InsightsConfig {
  page: string;
  /**
   * The page's path as this site serves it, locale prefix included, with no query: `/`,
   * `/fr/`, `/fr/artistes/nina`. The route the renderer matched, so its canonical spelling.
   */
  path: string;
  view?: InsightsView;
  tickets: string[];
}

/** The data block and the module, at the end of `<body>`, or nothing. */
export function Insights({ ctx, view }: { ctx: RenderContext; view?: InsightsView | undefined }) {
  if (!ctx.assets.insights || ctx.preview || !ctx.site.measurement || !ctx.page) return null;
  const config: InsightsConfig = {
    page: ctx.page.id,
    path: absoluteUrl({ origin: "", event: ctx.event }, ctx.locale, ctx.path),
    ...(view ? { view } : {}),
    tickets: ticketUrls(ctx),
  };
  return (
    <>
      <script type="application/json" id={INSIGHTS_ID}>
        {raw(dataJson(config))}
      </script>
      <script type="module" src={`${ctx.urls.assets}${ctx.assets.insights}`} />
    </>
  );
}
