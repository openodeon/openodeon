# demo

A local install with made-up festivals, for trying the platform by hand. One command starts Postgres, the server with the admin, and one website per festival, then seeds the festivals of `src/datasets/` through the management API, each with its programme, places, partners, news, map, website and app.

```sh
pnpm build                 # once, and after pulling: the Rust core, the renderer and the admin
pnpm demo                  # start, seed every festival, print where to go and who to sign in as
pnpm demo --festival cannes-sur-meuse,chanclachella   # only these, in this order (or --festival repeated)
pnpm demo --when live      # today is the second day of every festival
pnpm demo --when past      # every festival ended a week ago (default: upcoming, it starts in two weeks)
pnpm demo --scale large    # also a generated event: 750 sessions, 750 participants, 120 activities
pnpm demo --reset          # throw the install away first
pnpm demo --portless       # names instead of ports, through portless
pnpm demo --lan            # links a phone on this network can open
pnpm demo --mail           # the install's mail goes to a local inbox
```

It needs Docker and Bun, which runs the server and the websites (the version in `.bun-version`). The command stays in the foreground; Ctrl-C stops the install and keeps its data.

## What you get

| Address | What |
|---|---|
| `http://localhost:3000/admin/` | the admin |
| `http://localhost:3001` | website of `chanclachella` |
| `http://localhost:3002` | website of `south-by-souwester` |
| `http://localhost:3003` | website of `cannes-sur-meuse` |
| `http://localhost:3004` | website of `load-fest` (with `--scale large`) |

The festivals are seeded in the order of `src/datasets/index.ts`, each with its website on the port after the one before; with `--festival`, in the order named, from 3001. `ODEON_DEMO_PORT`, `ODEON_DEMO_SITE_PORT` and `ODEON_DEMO_PG_PORT` (default 55440) move them. With `ODEON_DEMO_DIR`, `ODEON_DEMO_CONTAINER` and `ODEON_DEMO_VOLUME` as well, a second install runs beside the first.

### A scratch install

`pnpm demo --scratch` is that second install in one flag: its own directory (`.demo-scratch/<id>/`), container, volume and free ports, all removed when the command stops (Ctrl-C or `SIGTERM`). It is the install to try a change on that the running demo's database does not have, a schema change above all, without resetting that demo. It prints its addresses; `--festival chanclachella` seeds it in a few seconds.

### The management API from a script

`pnpm demo:api` calls the management API of a running install, signed in as one of its people. It reads the sign-in code from the install's server log and keeps the session beside it, so it needs no code typed:

```sh
pnpm demo:api GET /v1/events
pnpm demo:api PATCH '/v1/app-controls?event=<id>' '{"maintenance":true}'
pnpm demo:api --port 51234 --as editor GET /v1/events   # a scratch install's port; editor@demo.test
pnpm demo:api go-link                                   # prints an app preview link (chanclachella's, or of the event id given)
```

`pnpm admin:shot` (`apps/admin/scripts/shot.ts`) takes a picture of one of the admin's pages the same way.

### Names instead of ports

