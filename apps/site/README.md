# @openodeon/site

The public website of every event of an install. One process finds the event from the `Host` header, reads its published site and its data from the API server over HTTP, keeps them in memory and renders HTML with [`@openodeon/renderer-web`](../../packages/renderer-web/README.md). It has no database access and holds no secret.

```sh
ODEON_API_URL=http://localhost:3000 ODEON_SITE_EVENT=festival-demo pnpm --filter @openodeon/site dev
```

## Configuration

| Variable | Default | |
|---|---|---|
| `ODEON_API_URL` | required | Base URL of the API server, as the site reaches it |
| `ODEON_SITE_PORT` | `3001` | Port to listen on |
| `ODEON_SITE_EVENT` | none | Slug of the event served on a host that resolves to no event. For dev and single-site installs. A slug that several organizations use is logged as `site.config_invalid` and serves nothing |
| `ODEON_SITE_DATA_MAX_BYTES` | `268435456` | Bound on feed data held in memory. Past it the edition and locale least recently requested is dropped |
| `ODEON_SITE_PAGE_CACHE_MAX_BYTES` | `67108864` | Bound on rendered pages held in memory. `0` turns the page cache off |
| `ODEON_TRUSTED_PROXIES` | loopback and the private ranges | Addresses and CIDR ranges, comma-separated, of the proxies in front. Only they are believed about `X-Forwarded-Proto` |
| `ODEON_SITE_ADMIN_ORIGINS` | none | Origins, comma-separated, that may frame a draft preview and read `/_/host`. The admin's origin |

The fallback event is addressed by its slug (`slug=<slug>` on the pointer), because the server has no lookup from slug to event id. Slugs are unique per organization only, so when two organizations have an event with that slug the server answers `409 event_ambiguous`: the site logs `site.config_invalid` with `reason: "event_ambiguous"` at start (and again on each check of the pointer) and serves nothing on hosts that resolve to no event. Hosts with a domain of their own are not affected. `odeon doctor` reports it as a `site-event` warning, naming the organizations.

A proxy in front keeps the `Host` header and sets `X-Forwarded-For` and `X-Forwarded-Proto`. The site does not compress: the proxy does.

## What it answers

| Path | |
|---|---|
| `/healthz` | `{"status":"ok"}`, before the host is resolved |
| `/`, `/{locale}/`, `[/{locale}]/{page}`, `[/{locale}]/{page}/{item}` | Pages and detail pages |
| `/sitemap.xml`, `/sitemap-{locale}.xml`, `/robots.txt`, `/site.webmanifest`, `/favicon.ico` | Fixed files |
| `/_/assets/*` | The client runtime, the trackers and insights modules, the stylesheet and the fonts, under hashed names |
| `/_/media/*` | Media files, streamed from the server's `/v1/media-files/*` |
| `/form/{key}`, `/{locale}/form/{key}` | A public form on a page of its own, whether or not the site is published: `noindex`, `no-store` with `sent` or `error`, a plain 404 for a form that is not public |
| `/form/{eventId}/{key}`, `/form/{eventId}/{locale}/{key}`, `/form/{eventId}/_/forms/{id}[/challenge]` | The same and its posts, on a host that names no event (`ODEON_SITE_URL`): an event without a hostname of its own. One segment is a key, two a locale and a key. A 404 on an event's host |
| `/_/forms/{id}`, `/_/forms/{id}/challenge` | Form posts and their proof-of-work challenge, with or without a published site |
| `/_/hit` | A hit of the page counters, passed to the server's `/v1/hits?event=` with the event of the host, the visitor's address and the user agent; `204`, at most 1 KB |
| `/_/preview/{token}/…` | The draft of the token's event, with the same paths under it, forms included |
| `/_/host` | What this hostname serves: `{ host, eventId, canonicalHost, redirect }` |

A host no event answers at, and an event whose site is not published, get a plain-text 404 (`host_not_found`, `site_not_published`), but for a form's own page and form posts. When the server does not answer and the site holds nothing to serve, it says `503 site_unavailable` with `Retry-After`. These are technical statuses, not pages: a page needs a snapshot to render its chrome.

## Modules

