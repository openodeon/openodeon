/**
 * `@openodeon/renderer-web`: the website renderer. `renderSite` is the entry; the README says what
 * the caller does around it, how a block is written and which DOM hooks the client runtime uses.
 */
export {
  dataFeeds,
  detailFeedNames,
  pageQuery,
  renderSite,
  routeFeeds,
  stylesheet,
} from "./render.tsx";
export {
  renderFormPage,
  renderFormPreview,
  type FormPageInput,
  type FormPageResult,
  type FormPreviewInput,
  type FormScheme,
} from "./form-page.tsx";
export {
  renderCheckoutPage,
  renderOrderPage,
  renderTicketPage,
  type CheckoutPageInput,
  type OrderPageInput,
  type TicketsPageResult,
} from "./tickets-page.tsx";
export { checkoutHref, CHECKOUT_SESSION_PARAM } from "./ticketing.ts";
export { editionFeed, splitEditionFeed, WIDE_FEEDS } from "./editions.ts";
export type { MapConfig } from "./map-config.ts";
export {
  DETAIL_FEEDS,
  type DetailFeed,
  type FeedItems,
  type FeedName,
  type FormItem,
  type PageAlternate,
  type RenderAssets,
  type RenderContext,
  type RenderError,
  type RenderInput,
  type RenderPreview,
  type RenderResult,
  type RenderUrls,
  type ResolvedLink,
  type RouteKind,
  type SiteData,
  type SnapshotPage,
  type TicketCatalog,
  type WebSnapshot,
} from "./types.ts";
export { createSiteData, type SiteDataSource } from "./data.ts";
export type { DrawPromos, PromoDrawer } from "./promos.ts";
export type { Translate } from "./context.ts";
export { messages } from "./messages.ts";

// Routing helpers for the caller.
export {
  httpsUrl,
  isMoment,
  localePrefix,
  sameOriginPath,
  splitLocale,
  type LocaleSplit,
} from "./url.ts";
export {
  matchRedirect,
  normalizeRedirectFrom,
  normalizeRedirectTo,
  redirectPrefix,
  redirectProblems,
  type Redirect,
  type RedirectProblem,
  type RedirectProblemCode,
} from "./redirects.ts";

// What a render depends on.
export { cacheQuery, pageUsesWhen, RENDER_QUERY_PARAMS, showsAt, visibleBlocks } from "./query.ts";

// Fixed files.
export { robotsTxt, sitemap, sitemapIndex, webManifest } from "./sitemap.ts";

// The design and the theme.
export {
  DESIGN_COLORS,
  DESIGN_ID,
  DESIGN_SETTINGS,
  designManifest,
  designSettings,
  designSettingsProblems,
  type DesignSetting,
  type DesignSettings,
} from "./design/manifest.ts";
export {
  FONTS,
  themeFontFiles,
  themeTokens,
  type FontFace,
  type ThemeFontFile,
  type ThemeFontFiles,
} from "./design/theme.ts";

// Blocks.
export { BLOCK_RENDERERS, renderBlock, SUPPORTED_BLOCKS } from "./blocks/index.tsx";
export type { BlockPropsOf, BlockRenderer, BlockRenderProps } from "./blocks/contract.ts";
// The form block's outcome in the query, for the site's form handler.
export { type FormSource } from "./blocks/form.tsx";

// Links, media and markdown, for callers that build addresses the way pages do.
export { resolveLink } from "./links.ts";
export { iconUrl, mediaUrl } from "./media.ts";
export { markdownToHtml } from "./markdown.ts";
