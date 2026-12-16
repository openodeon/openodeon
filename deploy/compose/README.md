# The Compose install

The reference install: Postgres, a one-shot `migrate` step, the API server, the website and Caddy in front. `odeon init` (see [the CLI](../cli/README.md)) sets it up from `.env.example`; `docker compose up -d` runs it. Every setting is a variable in `.env`, documented in [`.env.example`](.env.example).

## What this install is for

One host runs everything. That is the right shape for trying openodeon, for a small event, and for a team that already operates servers.

- **Size.** In the event-day load test this install, on 2 vCPU and 4 GB, held 10,000 apps and passed every release check, over HTTP/1.1 without TLS. With Caddy and TLS on a small machine the limit is the proxy's memory: a 2 GB edge held 5,000 live streams and was killed above that. Size the host for the streams you expect and cap them with `odeon limits set live_streams`.
- **No failover.** If the host or its disk fails, the websites, the API and the apps' sync are down until you bring it back. Nothing here restarts on another machine.
- **What you bring.** A mail provider for sign-in codes and ticket mails (`ODEON_SMTP_URL`), somewhere off the host for what `odeon backup` writes, a street tile archive if maps should show streets (`ODEON_MAP_TILES_SOURCE`), a logo.dev token for link logos, and CI runners to build the iOS and Android apps, a Mac with Xcode for iOS ([apps/build-agent](../../apps/build-agent/README.md)).
- **What you watch.** The host on event day, the disk, the certificates' rate limits (below) and the upgrades.

