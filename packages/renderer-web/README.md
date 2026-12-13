# @openodeon/renderer-web

The website renderer: one path of a site to an HTML document. Hono JSX rendered to a string, no client framework. The website serves its pages with it, and the admin's site editor previews with the same renderer.

The renderer is pure. The snapshot, the data, the clock, the strings and every URL prefix are inputs. It imports no Node module and no core binding, so it runs in Node (the site) and in the browser (the admin). `test/browser.test.ts` bundles it for the browser and fails on a Node import.

## Rendering a path

```ts
import { createSiteData, renderSite, routeFeeds, splitLocale } from "@openodeon/renderer-web";

const { locale, path, redirect } = splitLocale(pathname, event);   // event: defaultLocale, enabledLocales
if (redirect) return redirect301(redirect + search);
const snapshot = await webSnapshot(locale);                        // surface "web"
await sync(routeFeeds(snapshot, path));                            // the feeds this path may read
const result = renderSite({
  snapshot,
  data: createSiteData({
    query: (q) => JSON.parse(collection(q).resolve(JSON.stringify(q), context)),
    items: (feed) => (feed === "forms" ? forms : undefined),         // see "Forms" below
  }),
  path,
  query: url.searchParams,
  now,
  moment: JSON.parse(core.moment(JSON.stringify(snapshot.event), now.toISOString())).moment,
  origin: "https://festival.example",
  urls: { media: "/_/media", assets: "/_/assets/" },
  assets: { js: "site.3f2a.js", fonts: { "inter.woff2": "fonts/inter.9c1d.woff2" } },
  t: createI18n("site", locale, snapshot.strings).t,
  translate: (l) => createI18n("site", l).t,
  promos: { draw: core.drawPromos, seed: randomBytes(4).readUInt32BE(0) },   // see "Promos" below
});
```

### Who does what

| Step | Caller | Renderer |
|---|---|---|
| Host, event, preview token | all of it | |
| Locale prefix | `splitLocale(pathname, event)`: which locale, the rest of the path, and the `301` for `/FR/x`, `/{defaultLocale}/x` and `/fr` | |
| Snapshot | picks the web snapshot of that locale | |
| Feeds | syncs `routeFeeds(snapshot, path)` before rendering, since rendering is synchronous | |
| Moment | `core.moment(event, now)`, or the one `?as=` forces in a preview | hides blocks placed for other moments, with the children of a hidden section |
| Trailing slash, empty segment | | `301` to the one spelling |
| Slug in another case or another locale | | `301` to the slug in this locale, for pages and for items (items need `data.inLocale`) |
| The home page's own slug | | `301` to the root of the locale |
| Pages and detail pages | | `/{page}` and `/{page}/{item}` through `site.detailPages`, where a page holds the detail pages of one type or one custom collection (the site document refuses more, `detailPageClashes`); a custom item's `{item}` is `{slug of its title}-{first 8 hex characters of its id}` (`collectionItemSegment`), found by the id prefix, and any other spelling redirects to that one |
| Organizer redirects | | only where the path is otherwise a 404 |
| 404 | plain text for an unknown host or a site that is not published | the 404 page with the chrome, status 404 |
| Headers, cache, ETag | from `status`, `location`, `cacheQuery`, `noStore`, `usesWhen`, `nextChange` | |

`redirect` from `splitLocale` and `location` from `renderSite` differ in one way: `location` is complete (preview base, locale prefix, query), while `redirect` is the path after the preview base, and the caller adds the base and the request's query.

### `renderSite(input): RenderResult`

```ts
interface RenderInput {
  snapshot: LayoutSnapshot;        // a web snapshot: site, navigation, theme, pages
  data: SiteData;
  path: string;                    // after the preview base and the locale prefix: "/", "/programme"
  query?: URLSearchParams | string | Record<string, string>;
  now: Date;
  moment: "before" | "during" | "after" | "open";
  origin: string;                  // canonical host, "https://festival.example"; "" keeps head URLs relative
  urls: { media: string; assets: string };   // "/_/media" and "/_/assets/"; the admin passes "/v1/media-files" and "/admin/assets/site/"
  assets?: { js?: string; css?: string; fonts?: Record<string, string> };
  preview?: { base: string; as?: Moment };   // "/_/preview/{token}", and the forced moment carried on links
  frames?: "live" | "placeholder"; // placeholder: no iframe to another site (the editor's preview)
  t: Translate;                    // site strings in the snapshot's locale
  translate?: (locale: string) => Translate | undefined;   // for the language banner's text
  promos?: { draw: DrawPromos; seed: number };               // the core's drawPromos and this render's seed
  onError?: (error: RenderError) => void;
}

interface RenderResult {
  status: 200 | 301 | 404;
  html: string;                    // "" with 301
  location?: string;               // with 301
  kind: "page" | "participant" | "place" | "article" | "notFound" | "redirect";
  pageId?: string;                 // the page, or the page a detail page lives under
  cacheQuery: string;              // "day=2027-07-10&page=2": the query of the cache key
  noStore: boolean;                // `sent` or `error` in the query
  usesWhen: boolean;               // the page holds a query with `when`
  nextChange?: string;             // the next instant a block changes by the clock alone: a form closes
  errors: RenderError[];           // blocks that threw and rendered nothing
  promos?: { shown: boolean; nextChange?: string };   // the page has promo slots: see "Promos"
}
```

A block that throws renders nothing, is reported through `onError` and listed in `errors`. The rest of the page renders.

### The data accessor

```ts
interface SiteData {
  query(query: DataQuery): unknown[];                        // the core's resolver, at the render's `now`
  get<F extends FeedName>(feed: F, id: string): FeedItems[F] | undefined;
  bySlug<F extends "participants" | "places" | "articles">(feed: F, slug: string): FeedItems[F] | undefined;
  inLocale?(locale: string): SiteData | undefined;           // the same edition in another locale
}
```

`createSiteData({ query, items?, inLocale? })` builds one from a query resolver. It indexes ids and slugs on first use, from `items(feed)` or from `query({ source: feed })`. Make one per render, or keep one while its feeds have not changed.

- Feeds hold public items only, so a draft is simply absent and a link to it renders nothing.
- `inLocale` gives the `hreflang` links of detail pages, their entries in the sitemap, the language switcher's address on a detail page, and the redirect of an item's slug in another locale. Without it those are left out and such a slug is a 404.
- `forms` is a feed without a query source: see "Forms" below.
- `media` is read on nearly every page. A media item's `url` is its address on the API. The renderer keeps the last three segments (`{org}/{media}/{signature}`) and writes them under `urls.media`.

### Forms