| File | |
|---|---|
| `src/main.ts`, `src/config.ts` | The process: the environment, the listener, shutdown |
| `src/app.ts` | The routes, and what each response carries |
| `src/api.ts` | Every request the site makes of the server |
| `src/hosts.ts` | Host to event, with the cache of answers (10,000 names, an hour through an outage) |
| `src/refresh.ts` | When what the site holds is read again, and when a request waits for it |
| `src/data.ts` | Snapshots by name, the pointer per event and locale, `Collection`s per edition, locale and feed, the polling intervals, the memory bound |
| `src/live.ts` | The live stream of an edition: `feed`, `resync`, `layout`, reconnection |
| `src/time.ts` | The time key of a page and the next instant it can change |
| `src/cache.ts` | The page cache, entity tags, `Cache-Control` and its bound |
| `src/pages.ts` | One path to a response: locale, snapshot, feeds, time key, cache, renderer. The fixed files |
| `src/forms.ts` | The form post: the redirect target, the outcome in the address, what goes to the server, `_source` |
| `src/hits.ts` | The page counters' hit: nothing for a site that does not measure, the event added for the server |
| `src/media.ts` | `/_/media/*` |
| `src/assets.ts` | `/_/assets/*`: the renderer's client build, without the editor's preview script |
| `src/headers.ts` | The security headers, their preview variant, and the hosts a site's trackers add to the policy of its pages |
| `src/client-address.ts` | Trusted proxies, by the server's rule |

## How fresh a page is

- With the live stream of the edition up, a change in a feed or a publish reaches the site within about two seconds, and a request for a page the site holds makes no request of the server. A safety check of the pointer and of each feed runs at most once a minute.
- A check that is due runs behind the request, which is served what the site holds: a slow server slows no page the site has. A request waits for it when a change was announced, or when the server has confirmed nothing for two minutes (15 seconds without a stream), and never more than 2 seconds after that read began (the pointer first, then the feeds, then the catalog). So a suspension, an unpublish, a price or a moved domain whose event was lost shows within two minutes while the server answers in that time, and on a busy site in about one.
- One read of each thing is in flight at a time, and after one that failed the next is 5 seconds later at the earliest. While the server does not answer, the site serves from memory: pages and feeds for as long as it runs, a hostname's event for an hour, the checkout's catalog for two minutes. A page then renders without the catalog, and the checkout answers 503.
- Hostnames are asked again after 60 seconds, unknown ones after 10 (a request waits past 30), and the checkout's catalog after 60.
- Without a stream (`live_full`, `live_unavailable`, a dropped connection, a proxy that buffers) the pointer and each feed are checked on request, at most every 5 seconds.
- A request waits for a collection's first sync, however long the server takes, up to 10 seconds.
- A page with promo slots draws its promos with a fresh random seed per render (`drawPromos` of the core). Kept in the process, a page that shows one is rendered again after 60 seconds, so the weights hold over the day, and no page outlives the next instant a promo of its slots starts or stops: its `Cache-Control` `max-age` stops there too, and `stale-while-revalidate` is dropped when its window would cross it. A CDN that honours `Cache-Control` does the same; one set to keep pages longer than the header says shows a promo after its end and rotates slower, until it lets the page go.
- Rendered pages are kept by snapshot name, a counter of feed changes, the time key, the origin and the path with what the page reads of the query (`pageQuery`): a value that picks nothing shares the plain page's entry. The `ETag` is the sha256 of the HTML.
- The time key of every page is the edition's moment and the festival day, so a page changes at each day boundary: what `today`, `thisWeek` and `thisMonth` queries show, and the year a venue's dates name, change there. A page with any `when` query adds the last session start or end passed, and changes at the next one.

## Logs

One JSON object per line on standard output. Events: `site.listening`, `site.stopping`, `site.config_invalid`, `site.unavailable`, `site.host_failed`, `site.pointer_failed`, `site.feed_failed`, `site.feed_refused`, `site.live_down`, `site.data_dropped`, `site.block_failed`, `site.form_failed`, `site.hit_failed`, `site.error`.

## Tests

```sh
pnpm --filter @openodeon/site test
```

- `test/app.test.ts`, `test/data.test.ts` and `test/tickets.test.ts` run it against an API server in memory (`test/fake-server.ts`), where the test decides what the server says and when: hosts and custom domains, redirects, the page cache, drafts and previews, forms, headers. They need no database and no browser.
- The other files test one module each.

## Image

```sh
docker build -f apps/site/Dockerfile -t openodeon/site:dev .
```

The image holds the renderer's `dist/`, with `dist/client/`: the browser assets and the fonts' licences. The site does not start without that build: run `pnpm build` (or `pnpm --filter @openodeon/renderer-web build`) before `dev` or the tests.

## A form's own page

`serveFormPage` (`src/pages.ts`) reads the event's live web snapshot, and when the event has no published site, its app snapshot (`SiteStore.appSnapshot`, the pointer with `surface=app`), whose `event` and `forms` feed are the same. The web pointer is asked first, so a suspended organization answers the neutral page. `renderFormPage` of the renderer draws it in the site's design when there is a web snapshot, else in the published app's theme, else in the built-in design's own look.

The page's form posts `_source=link`, a page's form block `_source=web`. The site passes `link` on as the submission's `source` and anything else as `web`.