With [portless](https://github.com/vercel-labs/portless) installed (`npm install -g portless`, then `portless proxy start` once), `pnpm demo --portless` (or `ODEON_DEMO_PORTLESS=1`) registers each server under a name and prints those addresses. With portless's default top-level domain:

| Address | What |
|---|---|
| `https://odeon-demo.localhost/admin/` | the admin |
| `https://chanclachella.odeon-demo.localhost` | website of `chanclachella`, and so on for each festival |

The servers keep their ports, so `http://localhost:3000` still answers. The links the server makes name the portless address unless `--lan` or `ODEON_DEMO_BASE_URL` names another. `ODEON_DEMO_PORTLESS_NAME` changes `odeon-demo`. The names are removed when the command stops.

### The operator API

The command prints a token of the operator API (`/v1/instance`), the same one at every start until `--reset`:

```sh
curl -H "Authorization: Bearer odeon_op_…" http://localhost:3000/v1/instance/organizations
```

Once the install is seeded, `.demo/operator.json` holds `{ url, publicUrl, token }`, and it is removed when the command stops: a tool that drives the operator API waits for that file.

The links the server makes (an app preview link and its QR code, a website preview link) name `http://localhost:3000`, which a phone cannot open. `--lan` gives them this machine's address on the network instead, so a phone on the same Wi-Fi can scan the code:

```sh
pnpm demo --lan
```

The command prints the address it found, the first one that is not the loopback, as `Links`. `ODEON_DEMO_BASE_URL` names any other address (`ODEON_DEMO_BASE_URL=http://192.168.1.20:3000 pnpm demo`) and comes before `--lan`. The admin stays at `http://localhost:3000/admin/`.

The events have no hostname of their own, so the server makes the links into a website on the first one (`ODEON_SITE_URL`, `http://localhost:3001`, on the host of `--lan` or `ODEON_DEMO_BASE_URL` when one is set): a form's own page at `/form/{eventId}/{key}`, which that website answers for every event, a website preview link, which opens any event's draft by its token, and an app's links to its website, which open the first event's website whatever the event.

One organization, `demo`, with one member per role:

| Email | Role |
|---|---|
| `owner@demo.test` | owner (also an instance admin) |
| `admin@demo.test` | admin |
| `editor@demo.test` | editor |
| `translator@demo.test` | translator |
| `viewer@demo.test` | viewer |

Sign-in is by email code. The command prints each code when you ask for one in the admin: `sign-in code for editor@demo.test: 123456`. Without `--mail` the install sends no mail at all.

### The inbox

`pnpm demo --mail` (or `ODEON_DEMO_MAIL=1` in `.env.demo`) gives the install a mail server that delivers nothing: [Mailpit](https://mailpit.axllent.org), in a container of its own (`openodeon-mail`), which shows every mail the install sends at `http://localhost:8025`, with its HTML, its plain text, its headers, and a check of the HTML against what mail clients support. The install then sends what a real one does: sign-in codes (still printed, and still found by `pnpm demo:api` and `pnpm admin:shot`, which read them from the server log the demo copies them to), invitations, form notifications, and the confirmation of an order made by hand.

One inbox serves every install on the machine, a scratch one too; each sends from an address of its own (`demo-<port>@demo.test`). It is left running when the demo stops, and `docker rm -f openodeon-mail` removes it with its mails. `ODEON_DEMO_MAIL_PORT` and `ODEON_DEMO_SMTP_PORT` move it from 8025 and 1025.

To look at a mail without making what sends it, `pnpm mail:samples` puts one of every mail the server sends in the inbox, with made-up values (`apps/server/scripts/mail/samples.ts`), and prints what Mailpit's check found for each:

```sh
pnpm mail:samples                 # every mail, in English
pnpm mail:samples --locale fr     # in another language
pnpm mail:samples --only refund   # the mails whose name has this in it
```

It starts the inbox when it does not run, and needs no demo. The mails' one layout is `apps/server/src/mail-layout.ts`.

## The festivals

All content is made up: no real artist, film, speaker, venue or company; the photographs that stand for artists and guests are of other people. Each festival is a data set of `src/datasets/`, plain data (`src/types.ts`) that `src/build.ts` turns into the API's create bodies for a given first day.

| Festival | What it is | Seeded |
|---|---|---|
| `chanclachella` | Chanclachella, a week of reggae and world music on the shore at Cambrils, Spanish and English, with days that start at 06:00: five stages, a daytime programme of talks, workshops, kids' activities, wellness sessions and films, a drawn site plan, two shown collections (food stalls, campsites), last year's lineup | 93 participants, 45 activities, 186 sessions, 36 places |
| `south-by-souwester` | South by Sou'wester, five days of new music across the clubs, bars and halls of Halifax, English: 120 acts in short sets in many venues each night, a daytime conference of panels, workshops and keynotes, a street map with every venue | 133 participants, 26 activities, 273 sessions, 32 places |
| `cannes-sur-meuse` | Cannes-sur-Meuse, ten days of film in Liège, French and English, that calls its activities films: features and shorts by section, genre and country, screenings that repeat across several cinemas, programmes of shorts, galas and masterclasses, guests with a role on their films | 35 participants, 65 activities, 148 sessions, 22 places |

Each has the cases the admin and the apps must show: a session with a day and no time and one with neither, a cancelled one, a postponed one, one scheduled for publication, drafts (an artist not announced yet, a partner, a question, a page), a pinned article, a scheduled one and a draft, sets that run past midnight and belong to the day before.

`--when` places every festival around today: `upcoming` (the default) starts each in two weeks, `live` makes today its second day, `past` ended it a week ago. Seeding again with another `--when` moves the same sessions.

### Images

A festival's pictures are photographs: of its participants, its articles, its collection items and the event's cover, and of the activities and places that have one (`pictures` of a data set, in `src/datasets/<name>-pictures.ts`). They are photographs published on Unsplash under its licence, each credited to its photographer on the image; the one video is footage from Pexels, under its licence. The people in them are not the made-up artists and guests they stand for, and the film festival's are not stills of its made-up films.

The files are in the package, `assets/<event slug>/`, cut to their shape and compressed, with a `CREDITS.md` that names each one's photographer and source: they are under the Unsplash License, not this repository's. After adding or changing a photograph in a data set, `pnpm --filter @openodeon/demo pictures` fetches the files that are missing, removes the ones no data set names and writes the credits again; commit what it wrote. A photograph that changed is a new image of the library, so seeding again shows it. A build without a photograph it needs fails and names it.

What is drawn is drawn by hand, as SVG (`src/art.ts`): each partner has a made-up brand, a mark and a way of setting its name, of which its logo (the mark beside the name, wider than tall, on white) and its promo are made (`brands`, in `src/datasets/<name>-brands.ts`), and each festival has a mark of its own (`look.mark`), of which its website's logo (the mark beside the name on one line, in the theme's colours on nothing, the name set as `look.logo` says), its app's icon and its app's launch image are made, the last two as PNG files on the theme's primary colour.

Chanclachella's site plan is drawn from its map's own shapes (`src/plans.ts`), so each stage of the plan is under the shape that stands for it.

### The website and the app

Both are made of what a festival has (`src/website.ts`, `src/app.ts`); their own words are in English, Spanish and French. The home is each festival's own: its data set says how it opens (`hero`; the website's has the festival's name, the app's a line of the festival's own as its heading, since the app shows its name above its screens already) and what follows, in order (`home`), and how it looks (`look`: colours, corners, the website's fonts and header, the app's spacing and font design).

| Festival | Opens on | Then | Looks |
|---|---|---|---|
| `chanclachella` | a photo across the page under the festival's logo, drawn from its mark | the countdown in large figures, the lineup as pictures, the pass sale, a text beside a picture on a band, cards to the campsites, the food stalls and the daytime programme, a carousel of photographs | light, very rounded, Unbounded and DM Sans; the app comfortable, in the rounded font |
| `south-by-souwester` | a silent video loop | a text on a band of the accent colour, the prices as cards, the lineup as a list of names with their days, what is on next beside the news, photographs of the rooms in a grid, the partners by tier | white with black type, yellow for what is pressed and black bands with yellow words, square corners, Archivo Black over Inter, the header across the full width; the app compact, with the venues in a tab of their own and other tab icons |
| `cannes-sur-meuse` | its poster beside the texts | a text beside a cinema's front, a row of films per section, cards to the guest of honour, the jury and the galas, the cinemas in a grid, the news as a list, the partners by tier | black with the warm white of a screen and gold for what is pressed and what stands out, Playfair Display and Inter, the menu in two groups with sub-menus; the app in the serif font |

- **Website**: the home, then Lineup (filtered by genre and day, with a search), Schedule (the timetable), Activities, the stages or venues, Map, Info (the questions) and News, with the partners, last year's lineup and the data set's own pages in the footer. A collection a data set shows is listed on the information page, its items' pages under a page of its own.
- **A programme without a lineup** (`programme` in the data set, Cannes-sur-Meuse's films): no lineup page; the films' page is in its place under the event's word for them, filtered by section, genre and country; the home's `programme` part is a row of each section named and of each other kind of event, which have a page of their own.
- **App**: the default app with the same home, part by part (a part can be the website's or the app's alone; a lineup of pictures shows six at most), the programme as a timetable, and the theme from the data set's `look`. A palette whose text does not read on its background at 4.5:1 stops the build and names the pair.
- **A font of its own**: cannes-sur-meuse sets its headings in Abril Fatface, a file of the package (`assets/cannes-sur-meuse/abril-fatface.ttf`, SIL Open Font License 1.1, its text beside it and both named in the festival's `CREDITS.md`) that the seed uploads to the library and that the website's theme and the app's both name (`look.fontFiles`), over Playfair Display, which a phone draws until it has the file.
- **The video** is a file of the package, `assets/<event slug>/loop.<hash>.mp4`: footage of a club crowd published on Pexels under its licence (`hero.video`), cut to 1280 × 720 without its sound, its end faded into its start. `pnpm --filter @openodeon/demo pictures` fetches and cuts it when it is missing, which needs ffmpeg on that machine; seeding does not. It is credited in the festival's `CREDITS.md` and on the image in the library. No block embeds a video from YouTube or Vimeo: the demo has no real video to name.

### Adding to a data set

Items name each other by `ref`, and a session says `day: 1, start: "21:30"` in the edition's time zone (hours from 24 are after midnight of the same festival day). `pnpm --filter @openodeon/demo test` checks every body against the API's input schemas without a server (`test/build.test.ts`). A new festival is a file of `src/datasets/` added to `src/datasets/index.ts`.

## What the demo adds

A few things the platform shows are not content a data set writes, and the demo makes them up:

- **Promos and a contest** (`src/build.ts`): every festival has promos for its first three published partners, each its brand's band with alt text, in slots across the edition (blocks, lineup, schedule, search, favorites, More, a participant's page, a place's, and sessions on the second day only). The first opens its partner's contest, a form with its own page, `/form/contest`.
- **Insights** (`src/insights.ts`): usage counters for each festival's Insights screen, about five weeks of app and website use up to today (or up to some days after a festival that is over), rising to the edition and falling after it, with installs in the festival's languages and their favorites, three notifications already sent and opened, partner logos and promos seen and clicked, page views per page, per path and per locale, referrers, and the website's daily visitors by country, device, browser and system. Nothing writes counters through the API but phones and the website, so the seed writes them with SQL as the database owner.
- **A volunteer form** (`addDemoForms` in `src/submissions.ts`, for a data set with `extras.volunteers`): `chanclachella` gets a "Volunteer sign-up" form (`/form/volunteers`): two steps, a phone number, the days as several choices, the team as a list of choices with a follow-up question for "another team", hours, an arrival date, a heading with a paragraph and a comment, a button after sending, a limit of 200 submissions and one per email address. The festival's app leads to it twice: a form block at the top of its Info screen, and a `form` link at the end of the home screen's list of links.
- **Form submissions** (`src/submissions.ts`): three submissions to each published form, from "Demo visitor 1" to 3 at `example.com`, sent from the website, the form's page and the app, the first one handled. The volunteer form gets 24, spread over the last two weeks, in two languages, a third of them handled and a few with a note and tags. Only the public submit endpoint writes submissions, behind a proof of work, so the seed writes them with SQL as the database owner, under fixed ids.
- **Ticket sales** (`src/tickets.ts`, for a data set with `extras.tickets`): `chanclachella` sells passes (a full pass, a day ticket for each of the first three days, a free kids' pass with a name on each ticket) from a sale block on its home page and its app's home screen, with one question at checkout; `cannes-sur-meuse` sells tickets per screening (Adult, Reduced and a free Under-12 from one price list, 120 seats a screening and one with 3 to try selling out) and two passes that book screenings. The organization's payment accounts have made-up credentials: no payment reaches Stripe, so only free orders complete. Opening sales needs an install that sends mail, which the demo is only with `--mail`, so the seed opens them with SQL.

`--scale large` adds `load-fest`, a generated edition (`src/generated.ts`): 750 sessions, 750 participants, 120 activities of three types, 150 places, text of made-up words, the first festival's images, and a website of its own (`website()` in `src/build.ts`). Use it for long lists, search and sync, not for reading.

## Streets on the maps

The festivals' maps have streets as their background, but the demo has no tile source, so their `tiles.state` stays `none` and they draw on the theme's background. To see streets, start the demo with a source; the server's environment passes through:

```sh
ODEON_MAP_TILES_SOURCE=https://build.protomaps.com/20261127.pmtiles pnpm demo
```

Any clustered PMTiles archive in the Protomaps basemap schema works: a build from `https://build-metadata.protomaps.dev/builds.json` (the server reads a few megabytes per map with range requests; take a `key` the list holds, the newest for today's streets, since Protomaps deletes most daily builds after a few days and a source that is gone fails the next cut with `tiles.state: failed`, the maps keeping their previous file), or a file on your disk, by its absolute path, such as an extract you made once with `pmtiles extract <build URL> paris.pmtiles --bbox=2.2,48.8,2.5,48.95`. A seed that creates a map cuts its tile file in the background; a map seeded before the source was set gets its file on the next change of its area, or with `POST /v1/maps/{id}/rebuild-tiles`. The files go to `.demo/files/map-tiles/`. Do not commit a tile file.

## The server's environment

`pnpm demo` reads `.env.demo` at the repository root when the file exists (ignored by git), and the server gets what it sets:

```sh
ODEON_LOGO_DEV_TOKEN=pk_...
ODEON_MAP_TILES_SOURCE=https://build.protomaps.com/20261127.pmtiles
```

A variable set in the shell comes before the file. The demo sets the server's addresses, ports, database, secrets, files directory, mail and push transport itself, whatever the file says. The server reads its environment when it starts: stop the demo and start it again after a change.

## Seeding again

Every item's id comes from its data set's key and its `ref`, and items are written with `POST /v1/<resource>/bulk`, so running the command again updates the same items: your edits to seeded items are overwritten, items you added stay, and an item you deleted comes back. An image already in the library is not uploaded again. Because everything goes through the API as the owner, the audit log, translation state and feeds are those of a real install.

What seeding does not do: remove an item that is no longer in a data set, or replace an image whose drawing changed. `--reset` does both.

## Where things are

- Postgres: container `openodeon-demo-pg`, data in the Docker volume `openodeon-demo-pgdata`.
- `.demo/` at the repository root (ignored by git): the database passwords and auth secret (`state.json`), uploaded files, and `server.log` with the output of the server and the sites.

`pnpm demo --reset` removes all three. To remove them without starting again: `docker rm -f openodeon-demo-pg && docker volume rm openodeon-demo-pgdata && rm -rf .demo`.

## The other seeds

- `pnpm --filter @openodeon/core seed` loads the schema fixtures (`packages/schema/src/fixtures.ts`) with fixed ids, straight into the tables. The tests of the server, the site and the apps use them.