A `form` block shows a published form of the event by id (`ctx.data.get("forms", formId)`, a `FormItem`: the `Form` of the schema flattened to the page's locale). `forms` is a feed but not a source of `DataQuery`, so the core's resolver cannot list it and `createSiteData` reads it from `items` alone:

```ts
const feeds = routeFeeds(snapshot, path);              // holds "forms" when the page has a form block or a form link
await sync(feeds);
const forms = feeds.includes("forms") ? formsFeedItems(locale) : [];   // the synced `forms` feed's items, flattened like any feed
createSiteData({ query, items: (feed) => (feed === "forms" ? forms : undefined) });
```

- `items(feed)` answering `undefined` falls back to `query({ source: feed })` for every other feed. For `forms` it means no form: the block renders nothing, as it does for a draft or a deleted form.
- A `form` link resolves against the same items: to `formPath(form)`, `/form/{key}` under the locale's prefix, while the form is in the feed, and to nothing otherwise.
- The block posts to `{preview base}/_/forms/{id}` with the form's fields under their keys and the handler's own controls: `_next` (the page to come back to), `_pow` (the solved challenge), `_hp` (the honeypot), `_locale` (the page's locale, which the handler forwards to the server), `_source` (`web`) and `_consent` (the consent box, when the form has a consent text). A `multiselect` posts one input per chosen option under the field's key.
- The handler always answers with a redirect to `_next`, never to another origin (`form-action 'self'` covers a post's redirects): plus `sent={key}`, or `error={key}` with `reason=verify | rate | closed | server` or `fields=` from `encodeFieldErrors(errors)` of `@openodeon/schema` (`key:code` pairs, `FORM_ERROR_CODES`, the consent box under `FORM_CONSENT_KEY`), and the fragment `#form-{key}-error` or `#form-{key}`. Nothing the visitor typed goes in the address. A result with `sent` or `error` is `noStore`.
- With `sent={key}` the block shows the form's `successMessage` and, when the form has one, its button: an `https://` address as it is (`httpsUrl`), a path of the site (`sameOriginPath`) through `href`, and none for any other address.
- A form with a `redirectUrl` leaves from its sent page. `formRedirect(ctx)` gives the page's head the address (`HeadModel.refresh`, a `<meta http-equiv="refresh" content="0;url=…">`): the `redirectUrl` of the first form block on the page whose key `sent` names, when it is `https://`, and nothing in a preview. `renderFormPage` writes the same tag for its form, except with `source=app`. Under the message the block shows `p.form-forward[data-odeon-form-forward]`, a sentence and a "Continue" link to the address, in place of the button. Nothing of the request names the address.
- Still on `sent={key}`: With `reason=closed`, or once the form's `closesAt` is at or before `now`, it shows `closedMessage` in place of the fields. A form that closes later calls `ctx.changesAt(instant)`, and the earliest is the result's `nextChange`: the site keeps no copy of the page past it, in its cache or in `Cache-Control`, as it does for a promo's `nextChange`.
- The rules the runtime applies while a form is filled in, which elements show (`formVisibleKeys`) and what is wrong with an answer (`formFieldError`), are `form-rules.ts` of `@openodeon/schema`, which the runtime bundles and the server's `validateSubmission` applies too.

### Promos

A promo is a sponsor's image with a link, from the `promos` feed (`PromoItem`), shown by a `promo@1` block, through the list of a lineup, a schedule or a places block (slots `lineup`, `schedule`, `places`), and on a participant's, an activity's and a place's page (`participant`, `activity`, `place`). The website draws none of the apps' other slots: it has no page for a session, and no search, favorites or More screen (`session`, `search`, `favorites`, `more`). Which promo each slot shows is the Rust core's `drawPromos`, whose doc comment (`crates/core/src/promo.rs`) is the specification. The renderer holds no binding, so the caller passes it:

```ts
promos: { draw: core.drawPromos, seed: randomBytes(4).readUInt32BE(0) }   // napi on the site; wasm's drawPromos in the admin
```

- The page draws every slot in one call before it renders, in reading order: its blocks placed for the moment (`blockPromoRequests`; a block whose query names another edition holds none), or the detail page's one slot. A block or the detail template reads what was drawn from `ctx.promos` by its id (`detail` for the template).
- The site passes a fresh random seed for each render, so the page cache shows one minute's visitors the same promos. The admin's preview keeps one seed while the editor is open. Without `promos` a page shows none.
- `result.promos` is set when the page has slots: `shown` when one shows (the site then keeps the page a minute at most), `nextChange` the next instant a promo of its slots starts or stops (no copy may outlive it).
- `promos` is a feed but not a query source: `createSiteData` reads it from `items`, as `forms`. `routeFeeds` names it for a page with a `promo@1`, lineup, schedule or places block and for a participant's or a place's page; `dataFeeds` adds `forms` when a promo opens one.

Where list slots go, by presentation:

| Block | Presentation | Promos |
|---|---|---|
| `lineup` | `grid`, `directory` | before a row (the list is cut there, each part its own grid), or before a group when grouped |
| `lineup` | `list`, the wall of names | one above the wall (of each group when grouped): a promo never cuts the wall |
| `schedule` | `list` | before a session, or before a day's or a place's group |
| `schedule` | `timetable` | none: promos inside the timetable's grid are not built. One drawn as the list, because no session has a day, gets the list's |
| `schedule` | `agenda`, `calendar` | none: promos inside them are not built |
| `places` | `grid`, `list`, `map` | before a card or a row, or before a kind's group; under the map on `map` |

A filtered list (`data-odeon-filtered`) keeps only its first promo, which is above the list, while a pick leaves an item out, and none once nothing matches: the server for the request's picks, the runtime for the visitor's.

A promo (`src/promo-view.tsx`) is a `div.promo` holding the image alone, at the width of the content column and the image's own ratio, its `width` and `height` from the feed, variants `w480` to `w2560` and the original. A screen reader reads the image's alt text, and a linked image's alt text is the link's name (the place it leads to when the image has none). A `url` link opens in a new tab with `rel="sponsored noopener"`; an `entity` or `form` link is an ordinary link; a promo without a link, or whose link leads to nothing public, is the image alone. No class, attribute or address holds `ad`, `ads`, `banner` or `sponsor` as a word: `test/filter-lists.test.ts` checks the pages against the rules of EasyList, EasyPrivacy and uBlock Origin's lists that could hide a promo or block what it loads (`test/filter-lists/extract.txt`, refreshed with `node scripts/filter-lists.ts`).

### The form's own page

```ts
const { html, noStore, nextChange } = renderFormPage({ snapshot, form, data, base: "", path: `/form/${form.key}`, query, now, urls, assets, t });
```

`renderFormPage` draws one form on a page of its own: the event's name and logo in the bar, the form's `title` (else the event's name) as the page's `<h1>` (a step's title is then an `<h2>` and an `info` an `<h3>`, one level above those of a form block), its `intro` as markdown, and the form as the block draws it (`FormView` in `src/blocks/form.tsx`), posting `_source=link` to `{base}/_/forms/{id}` with `_next` set to `{base}{locale prefix}{path}`. No menu, no footer, no language switcher, no trackers and no page counters, whatever `assets` holds; always `noindex`. `snapshot` is the event's web snapshot when its site is published, and its app snapshot otherwise: the page takes the site's design and theme from the first, the published app's colours, corners, motion and icon from the second (`formPageLook`), and the built-in design's own look from the festival pack's default app. `data` holds `forms` and `media`. `nextChange` is the instant the form closes, while it is open: no copy of the page may be served past it.

The page reads two parameters of its own besides the outcome of a post, for an app that shows it in a web view:

| Parameter | Value | Effect |
|---|---|---|
| `source` | `app` | The form posts `_source=app`, and the page is drawn for a sheet whose bar shows the form's title (`html.form-page.form-app`): no bar, the `<h1>` visually hidden, the intro kept, the form without its card (no frame, no padding but the page's) on a page of one tone: `html`, `body`, the `theme-color` and what the fields sit on are `--bg`, and the controls are `--surface` under `--form-edge`, 3:1 against both. Its sent page never goes to the form's `redirectUrl`. Any other value is ignored |
| `theme` | `light`, `dark` | The page is drawn on a light or a dark ground whatever the look's own (`schemeTheme`): a look whose ground is already that keeps its colours; otherwise the grounds and the text are `APP_COLOR_PRESETS[theme]`, and the primary and the accent stay where they are 3:1 against the new ground |
| `sent`, `error`, `reason`, `fields` | | The outcome of a post, as on any page |

- `source` and `theme` are written into `_next`, so the page a post comes back to keeps them: `/form/{key}?source=app&theme=dark&sent={key}#form-{key}`. They are not `RENDER_QUERY_PARAMS`: no other page reads them, and the page cache never keys on them. `FormPageResult.cacheQuery` holds them after the outcome's parameters.
- An app knows the form was sent when its web view goes to an address whose query holds `sent={key}`. Every post comes back to `_next`, and with `source=app` the sent page stays on the message whatever the form's `redirectUrl`.
- An app asks whether closing would lose answers with `document.querySelector("[data-odeon-form-dirty]") !== null` (the hooks table below).
- A control that takes the focus keeps clear of the bottom edge, which an on-screen keyboard's top is: `html.form-page` has `scroll-padding-block-end: 4rem`, added to the controls' own `scroll-margin-block: 6rem 2rem`, whose first value keeps them clear of the sticky bar.
- The success button of a form whose `successButtonUrl` is a path shows only where the path leads somewhere: with a web snapshot and an empty `base`.

### The form in a state, for a preview

```ts
const { html } = renderFormPreview({
  form,                       // a FormItem: the form flattened to the locale shown
  snapshot,                   // a web or an app snapshot of that locale: the look, the event, the locale
  theme,                      // optional: a Theme in place of the snapshot's look
  surface: "page",            // "page" (the form's own page) or "block" (the form@1 block alone in a document)
  variant: "card",            // of the block: "card" or "inline"; heading and intro are the block's
  state: "errors",            // "filling" | "errors" | "sent" | "closed"
  errors: [{ key: "email", code: "email" }],   // with "errors"; none: the form could not be sent
  scheme: "dark",             // optional: as ?theme=
  app: true,                  // optional: as ?source=app
  open: "email",              // optional: the key of the element being edited; the runtime opens its step
  data, now, urls, assets, t,
});
```

`renderFormPreview` draws the same documents without a request and without a published site: nothing is read from an address and nothing is posted. `closed` is the form with a `closesAt` in the past. In a frame the runtime posts nothing and fetches no challenge, while steps, conditions and checks work, so a preview is filled in like the real form. The wrapper of every element carries `data-odeon-field="{key}"`, which a caller can outline.

### What a render depends on

- `RENDER_QUERY_PARAMS`: `day`, `month`, `page`, `season`, `tag`, `type`, `place`, `sent`, `error`, `reason`, `fields`, and up to five `tag.{kind}`. A visitor filter's pick is one value written `a,b` (`writeFilterPick`). The page cache keys on `cacheQuery(query)` and nothing else of the query. `q`, the text of a lineup's search box, is the client runtime's alone. A block that reads a new parameter adds it to the list in `src/query.ts`.
- `pageUsesWhen(page)`: whether a page holds a query with `when`, in any block and for any moment.
- `routeFeeds(snapshot, path)`: the feeds a path may read, from the snapshot alone. `dataFeeds(feeds, data)` adds those only the synced data names: the custom collections a map's features stand for, and the feeds a listed collection's references point at. The caller syncs them too.
- `detailFeedNames(snapshot)`: the feeds whose items have detail pages on the site (`participants`, `activities`, `places`, `articles` and `collection:<key>` as `site.detailPages` names them; a session has no page). The site reads them in every enabled locale for alternates and the sitemap, which also needs `collections` in the sitemap's own locale.
- `showsAt(block, moment)` and `visibleBlocks(blocks, moment)`.

### Fixed files

- `sitemapIndex({ snapshot, origin })`: `/sitemap.xml`.
- `sitemap({ snapshot, data, origin })`: `/sitemap-{locale}.xml`, for the snapshot's locale.
- `robotsTxt({ origin })`.
- `webManifest({ snapshot, data, urls })`: an object to serve as JSON.

### Redirect rules

`matchRedirect(rules, path)` is what the renderer runs. `normalizeRedirectFrom`, `normalizeRedirectTo` and `redirectProblems(rules)` are for the server and the admin: what an organizer types made a rule, and what is wrong with a list (a duplicate, a chain, a loop, a reserved path).

## Assets

| File | Source | Served at |
|---|---|---|
| Fonts | `assets/fonts/*.woff2` | `{urls.assets}fonts/{file}`, or the name `assets.fonts[file]` gives |
| Stylesheet | `stylesheet()` | inline by default, or `{urls.assets}{assets.css}` |
| Client runtime | `client/`, built to `dist/client/site.{hash}.js` | `{urls.assets}{assets.js}`, as an ES module |
| Trackers module | `client/trackers-entry.ts`, built to `dist/client/trackers.{hash}.js` | `{urls.assets}{assets.trackers}`, as an ES module, only on a page of a site with trackers |
| Insights module | `client/insights-entry.ts`, built to `dist/client/insights.{hash}.js` | `{urls.assets}{assets.insights}`, as an ES module, only on a page of a site whose `measurement` is on |

- CSS is inline by default: one `<style>` with the design's rules, the rules of the blocks on the page and the theme. It needs no build and no second request, a preview morph swaps it like any head element, and the site's content security policy allows inline styles. A build that wants the sheet cached writes `stylesheet()` to a hashed file and passes its name as `assets.css`. The page then links it and inlines only the theme's variables and `@font-face` rules.
- Without `assets.js` no script is emitted. Every page works without one.
- A theme's own font file (`fonts.displayFileId`, `fonts.bodyFileId`: a TrueType or OpenType file of the media library) wins over the family of its role: `themeFontFiles(theme, ctx)` finds the files that are in the `media` feed and are fonts, and the page declares each under `urls.media`, the site's own `/_/media`, for every weight (`font-weight:1 1000`), so a file of one weight is drawn as it is and a variable one along its axis. The app screen and a page opened from an app do the same with the app theme's files.
- A page preloads and declares only the fonts its theme uses. The eight families of `THEME_FONTS` are Latin subsets under the SIL Open Font License (the licence of each is beside its file). Other scripts fall back to system fonts through `unicode-range`. The files are the `latin` subsets of the Google Fonts builds, taken from the Fontsource packages at 5.3.0 (`@fontsource-variable/*`, and `@fontsource/*` for Archivo Black and Bebas Neue, which have one weight), 276 KB in all.
- No inline script is ever emitted. JSON-LD, the alternates, the trackers' configuration and what the page counters name are data blocks.
- Without `assets.trackers` a page tracks nothing and shows no consent banner, whatever the site holds. Pass it for real visits only: the admin's preview and a draft preview pass none. With it, a site that has trackers gets `script#odeon-trackers`, the banner (`[data-odeon-consent]`, hidden) and the module. The caller also has to allow the trackers' hosts in its policy: `trackerPolicy(snapshot.site.trackers)` of `@openodeon/schema` gives them.
- Without `assets.insights` a page counts nothing. With it, a page or detail page of a site whose `measurement` is on gets `script#odeon-insights` (`{ page, path, view?, tickets }`: the page's id, or the id of the page a detail page lives under, the path the page is served at with its locale prefix and without a query, the entity a detail page shows as `{ k, id }`, and the ticket shops' addresses) and the module, which posts to the site's own `/_/hit` and so needs nothing in the policy. A draft preview and the 404 page get neither, whatever the caller passes; the editor's preview passes none.

### Built assets

`pnpm --filter @openodeon/renderer-web build` writes `dist/client/`: `site.{hash}.js` (the runtime), `preview.{hash}.js` (the runtime and the editor's morph bridge, for the admin's preview frame), `site.{hash}.css` (`stylesheet()`), `fonts/{name}.{hash}.woff2` with each licence, and `manifest.json`. Names carry a hash of the content, so the files can be cached for good.

```ts
import { loadClientAssets } from "@openodeon/renderer-web/client-assets";   // Node only

const { dir, manifest } = loadClientAssets();   // { js, preview, trackers, insights, css, fonts: { "inter.woff2": "fonts/inter.3100e775e8.woff2" } }
renderSite({ ..., assets: { js: manifest.js, trackers: manifest.trackers, insights: manifest.insights, css: manifest.css, fonts: manifest.fonts } });   // serve `dir` under urls.assets
```

`client/README.md` describes the runtime, feature by feature, and the preview frame. `pnpm client:size` fails when `site.js` passes 20 KB gzipped, `trackers.js` 6 KB, or `insights.js` 2 KB.

## The design

One built-in design, `DESIGN_ID` (`"default"`). `designManifest` gives its colours (`DESIGN_COLORS`, the fallback of the theme's contrast check) and its settings (`DESIGN_SETTINGS`: `wideHeader`). `designSettings(settings)` reads a snapshot's settings leniently and `designSettingsProblems(settings)` says what a write should refuse. A snapshot that names another design renders with this one.

The theme sets these custom properties over the design's own: `--bg --surface --surface-2 --line --text --muted --primary --on-primary --accent --on-accent --radius --font-display --font-body`, and the foregrounds of its colours (`themeForegrounds`): `--primary-text --accent-text` for text and a label with its icon, `--primary-icon --accent-icon` for an icon or a mark alone. CSS draws `--primary` and `--accent` only as fills; `test/foregrounds.test.ts` refuses them as a foreground. Motion is `data-motion` on `<html>`. CSS uses logical properties only. `test/css.test.ts` refuses a physical one in the design, the theme and every block.

## Writing a block

A block is `src/blocks/<name>.tsx`, with its CSS in `src/blocks/<name>.css.ts` and its tests in `test/blocks/<name>.test.ts`. The registry already imports all 21 files. Nothing else needs a change.

```tsx
// src/blocks/hero.tsx
import { heroBlock } from "@openodeon/schema";
import { defineBlockRenderer } from "./contract.ts";
import { cx, LinkButton, MediaImage } from "./helpers.tsx";
import { heroCss } from "./hero.css.ts";

export default defineBlockRenderer({
  definition: heroBlock,
  css: heroCss,
  reads: [],                        // feeds besides the query's source and media
  render: ({ ctx, props, variant }) => (
    <section class={cx("band hero", `hero-${variant}`)}>
      {props.heading ? <h1 class="display">{props.heading}</h1> : null}
      <MediaImage ctx={ctx} id={props.imageId} priority />
      <LinkButton ctx={ctx} link={props.link} />
    </section>
  ),
});
```

```ts
// test/blocks/hero.test.ts
import { goldenBlock } from "../harness.ts";

goldenBlock("hero");                // every fixture in en, de and en-XA
```

Rules:

- The default export is `defineBlockRenderer(...)`. Every registered type is in `SUPPORTED_BLOCKS`.
- `props` is typed from the schema: the stored props with every translatable value as plain text (`BlockPropsOf<typeof heroBlock>`). `variant` is one of the definition's variants, the default one when the block names none or one this renderer does not know.
- Return one root element, or `null` to render nothing. The shell writes `data-block-id` on the root, so do not write it.
- A data block calls `queryItems(ctx, source, props.query, fallback)` and returns `null` when it is empty, the heading included. `tagGroups(ctx, items, kind, other)` puts items under the tags of a kind.
- A link that does not resolve renders nothing: `<LinkAnchor>` and `<LinkButton>` do that, and `resolveLink(ctx, link)` is null.
- A block's heading is an `<h2>` (`<BlockHeading text={props.heading} />`). A hero's is an `<h1>`. The shell promotes the page's first `<h2>` to `<h1 class="h2 …">` when no hero carries one, and turns every `<h1>` after the first into an `<h2>`. So style headings by class, never by tag.
- Images go through `<MediaImage>` or `mediaImage(ctx, id, options)`: same-origin variants, `srcset`, size attributes, the media item's own alt text. Pass `priority` to the one image a page opens with.
- Markdown goes through `<Markdown ctx text />`. Never write organizer text as HTML any other way.
- Times go through `<Time ctx instant format />`, in venue time.
- Internal addresses go through `href(ctx, path)`, `selfHref(ctx, params)` or `detailHref(ctx, feed, item)`. Never concatenate a path.
- Where a block frames another site, draw `<FramePlaceholder ctx url />` when `ctx.frames === "placeholder"`.
- Read nothing global: no `Date.now()`, no `location`, no `process`. The clock is `ctx.now`.
- Strings are `msg("site.block.<name>.<key>", "English")` in the block's own file, read with `ctx.t`. Catalogs are regenerated once, at merge.
- A hook for the runtime is a `data-odeon-*` attribute with a row in the table below and a name in `client/hooks.ts`. A control that only works with the runtime is rendered `hidden`, and the runtime shows it.
- CSS: logical properties only, the theme's tokens for every colour, class names prefixed with the block's name. Shared classes: `band`, `wrap`, `display`, `lede`, `meta`, `empty`, `small-heading`, `cta`, `cta-secondary`, `links`, `md`, `pager`, `frame-placeholder`, `filters`, `chips`, `filter-*` (`Filters` and `FilterEmpty`, `src/filters.tsx`), `quick` (`QuickView`), `promo` (`PromoView`), and `data-card` with `data-card-link` for a card that is one link.
- A block inside a `section` loses its own band padding and gutter (`.section-inner .wrap`): the section's own wrap keeps the page's. Do not rely on being full width.
- A block that holds a promo slot gives `promo`, which returns its request (`{ slot: "lineup", rows }` or `{ ..., groups }`) as the block will render, and renders what `ctx.promos` drew for its id (`listParts`, `groupPromo` of `src/promo-view.tsx`).
- Update goldens with `pnpm --filter @openodeon/renderer-web exec vitest -u test/blocks/<name>.test.ts`.

## The DOM contract of the client runtime

The runtime (`client/`, built separately) enhances this markup. Every page works without it, form posts excepted. The preview bundle relies on the same hooks. This table, `client/hooks.ts` and the tests of `client/test/` (which run the runtime over documents of the home page, where every block is) are one contract: a hook changes in all three.

### The shell

| Hook | Where | Meaning |
|---|---|---|
| `html.js` | set by the runtime | the menu button shows and the menu closes |
| `html[lang][data-motion]` | `<html>` | locale, `full`, `subtle` or `off` |
| `html[data-odeon-locale]` | `<html>` | the page's locale |
| `html[data-odeon-preview]` | `<html>` | the page is a preview |
| `html[data-page]` | `<html>` | `page`, `participant`, `place`, `article` or `notFound` |
| `[data-block-id]` | each block's root | the block's id in its page |
| `[data-odeon-region="header" \| "footer"]` | chrome | what a click selects in the editor |
| `#main` | `<main>` | the skip link's target |
| `button[data-odeon-menu][aria-expanded][aria-controls="site-nav"]` | header | opens `#site-nav`: set `aria-expanded`, `.is-open` on the nav and `.nav-open` on `<html>` |
| `nav[data-odeon-nav]#site-nav` | header | the menu |
| `button[data-odeon-submenu][aria-expanded][aria-controls]` | menu | opens the list it controls |
| `details[data-odeon-languages]` with `a[data-odeon-locale][hreflang]` | menu | the language switcher. A click is remembered as the visitor's choice |
| `script#odeon-alternates[type="application/json"]` | body | `{ locale, alternates: [{ locale, href, text?, action?, dismiss? }] }`, the text in the suggested language. Absent on a page without another locale |
| `[data-odeon-language-banner][hidden]` with `[data-odeon-language-text]`, `a[data-odeon-language-link]`, `button[data-odeon-language-dismiss]` | body | the banner the runtime fills and shows when a better language than the page's exists |
| `[data-odeon-preview-bar]` | body | the preview notice |
| `a[data-odeon-back]` with `[data-odeon-back-label]` | detail pages | the way back, which the runtime may point at the page the visitor came from |
| `[data-odeon-runtime]` | set by the runtime | an element the runtime added. The preview morph keeps it |

### Blocks the runtime enhances

| Hook | Block | Meaning |
|---|---|---|
| `[data-odeon-countdown="{ISO instant}"]` with `[data-odeon-countdown-clock][hidden]` and, per `[data-odeon-countdown-unit="days" \| "hours" \| "minutes"]`, `[data-odeon-countdown-value]` and `[data-odeon-countdown-label]` | `countdown` | The value on the block's root is the target. The runtime writes each unit's number (a started minute counts as one) and its label, which is the label's `data-{category}` for the number's `Intl.PluralRules` category in the page's locale (`data-zero`, `data-one`, `data-two`, `data-few`, `data-many`, `data-other`: the block writes the categories whole numbers take in the locale, and `data-other` is the fallback). It then removes `hidden` from the clock and keeps it current. Once the target has passed it sets `hidden` on the root, as the server renders nothing from then on. Without the runtime the block shows its heading, text and date. A countdown that also has a `seconds` unit (the app screen's) is written second by second in whole seconds left and is over under one second; a value with `data-odeon-countdown-pad="2"` has at least two digits, and a unit with `data-odeon-countdown-zero="hide"` is hidden at zero |
| `[data-odeon-carousel]` with `[data-odeon-carousel-track]`, `button[data-odeon-carousel-previous][hidden]`, `button[data-odeon-carousel-next][hidden]` | `image`, variant `carousel` | The track is a focusable row that scrolls sideways and snaps: its children are the slides. The runtime removes `hidden` from both buttons while the row has something to scroll, and a click moves the row one slide, around at both ends. Nothing plays by itself |
| `a[data-odeon-picture]` and, once per block, `dialog[data-odeon-viewer]` with `[data-odeon-viewer-position="{index} of {count}"][hidden]`, `[data-odeon-viewer-track]`, `button[data-odeon-viewer-previous][hidden]`, `button[data-odeon-viewer-next][hidden]` | `image` | Each image is a link to itself, whole and up to 1920 pixels wide. A plain click opens the dialog as a modal, full screen on black as in the apps: the runtime makes a slide of every such link of the block in the track, a row that scrolls sideways and snaps one picture a page, starts it on the picture clicked, and with several pictures shows the buttons (a click, or an arrow key, moves one picture, around at both ends) and the position line, written from the attribute's text. The dialog's own form, Escape and a click beside the picture close it. Without the runtime, and in a frame, the link is followed |
| `form[data-odeon-form="{form id}"][data-odeon-form-challenge="{url}"]` with `input[name="_pow"]`, `button[type="submit"][data-odeon-busy-text]` | `form` | `data-odeon-form` is the form's id: the runtime parks the values of the named controls under `odeon.form.{id}` in `sessionStorage` on submit, by control `name` (the form's field keys: a text, a lone checkbox's state, a radio group's chosen value, the chosen values of a group of checkboxes), never those whose name starts with `_`, and the step shown under `_step`. `data-odeon-form-challenge` is where it fetches the proof-of-work challenge: `{action}/challenge`, so `/_/forms/{id}/challenge`, under the preview base in a preview. It fetches on the first focus inside the form and writes `{challenge}:{n}` to `_pow` before the post goes out. Meanwhile the form is `aria-busy`, its submit and Back buttons `aria-disabled`, the submit button showing `data-odeon-busy-text`, and Back and Continue do nothing. A post that brings no page (no answer, a `204`) gives the form back after 30 s. The parked values are put back whenever a page shows the form again, with `?error` or without (a reload after a post that failed), and dropped where the form shows sent or closed |
| `form[data-odeon-form-dirty]` | `form`, set by the runtime | The visitor changed a control of the form (`input` or `change`), or the runtime put parked values back into it. Never removed from a form: the sent and the closed outcome hold no `form`. An app's sheet reads `document.querySelector("[data-odeon-form-dirty]") !== null` before it closes |
| `form[data-odeon-form-messages='{"required":"…", …}']` | `form` | The server's message for each error code the runtime can find (`FORM_ERROR_CODES` but `duplicate`), as JSON. A form that has it is `novalidate` and checked by the runtime: on Continue the answers of the step, on submit all of them (`formFieldError`). A refused element gets `p.form-field-error#{id}-error` with the message, `aria-invalid` on its controls and the message's id in `aria-describedby` (of the control, or of the group's `fieldset`), as the server renders a refused field; the first one takes the focus, in its step. Changing an answer removes its error |
| `[data-odeon-field="{key}"][data-odeon-field-type="{type}"]` with `[data-odeon-required]`, `[data-odeon-min]`, `[data-odeon-max]`, `[data-odeon-range-text]`, `[data-odeon-show-if="{key}"][data-odeon-show-in='["a","b"]']` | `form` | The wrapper of an element of the form, which holds its controls: its key, its type (a `FormFieldType`, or `consent` for the consent box, key `_consent`), whether an answer is required, a number's bounds with the message of one outside them, and the condition it shows under. The runtime applies the conditions on every change (`formVisibleKeys`): an element that does not show is `hidden` and its controls are `disabled` |
| `[data-odeon-form-step]`, in order, a `step` element's with `[data-odeon-field]` and a title `.form-step-title[tabindex="-1"]` (an `h3` in a page, an `h2` on the form's own); `[data-odeon-form-progress][hidden]` with `[data-odeon-form-progress-text="Step {step} of {total}"][tabindex="-1"]` and `[data-odeon-form-progress-bar]`; `button[data-odeon-form-back][hidden]`, `button[data-odeon-form-continue][hidden]` | `form` with `step` elements | The steps, all in the document. The runtime sets `data-odeon-form-stepped` on the form and shows one step, `hidden` on the others; a step whose condition hides it is skipped and not counted. It writes the progress line from the attribute's text, fills the bar with one `span[data-odeon-form-progress-step="done" \| "current" \| "todo"]` per step that counts, and shows them while two steps or more count. Back shows after the first step, Continue before the last, the submit button and the consent box on the last. Moving puts the focus on the step's title (described by the progress line), else on the progress line. Enter in a field of an earlier step continues. `data-odeon-form-step="open"` names the step a preview opens first |
| `[data-odeon-form-error][tabindex="-1"]`, id `form-{key}-error`, with `[data-odeon-form-error-text]` when it lists fields | `form`, after `?error={key}` | The error summary. The runtime puts the parked values back into the form (into each block that shows it), opens the step of the first control the server marked `aria-invalid` that shows with those answers, else the step parked, and focuses the summary, unless the browser already did for the fragment. A link of the summary to a field of another step opens that step. A field that does not show (its condition, or its step's) loses its error and its line of the summary, then and whenever it hides; a summary left without a line says `data-odeon-form-error-text`, the general sentence |
| `[data-odeon-form-closed="{form id}"]`, with `[data-odeon-form-error]` and the id `form-{key}-error` after `?error={key}&reason=closed` | `form`, closed | The closed notice in place of the fields. The runtime drops the parked values of that form and, after a refused post, focuses the notice |
| `[data-odeon-form-sent="{form id}"][tabindex="-1"]` | `form`, after `?sent={key}` | The success message in place of the form. The runtime drops the parked values of that form and focuses the message |
| `[data-odeon-filtered]` with `[data-odeon-filters]` holding `[data-odeon-filter-search][hidden]` with an `input`, the filters and `[data-odeon-filter-status][role="status"]` (a `p[hidden]` with `[data-odeon-filter-results][data-{category}]` and `a[data-odeon-filter-clear-all]`); a filter is `div.chips[data-odeon-filter="{param}"]` (layout `chips`) or `details[data-odeon-filter="{param}"][data-odeon-filter-name]` (layout `bar`) whose `summary` holds `[data-odeon-filter-label]` and `[data-odeon-filter-badge]` with the `data-{category}` forms of "{name}, # selected", and whose panel holds `a[data-odeon-filter-clear]`, `[data-odeon-filter-find][hidden]`, the options and `[data-odeon-filter-foot][hidden]` with `button[data-odeon-filter-show][data-{category}]`; an option is `a[data-odeon-filter-value][role="checkbox"][aria-checked]`, in a bar with `[data-odeon-filter-text]`, `[data-odeon-filter-count]` and `aria-disabled` without `href` when it keeps nothing; items are `[data-odeon-item][data-odeon-tags][data-odeon-days][data-odeon-types][data-odeon-places][data-odeon-name]`, with `[data-odeon-filter-group]` and `[data-odeon-filter-empty][role="status"]` holding `a[data-odeon-filter-clear-all]` | `lineup` with `filterByTagKind`, `filterByDay` or `search`; `schedule` with `filterByTagKind`; `activities` with `filterByType`, `filterByTagKinds`, `filterByDay`, `filterByPlace` or `search` | Visitor filters (CONTRACT.md, "Visitor filters"; `src/filters.tsx`). The parameters are `?type=`, `?tag.{kind}=` (one per tag kind of an activities block), `?tag=`, `?day=` and `?place=`, each a pick written `a,b`. Every item is rendered with the values it holds, space-separated (every tag filter reads `data-odeon-tags`); the server sets `hidden` on what the request's picks leave out and on a group left empty, writes each option's count (`filterCounts`), the controls' labels, the status line ("{n} results" and "Clear all", shown while a pick narrows the list and something is kept) and the empty state (`role="status"`, in the status line's place when nothing is kept). A timetable's filters are `[data-odeon-filter-undimmed]`: counted over the day shown, no option dimmed, since a pick holds across days. Each option is a link to the page with its value added or removed, "Clear" to the page without the filter's pick, "Clear all" without the block's. The runtime takes a plain click on an option, "Clear" or "Clear all" in place and writes all of it again, and the picks into the address with `replaceState`. It shows the search box and matches its text against `data-odeon-name` without case or accents, kept as `?q=`, which the server does not read. Text with a count is the element's `data-{category}` form (`Intl.PluralRules` of the page's locale, `#` for the number). A pick the block does not offer leaves the block whole. The agenda and the calendar draw the same filter without `data-odeon-filtered`: the runtime follows their links |
| `[data-odeon-shop="weezevent" \| "notikumi"]` holding an `iframe` | `tickets`, variant `shop` | The provider's checkout. The runtime sets the frame's `block-size` to the height the checkout reports and answers what it asks of the page: a scroll, a redirect to an https address for payment, and the page's origin and path. A message counts only from the frame's own window and the provider's origin. Without the runtime the frame keeps its height and scrolls, and the link under it opens the shop in a tab |
| `video[data-odeon-video]` with `button[data-odeon-video-toggle][data-pause-label][data-play-label][hidden]` in the same `<section>` | `hero`, variant `video` | The hero's video, rendered without `autoplay` and with `preload="none"`. The runtime plays it while the hero is in view, unless motion is off, the browser asks to save data or the connection is slow. While it plays the section has `data-odeon-playing`, which fades the video in over the photo, and the button is shown: it pauses and resumes, with `aria-pressed` and the label of its state |
| `[data-odeon-param="day"]` | `schedule`, variant `timetable` | The day tabs: the server renders by `?day=`. While one is on the page, the runtime follows the links of `day` filters |
| `a[data-odeon-quick]` and, once per block, `dialog[data-odeon-quick-dialog]` with `a[data-odeon-quick-open]` and `[data-odeon-quick-body]` | `lineup`, when participants have detail pages; `places` (variant `map`) and `map`, when a place or a custom item on the map has one | The quick view. A plain click on the link fetches the page it leads to, puts that page's `[data-odeon-detail]` in the body, points `data-odeon-quick-open` at the page and opens the dialog as a modal. A click on the backdrop or the dialog's own form closes it. A page that cannot be fetched is followed instead, and so is every link in a frame |
| `[data-odeon-detail]` | the detail page of a participant, an activity, a place, an article and a custom item | What the quick view takes of a detail page |
| `[data-session-id]` holding `time[datetime][data-odeon-time-end]` | `schedule` | The runtime sets `data-odeon-now` on a session from its start until its end, and removes it after, on the minute |
| `.schedule-scroll[data-odeon-axis="{ISO instant}"][data-odeon-axis-minutes]` | `schedule`, variant `timetable` | The ruler's start and its length. While now is on the ruler the runtime keeps a `.schedule-now[data-odeon-runtime]` line in the scroller, at `--m` minutes, and scrolls it into view once |

Ids of the form block: the section is `#form-{key}`, a control `#form-{key}-{field}` (`#form-{key}-consent` for the consent box), a group of radio buttons or checkboxes `#form-{key}-{field}` with its inputs `#form-{key}-{field}-{n}`, a field's help `…-help` and its error `…-error`, a step `#form-{key}-{step}` with its title `…-title`, the progress line `#form-{key}-progress` and the summary `#form-{key}-error`. A second block of the same form on a page adds its block id after the key.

### Hooks without a runtime feature

These work in CSS alone, or mark what a later enhancement or a script of the organizer's can find. The runtime reads none of them.

| Hook | Block | Meaning |
|---|---|---|
| `[data-card]` with one `a[data-card-link]` | `cards`, `lineup`, `news`, `places` | a card whose whole surface is its link, in CSS alone: the link's `::after` covers the card, and the card shows the focus ring. A card without a link has `data-card` only |
| `[data-odeon-frame-placeholder]` | `embed`, `video` | where a frame would be, in the editor's preview |
| `nav.schedule-days a[data-day="{YYYY-MM-DD}"][aria-current]` | `schedule`, variant `timetable` | the links between festival days. The timetable renders one day per request, the one `?day=` names, so the links are plain links to `?day=…` and each day is its own cached page |
| `nav.schedule-daynav` with `a.schedule-daynav-step[rel]` and `details.schedule-daymenu a[data-day][aria-current]` | `schedule`, variant `timetable`, more than 14 days | the compact day picker: the previous and next day, and every day by month in a `<details>`, all plain links to `?day=…` |
| `.agenda-month[data-month="{YYYY-MM}"]`, `.agenda-day[data-day]`, `.agenda-row[data-session-id]` | `schedule`, variant `agenda` | a month, a day and a session of the agenda; `nav.pager` pages it by `?page=` |
| `.calendar-month[data-month]`, `table.calendar-grid td[data-day] a[aria-current]`, `.calendar-day[data-day]` | `schedule`, variant `calendar` | the month shown, its days (links to `?month=…&day=…`) and the picked day's sessions; `nav.calendar-nav` steps through the months with sessions |
| `[data-group="{key}"]` | `schedule` | a group's heading: the day (`YYYY-MM-DD`) or the place id in the list, the day shown in the timetable |
| `.schedule-lane[data-place-id]` | `schedule`, variant `timetable` | a lane: the place's id, absent for sessions without a place |
| `[data-session-id]` | `schedule` | a session, in the list, on a lane and among the sessions without a time. On a lane its `style` holds `--m` (minutes from the start of the ruler), `--d` (minutes drawn) and `--row` |
| `[data-odeon-map][data-odeon-map-module]` holding `script[data-odeon-map-config]` | `places`, variant `map`; `map` | the map's frame, above its list: the module to import and the map's `MapConfig` as JSON (`src/map-config.ts`). Hidden without the runtime's `js` class |
| `[data-odeon-map-feature="{feature id}"]` with `button[data-odeon-map-show][hidden]` | `places`, variant `map`; `map` | a row of the list that is on the map: its feature's id (`place:{id}` for a place drawn without a feature), and its "Show on map" button, shown once the map is drawn. The module sets `data-odeon-map-selected` on the selected row |
| `li[data-place-id][data-lat][data-lng]` | `places`, variant `map` | each place's id, and its latitude and longitude when it has both, with a link to OpenStreetMap |
| `.places-group[data-kind]` | `places` | a group of places of one kind |
| `li.sponsors-logo[data-odeon-partner="{partner id}"]` | `sponsors` | a partner's logo and link: the page counters count an impression and a click by it |
| `div.promo[data-odeon-promo="{promo id}"][data-odeon-promo-slot="{slot}"]` | `promo`, `lineup`, `schedule`, `places`, a participant's and a place's page | a promo: the page counters count an impression and a click by its id and its slot. In a filtered list the runtime hides all but the first while a pick leaves an item out, and that one too when nothing matches |
| `img.link-logo` | item links, `faq`, `linkList`, the footer | the logo of the site a web link leads to, from logo.dev, on a site whose snapshot holds `logoDevToken`. The runtime removes one that failed to load |
| `li[data-availability="onSale" \| "comingSoon" \| "soldOut"]` | `tickets` | a ticket type's state (`onSale` when none is set) |

The runtime must work when `localStorage` and `sessionStorage` throw (the editor's sandboxed frame).

## The app screen

`@openodeon/renderer-web/app` draws one screen of an app snapshot as an HTML document, for the phone frame of the admin's app editor. It is a second renderer beside the website's, in `src/app/`: the apps draw natively, and each block here follows the SwiftUI view of the iPhone app (`apps/ios/Sources/BlockRegistry/Blocks`) by hand, as HTML and CSS. It is not the app: the browser draws it. openodeon Go shows the app itself.

```ts
import { appScreenFeeds, renderAppScreen } from "@openodeon/renderer-web/app";

const feeds = appScreenFeeds(snapshot, screenId); // sync these first
const { html, layout, heroFirst, errors } = renderAppScreen({
  snapshot, // an app snapshot
  screenId,
  data, // a `SiteData`, as for `renderSite`
  now,
  moment,
  query, // what was picked on the screen: a schedule's `day`, its `view`
  urls,
  assets, // `map`: the map module, when maps are drawn
  t, // the `app` catalog in the interface locale, with the snapshot's overrides
  promos, // { draw: drawPromos, seed }: the wasm core's and the seed the preview holds
  insets, // { top, bottom }: what the frame's bars cover of the screen, in points
});
```

- The document holds the screen's content and its own stylesheet, none of the website's. The bars over it (status, title, tabs) are the caller's, which reads `layout` (`blocks`, `schedule`, `map`, `empty`), `heroFirst` and `bar` (the buttons a schedule's screen has in the title bar) to draw them as the app does, and passes `insets`, what its bars cover of the screen: the content keeps clear of them and scrolls under them, and a hero that opens the screen runs up under the top ones. In the frame the document says how far it is scrolled (`odeon:scroll`), and opens at its top when it becomes another screen (`data-app-screen`).
- The theme is the app's: `src/app/tokens.ts` resolves the palette over the shell's colours, the radius, the spacing scale of the density (text keeps its size) and the fonts. One CSS pixel is one point.
- Fonts: `theme.fonts.display` draws the titles (`text()` of `largeTitle`, `title`, `title2`, `title3`, and what a block sets in `var(--font-display)`), `theme.fonts.body` everything else; a role without a family is the system font in the theme's `fontDesign`. The document declares the families the theme names, the website's files (`assets.fonts`), and the theme's own font files, and no other. The apps carry the same eight families as TrueType files in `apps/fonts`: each is the `.woff2` here decompressed (`fontTools`: `TTFont(file)`, `flavor = None`, `save`), the same glyphs under the same licence, whose text is beside it. A family added to `THEME_FONTS` needs its file in both places (`test/app/tokens.test.ts` checks).
- A block is one file, `src/app/blocks/<name>.tsx`, whose default export is `defineAppBlock(...)` (`src/app/contract.ts`). It returns one root element, or `null` when the app shows nothing. The shared views are in `src/app/ui.tsx`: headings, the card, pictures with the app's placeholder art, the favorite heart, filter chips, the button label, the empty state. A block that is a whole screen in the app (a schedule alone on its screen, a full map) also gives `screen`.
- Strings are the apps' own ids (`app.*`), declared with `msg` in the block's file.
- `tickets@1` in its `sale` style lists the `ticket-types` feed's passes and day tickets while the snapshot's event sells (`event.ticketsUrl`), as the app opens the block: nothing chosen, and none of the states the app asks the server about (few left, sold out, all in checkouts).
- Promos: `appContext` draws the screen's slots in one call (`appPromoRequests`). `promo@1` and the lists of the lineup, the schedule (not one day's list or grid) and the places draw them as on the website (`src/app/promo.tsx`), the image alone at the inset's width, as the apps draw it. The app screen has no detail screen, so the `participant`, `session`, `place` and `activity` slots are not drawn here, and no search or favorites screen, so neither are `search` and `favorites`. The More list is the admin's phone's, around the frame: `appMorePromo` draws its `more` slot alone and hands the frame the promo and its image.
- The frame runs the website's client runtime, so a block uses its hooks for what moves: the countdown, what is on now, the map. Visitor filters are drawn as the app opens them, the bar or the chips without picks, and the runtime does not filter them. A pick the screen is drawn by is a link to `selfHref(ctx, { day })`, a path under `/screens/` that the frame hands to the editor (`odeon:open`), which renders again with it in `query`.
- A link to a screen of the app is `/screens/<id>`. A link to an item, which the app opens on a detail screen, and a link to a public form or a `form@1` block's button, which the app opens as the form's own web page in a sheet (`{event.formsUrl}/{key}?source=app&theme=light|dark`, the address the app snapshot gives), are drawn and lead nowhere.

### Parity with the iPhone app

The iPhone app keeps a golden image of every app block fixture (`apps/ios/OpenodeonSnapshotTests`). `test/app/parity.test.ts` draws the same fixtures on the same stage in WebKit and compares:

```sh
APP_PARITY=1 pnpm vitest run test/app/parity.test.ts          # every block
APP_PARITY=schedule pnpm vitest run test/app/parity.test.ts   # one block
```

It writes each picture, a page with every pair side by side (`.parity/index.html`) and the figures (`.parity/report.json`), and fails when a block's height differs from the app's by more than 12 points or 4%. It needs Playwright's WebKit and a Mac's fonts, so it is not part of `pnpm test`. Run it after changing a block here or its view in the app; when the app's golden images are recorded again, run it whole.

`test/app/tokens.test.ts` holds the tokens against `ThemeEngine.swift` and runs with the other tests.

## Tests

- `test/render.test.ts`: behaviour of the shell.
- `test/pages.test.ts` and `test/golden/`: whole documents in `en`, `de` and `en-XA`, the home page, which holds every block, among them.
- `test/documents.ts`: the home page in the states the runtime acts on (before the edition, a carousel, a refused and an accepted form post). They have no golden file: `stateDocument(name)` renders one, and `pages.test.ts` checks each renders without an error.
- `client/test/`: the runtime with jsdom, over those documents.
- `test/blocks/<name>.test.ts` and `test/blocks/golden/<name>/`: every fixture of a block in the same locales.
- `test/harness.ts`: the schema's fixtures as a snapshot and feeds of any locale, resolved by the Rust core.
- `test/memory-data.ts`: `memoryData({ feeds, resolve?, locales? })`, a `SiteData` over arrays.
- `test/app/`: the app screen. `harness.ts` is the stage of the iPhone app's golden images; `blocks.test.ts` and `golden/` hold every fixture's HTML; `render.test.ts` the shell; `parity.test.ts` the comparison with the app.