openodeon also runs installs for organizers and agencies, with the app builds, mail, maps, backups and event-day scaling done for them: openodeon Cloud, at [openodeon.com](https://openodeon.com), not open yet.

This page is the operator's guide to serving the websites of the install's events: DNS, Caddy, running behind another proxy or a CDN, certificates and the client's address.

## What listens where

| Service | Listens on | What |
|---|---|---|
| `caddy` (profile `caddy`) | `ODEON_CADDY_HTTP_PORT` (80) and `ODEON_CADDY_HTTPS_PORT` (443, TCP and UDP) on every interface | TLS, then the API host to the server and every other host to the site, but for app links and media |
| `server` | `127.0.0.1:ODEON_HTTP_PORT` (3000) | The API, the admin at `/admin`, `/internal/tls/ask` |
| `site` | `127.0.0.1:ODEON_SITE_HTTP_PORT` (3001) | The website of every event, by `Host` |
| `postgres` | `127.0.0.1:ODEON_PG_HOST_PORT` (55432) | For `psql` and backups from the host |

The server and the site are on loopback only. Use them for a trial without a domain (`ODEON_SITE_EVENT=<slug>` serves that event at `http://127.0.0.1:3001`), for tests, or for a proxy of your own on the same host.

`.env.example` turns Caddy on with `COMPOSE_PROFILES=caddy`. Remove that line to run without it.

## An external database

`ODEON_PG_HOST` points the migrate step and the server at a Postgres 17 elsewhere, such as AWS RDS, instead of the `postgres` service; `ODEON_PG_PORT`, `ODEON_PG_SSLMODE` and `ODEON_PG_SSLROOTCERT` go with it (RDS requires TLS: `no-verify`, or `verify-full` with RDS's certificate bundle as `ODEON_PG_SSLROOTCERT`). The database must exist, owned by `ODEON_PG_OWNER_USER`, which needs CREATEROLE and not superuser. `odeon` then never starts the `postgres` container, and runs psql, pg_dump and pg_restore in a throwaway container of the `pgclient` service (never started by `up`). A plain `docker compose up -d` starts the unused `postgres` service unless you add `--scale postgres=0`. Details in [the CLI](../cli/README.md#external-database).

`ODEON_PG_POOLER_PORT` names the port of a transaction pooler (PgBouncer) on that host, such as PlanetScale's 6432. The server then gets two addresses: `ODEON_DATABASE_URL` on the pooler's port, for every query, and `ODEON_DATABASE_DIRECT_URL` on `ODEON_PG_PORT`, for the one connection per process that listens for notifications. The migrate step and `odeon` stay on `ODEON_PG_PORT`. Without it both addresses are the same and the server runs as without a pooler. The server's role needs its statement timeouts set once: see [Behind a transaction pooler](../cli/README.md#behind-a-transaction-pooler).

## Setting up the hostnames

Pick:

- an **API host**, say `api.festival.example`. Set `ODEON_API_HOST=api.festival.example` and `ODEON_BASE_URL=https://api.festival.example`. The admin is at `https://api.festival.example/admin`. `odeon doctor` fails when the two disagree.
- optionally a **base domain** for platform hostnames, say `sites.festival.example`. Set `ODEON_SITE_BASE_DOMAIN`. Every event then answers at `{label}.sites.festival.example`, the label being its slug (renamable in the admin). Without a base domain, events answer only at their custom domains.
- `ODEON_SITE_IPV4` and `ODEON_SITE_IPV6`: the install's public addresses. Organizers' apex records must point there, and the admin's DNS instructions name them.
- `ODEON_ACME_EMAIL`: the contact of the Let's Encrypt account. Caddy does not start without it. `odeon init` writes the owner's address.

DNS records of the install:

| Record | Value |
|---|---|
| `api.festival.example` A / AAAA | the install's addresses |
| `*.sites.festival.example` A / AAAA | the install's addresses (a wildcard, so every new event's label resolves) |

## Custom domains

An organizer adds a name to an event in the admin (or `POST /v1/site-domains`). Adding `www.example.com` adds `example.com` too, and the other way round. The admin shows the records to create:

| Name | Records |
|---|---|
| A subdomain (`www.example.com`), base domain set | `CNAME www → {label}.{base domain}` |
| An apex (`example.com`) | `A @` and `AAAA @` to `ODEON_SITE_IPV4` / `ODEON_SITE_IPV6`, and `TXT _openodeon` with `openodeon-site-verification={token}`. A provider with ALIAS or CNAME flattening may point `@` at the platform hostname instead |
| Any name, no base domain | `A` and `AAAA` to the install's addresses, and the TXT record |

A name whose CNAME chain reaches its platform hostname is verified by that alone: it answers wherever the platform hostname does. Every other name must hold the install's addresses and nothing else.

The server checks DNS itself, never over HTTP: when the organizer asks, then every minute for ten minutes, every ten minutes for 72 hours, then daily once verified. A name routes once it is `verified`. Marking one primary makes every other name of the event, the platform hostname included, answer `301` to it.

The first visit to a verified name makes Caddy ask the server (`/internal/tls/ask`) and get a certificate. The admin's HTTPS check (`https://{name}/_/host`) does that before the first visitor.

An install whose server cannot resolve public DNS marks a name verified by hand: `odeon site domains verify <name> --skip-dns` ([CLI](../cli/README.md)).

`odeon limits set custom_domains <n>` caps how many custom domains an organization may connect; a new install has no cap.

## Certificates

Caddy gets a certificate for each name on its first TLS handshake, on demand, and only for a name the server's `ask` endpoint answers 200 for: a verified custom name, a platform hostname whose label exists, the API host. Pointing a name at the install does not get it a certificate.

- Let's Encrypt must reach the install on port 80 or 443.
- Certificates and the ACME account are in the `caddy_data` volume. `odeon backup` leaves it out: a backup with private keys is a liability, and a lost volume costs one new issuance per name.
- **Rate limit.** Let's Encrypt issues at most 50 certificates per registered domain per week. Stock Caddy has no DNS challenge, so every platform hostname under the base domain gets a certificate of its own, and they all count against the base domain's registered domain. An install that expects more than about 50 new events a week under one base domain needs a wildcard certificate for `*.{base domain}`: a Caddy build with its DNS provider's module (`xcaddy build --with github.com/caddy-dns/<provider>`, set as `ODEON_CADDY_IMAGE`, with a `tls { dns <provider> … }` site for the wildcard), or another proxy. Custom domains count against their own registered domains.
- `ODEON_TLS_ISSUER=internal` makes Caddy's own CA sign instead, for tests and private networks. Browsers do not trust it; its root is `/data/caddy/pki/authorities/local/root.crt` in the `caddy` container.

## Running behind another proxy

Remove `COMPOSE_PROFILES=caddy` and point your proxy at the loopback ports (or put it on the Compose network).

- Send the API host to the server (`127.0.0.1:3000`) and every other host to the site (`127.0.0.1:3001`), except app links: on every other host, `/app`, `/app/*`, `/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` go to the server, with the `Host` header kept, which names the event. The site serves none of them. Never redirect these paths: Apple and Google refuse an association file behind a redirect.
- Keep the `Host` header: the site finds the event from it, and the server issues links for it.
- Set `X-Forwarded-For` (append the peer) and `X-Forwarded-Proto`. Do not pass a client's own `X-Forwarded-For` through unless you trust the client.
- Never forward `/internal/*` of the server from outside. On-demand TLS can use `GET http://127.0.0.1:3000/internal/tls/ask?domain={name}`: 200 when a certificate may be issued for the name, 404 otherwise, cached 30 seconds in the server.
- `/_/media/*` on the site hosts may go straight to the server's `/v1/media-files/*` (same path after the prefix), as the Caddyfile does, and `/_/map/*` to `/v1/map-tiles/*` the same way. Both are optional: the site streams the same bytes itself. Keep `Range` requests and `206` answers as they are: a map reads its tile file in byte ranges.
- `/_/api/*` on the site hosts is the API the event's apps call on its own domain. Send the apps' paths to the server without the prefix, as the Caddyfile does: `/_/api/v1/snapshots/*`, `/_/api/v1/feeds/*`, `/_/api/v1/live`, `/_/api/v1/devices` and `/_/api/v1/devices/*`, `/_/api/v1/app/link-claim`, `/_/api/v1/forms/*`, `/_/api/v1/media-files/*`, `/_/api/v1/map-tiles/*` and `/_/api/v1/map-styles/*`, nothing else. Optional too: the site passes the same paths to the server itself, unbuffered. An app built for an event with a domain calls these paths, so a proxy that answers neither breaks it.
- Compress responses: the site does not. Do not buffer `text/event-stream` (`/v1/live`, `/_/api/v1/live`).
- Retry while the server or the site restarts during `odeon upgrade` (Caddy holds requests for up to 30 seconds, `lb_try_duration`), or visitors see a few seconds of errors.
- The proxy's address must be in `ODEON_TRUSTED_PROXIES` (next section).

## The client's address

The server and the site read the visitor's address from `X-Forwarded-For`, from the right, skipping the addresses in `ODEON_TRUSTED_PROXIES` (comma-separated addresses and CIDR ranges). The default is loopback and the private ranges, which covers Caddy and the site on the Compose network. The address, cut to a /24 or /48, is what the forms' rate limit counts and what a submission stores. Sign-in's rate limit and sessions see the same address: the server hands Better Auth that one address in `X-Forwarded-For`.

- A proxy with a public address in front (a CDN, a load balancer) must be listed, or every visitor behind it counts as one address.
- A list that trusts too much lets a visitor forge their address, and with it get past the rate limit.
- Caddy itself believes no client's `X-Forwarded-For`. With a CDN in front of Caddy, add the CDN's ranges to Caddy's `servers { trusted_proxies static … }` global option in the Caddyfile as well.

## Who can sign in

There is no open sign-up. A sign-in code is sent only to an address that has an account or an open invitation; any other address gets the same answer and no mail, and no account is made for it. Instance admins get their account from `odeon admin add`, an organization's first owner from the operator's invitation, and everyone else from an invitation of their organization.

## Sign-in rate limits

Sign-in counts codes sent and failed checks per email address and per client address, and Better Auth limits the rest of `/api/auth` per client address. The counts are kept in Postgres (`rate_limits`), so every server process shares them and a restart or deploy does not reset them. They are always on in an install: the Compose file does not pass `ODEON_SIGN_IN_LIMITS`, the server's variable that turns them off for tests and development. Sign-in answers `503` while the database cannot be reached, rather than let attempts through unlimited.

## A CDN in front

Not needed, and nothing to integrate. Pages can sit behind any CDN that:

- honours `Cache-Control` and `ETag`, and keys on the full URL with the `Host`;
- may drop query parameters outside the ones the pages read: `day`, `page`, `tag`, `sent`, `error`, `reason`, `fields` (`RENDER_QUERY_PARAMS` of `@openodeon/renderer-web`). Tracking parameters then share one entry;
- never caches `no-store` (form outcomes, previews, `/_/forms/*`, `/_/hit`, `/_/host`).

| Response | `Cache-Control` |
|---|---|
| Page | `public, max-age=60, stale-while-revalidate=300`, shortened to the next moment the page changes |
| 404 page | `public, max-age=60` |
| Redirects, sitemaps, `robots.txt`, manifest, favicon | `public, max-age=3600` |
| `/_/assets/*`, `/_/media/*`, `/_/map/*` | `public, max-age=31536000, immutable` |

There is no purge call to wire up: a publish changes the page at the site at once, and a cache holds the old one for at most a minute (five with `stale-while-revalidate`). A longer shared lifetime waits for a purge hook. Pass the CDN's address ranges in `ODEON_TRUSTED_PROXIES`, and keep `Host`.

With the platform hostnames behind a CDN, a custom subdomain needs nothing more: it follows its platform hostname by CNAME, and the server does not compare the addresses of a name that does. An apex still holds address records, which are compared with `ODEON_SITE_IPV4` and `ODEON_SITE_IPV6`.

The apps read media and map tiles at the `url` and `tilesUrl` the API gives them, which are on `ODEON_BASE_URL`. To serve those through a CDN, give it a hostname with the API host as its origin, for `/v1/media-files/*` and `/v1/map-tiles/*`, and set `ODEON_MEDIA_BASE_URL` to that origin (`https://media.festival.example`). It must pass `Range`. A resized image's URL names its format, so no request header is part of its cache key. With `ODEON_MEDIA_BASE_URL` on another host than `ODEON_BASE_URL`, the websites load resized images from it too (the server tells the site in `GET /v1/site/host`, `imagesUrl`), when it is `https`; the admin, and a website's originals, icons, social images and map overlays, keep reading the same files on their own hosts.

The server keeps every variant it renders in the file store, under `media-variants/v1/media-files/...`: the path of the variant's URL. With the S3 driver, a CDN can read a stored variant from the bucket itself (its origin path `/media-variants`) and ask the server only when the bucket has none: the object carries its `Content-Type` and `Cache-Control`. The bucket then answers without the server, so a variant already stored of a deleted item, or of a suspended organization, is still served until it is removed.

## Variables of the website and the proxy

| Variable | Read by | Default |
|---|---|---|
| `COMPOSE_PROFILES` | Compose | `caddy` in `.env.example` |
| `ODEON_API_HOST` | Caddy (which host goes to the server); `odeon doctor` | `localhost` |
| `ODEON_ACME_EMAIL` | Caddy | none: required with the profile |
| `ODEON_TLS_ISSUER` | Caddy | `acme` |
| `ODEON_CADDY_HTTP_PORT`, `ODEON_CADDY_HTTPS_PORT` | Compose | 80, 443 |
| `ODEON_CADDY_IMAGE` | Compose; written by `odeon upgrade` | the digest in `docker-compose.yml` |
| `ODEON_SITE_BASE_DOMAIN` | server | none |
| `ODEON_SITE_IPV4`, `ODEON_SITE_IPV6` | server | none |
| `ODEON_SITE_URL` | server: the host of preview links for an event without a custom domain or platform hostname | none |
| `ODEON_MEDIA_BASE_URL` | server: the origin media and map tile URLs are made on | `ODEON_BASE_URL` |
| `ODEON_TRUSTED_PROXIES` | server and site | loopback and the private ranges |
| `ODEON_FORMS_POW_BITS` | server | 16 |
| `ODEON_DEVICES_POW_BITS` | server: the proof of work of an app install's registration | 16 |
| `ODEON_PUSH_TRANSPORT` | server and worker: `direct` calls APNs and FCM, `fake` sends nothing | `direct` |
| `ODEON_SECRETS_KEY`, `ODEON_SECRETS_KEY_PREVIOUS` | server and worker: see [Secrets](#secrets) | none: `ODEON_SECRETS_KEY` is required |
| `ODEON_SITE_EVENT` | site: the event served on a host that resolves to none | none |
| `ODEON_SITE_DATA_MAX_BYTES` | site | 256 MiB |
| `ODEON_SITE_PAGE_CACHE_MAX_BYTES` | site | 64 MiB, `0` for none |
| `ODEON_SITE_ADMIN_ORIGINS` | site: origins that may frame a preview | `ODEON_BASE_URL` |
| `ODEON_HTTP_PORT`, `ODEON_SITE_HTTP_PORT` | Compose, on 127.0.0.1 | 3000, 3001 |

## Secrets

The server has two secrets with different lifetimes. `odeon init` writes 64 random hex digits into each, `odeon doctor` checks that both are set, at least 32 characters long and different, and the server refuses to start otherwise. Every use derives a key of its own from one of them (HKDF-SHA-256 with a label naming the use), so no signature or ciphertext of one use stands in for another.

`ODEON_AUTH_SECRET` signs what is short-lived. Rotating it is the response to a leak and costs no data:

| Use | What rotating it does |
|---|---|
| Sessions and sign-in (Better Auth) | Everyone is signed out and signs in again |
| Sign-in rate limit windows | The current windows start over |
| Website and app preview links | Links handed out stop working; editors make new ones |
| Proof-of-work challenges of form posts and app registrations | A challenge issued before the rotation is refused; the browser or app asks for another |
| Export download links | A link handed out stops working; ask for the download again |

`ODEON_SECRETS_KEY` seals and signs what lasts. It is a keyring: `ODEON_SECRETS_KEY` is the key everything is sealed and signed with now, and `ODEON_SECRETS_KEY_PREVIOUS` (comma-separated, newest first) lists the keys it replaced. What an older key made still opens and verifies while that key is listed.

| Use | Made with | While the old key is in `ODEON_SECRETS_KEY_PREVIOUS` | Once it is removed |
|---|---|---|---|
| Push and store credentials, sealed with AES-256-GCM; each value names its key | the current key | They open as before | They are unreadable (`readable: false` in the admin) until entered again |
| Client secrets of OAuth clients (MCP and API clients that registered with a secret), sealed the same way | the current key | Their clients authenticate as before | Those clients are refused (`invalid_client`) and register again |
| Media URLs: the signature starts with the signing key's id | the current key; new URLs change, so clients download each image once more | Old URLs, in app bundles and cached pages, still verify. Keep the key listed for as long as app builds containing media URLs signed with it are in use | Old URLs answer 404; published app builds made before the rotation lose their bundled overlay images' online copies |
| Domain verification tokens, the TXT record `_openodeon.<name>` | the current key; the admin shows the new token | A record holding the old token still proves the name | A name proven only by an old token fails its daily check until the record is updated |
| Visitor hash salt and app link tap hash | the current key only | | The day of the rotation counts its visitors twice; a tap made just before it is not matched to the first launch |

Rotating the secrets key:

1. Generate a new key: `openssl rand -hex 32`.
2. In `.env`, put the current `ODEON_SECRETS_KEY` first in `ODEON_SECRETS_KEY_PREVIOUS`, and the new key in `ODEON_SECRETS_KEY`.
3. `docker compose up -d` recreates the server with both.
4. Keep the old key listed while anything it made is in use: credentials not entered again since, OAuth clients not registered again since, app builds containing media URLs it signed (in the stores or on devices), TXT records not updated. Nothing re-seals credentials under the new key on its own (not built): entering a credential again seals it under the current key.

After a leak of the secrets key, also remove the leaked key from `ODEON_SECRETS_KEY_PREVIOUS` at once: whoever holds it could otherwise forge media URLs. Credentials sealed under it must then be entered again (and should be revoked at Apple and Google, since the key opens them), and published app builds need a new build for their bundled images.

## The source code offer

The native apps are AGPL with an additional permission for app stores (`LICENSE-APP-STORE`): an app in a store must state where the Corresponding Source of the version it runs can be obtained, free of charge. Every build carries that place in its manifest (`source`), which the server sets, and the apps show it in Settings › About › Source code as "openodeon <release>", linking to it.

By default it is openodeon's repository at the release's tag (`https://github.com/openodeon/openodeon/tree/v<release>`), the release being `ODEON_RELEASE`. A development build (`0.0.0`) links to its commit (`ODEON_COMMIT`, else the checkout's `git rev-parse HEAD`), or to the repository when neither is known.

An install that runs modified code (a patched server, apps built from a fork) must point at its own source: set `ODEON_SOURCE_URL` in `.env` to where that exact version is published, for example `https://git.example.org/festival/openodeon/tree/<commit>`. The AGPL asks the same of the server for its users over the network: the admin's account menu has Source code, which names the release and opens the same address (`instance.source` of `GET /v1/me`). Apps already in the stores keep the address they were built with; build again after changing it.

## "Built with openodeon", and a commercial license

Every event's website footer, its checkout, order and ticket pages and its ticket confirmation emails say "Built with openodeon", linking to openodeon.com. The apps do not show it, and organizers cannot reword it.

An install with a commercial license can take it off. Put the token openodeon sent you in `.env` as `ODEON_LICENSE`, run `docker compose up -d`, then `odeon white-label enable --org <slug>` for each organization that should go without ([the CLI](../cli/README.md)). `odeon white-label status` shows the license and the organizations switched on. A token that does not verify, or one that has ended, gives nothing: the server starts, logs `license.invalid`, and every organization shows the line again. [TRADEMARK.md](../../TRADEMARK.md) says how to get a license.

## Upgrades

`odeon upgrade` starts the new server, waits for `/readyz`, then the new site (`images.site` of the release manifest) and waits for its health check; a failure puts both previous images back. When the release pins another Caddy (`images.caddy`) and Caddy runs, it is recreated last, which stops listening for about a second. Caddy holds requests while the server and the site restart, and the site serves from memory, so visitors wait a few seconds and see no error. Live streams drop and reconnect. The upgrade never changes `docker-compose.yml` or the `Caddyfile`: a release that changes them says so in its upgrade note.
