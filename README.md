<p align="center">
  <a href="https://openodeon.com">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/logo/openodeon-horizontal-spotlight.svg">
      <img src="assets/logo/openodeon-horizontal-ink.svg" alt="openodeon" width="340">
    </picture>
  </a>
</p>

<p align="center">
  Your event's website, apps, ticketing and forms, in one place.<br>
  Open source, and yours to host.
</p>

<p align="center">
  <a href="https://openodeon.com">openodeon.com</a> ·
  <a href="#try-it">Try it</a> ·
  <a href="#run-it-for-real">Run it</a> ·
  <a href="https://openodeon.com/contact">Talk to us</a>
</p>

<p align="center">
  <img src="assets/readme/hero.webp" alt="The openodeon admin, a festival's website and its iPhone app, all showing the same event" width="100%">
</p>

An event usually runs on five tools. One builds the website, an agency ships the app, a ticketing service takes its cut, a form tool collects the volunteers, and a spreadsheet tries to keep them all in agreement. Then a headliner moves from 21:00 to 22:30 and somebody updates four of the five.

openodeon is one tool for all of it. You enter your artists, sessions, stages and sponsors once. The website, the iPhone and Android apps and the tickets all read from that one place, so a change to a show time reaches every one of them a few seconds later.

We built it for festivals, concert venues, conferences, sports events and cultural events.

## What you get

**A website.** Your lineup, schedule, map and news, in your colours. You build each page from blocks, 21 kinds of them, preview it on a phone, a tablet and a desktop, and publish when it is ready.

**iPhone and Android apps.** Real native apps, SwiftUI on one side and Jetpack Compose on the other, published under your name. They keep the programme on the phone, so they still work at the gates when the network gives up.

**Ticketing.** Passes, day tickets and tickets for a single session, sold on your website and inside your apps. Buyers keep their tickets on their phone with a QR code. At the door your staff scan them with openodeon Scan, which keeps scanning when it is offline.

**Forms.** Volunteer sign-ups, contests, contact forms. They show on the website and in the apps, and every answer lands in one inbox.

**One admin.** A list or a calendar for the programme, a street map you draw your site plan on, a translation screen, roles for each person on the team. The interface speaks English, French, German, Spanish, Italian, Dutch and Portuguese, and your content can be in any language.

A few more things come with it. Insights count visits, page views and ticket sales without tracking anyone. Everything the admin does goes through a public API, with a [TypeScript SDK](packages/sdk-js/README.md). And an MCP server lets an assistant like Claude or ChatGPT add an artist or move a show for you.

<p align="center">
  <img src="assets/readme/three-looks.webp" alt="Three sample festivals from the demo, each with its own colours, fonts and layout" width="100%">
</p>

<p align="center">
  <img src="assets/readme/native-apps.webp" alt="The iPhone app's home, lineup, schedule, map and artist screens" width="100%">
</p>

## Where it stands

There is no release yet. The code in this repository runs our own hosted install, and no app is in a store. openodeon Cloud opens in early 2027. Until the first release, expect the API and the schema to change without notice.

## Try it

The demo starts a full install on your machine with three made-up festivals, each with its programme, map, website and app.

You need Docker, Node 24, pnpm 12 and the Rust toolchain named in `rust-toolchain.toml`.

```sh
pnpm install
pnpm build
pnpm demo
```

`pnpm demo` prints where to go and who to sign in as. The admin is at `http://localhost:3000/admin/` and the first festival's website at `http://localhost:3001`. Ctrl-C stops it and keeps the data. The [demo's README](packages/demo/README.md) lists the options.

## Run it for real

The whole stack is self-hostable. Postgres is the only service it requires.

| | What it is | Who it suits |
|---|---|---|
| The Compose install ([deploy/compose](deploy/compose/README.md)) | Everything on one host: Postgres, the server, the website and Caddy | Evaluation, a small event, and a team that runs its own servers. In the event-day load test it held 10,000 apps on 2 vCPU and 4 GB. One host means no failover, and you bring the rest: a mail provider, backups kept off the host, a street tile archive, and a Mac to build the apps |
| The AWS module ([deploy/terraform/aws](deploy/terraform/aws/README.md)) | The same images on ECS, RDS and S3, sized by changing a number | Larger events and teams that want a managed database and more than one server task. A draft until CI provisions it |
| openodeon Cloud ([openodeon.com](https://openodeon.com)) | Installs run by openodeon: app builds without a Mac of your own, mail, maps and backups set up, someone on call on event day | Organizers and agencies who would rather not operate any of this. Not open yet |

To start a Compose install:

```sh
pnpm install
pnpm --filter @openodeon/cli odeon init --org-name "My festival" --owner-email you@example.org --env COMPOSE_PROFILES=
```

`odeon init` writes `deploy/compose/.env` with generated secrets and starts the install, here without Caddy. The owner is also the install's instance admin. An install run for several clients names its operator with `--operator-email` and adds organizations with `odeon org create` or the operator API. The [CLI's README](deploy/cli/README.md) has the rest.

## Working on the code

```sh
pnpm install
pnpm build
pnpm test
pnpm lint
pnpm rust:check
```

```
apps/        server, admin, site, ios, android, build-agent
packages/    schema, codegen, db, document, core, renderer-web, map-style, ui, i18n, sdk-js, demo
crates/      Rust core: core, sync, store, bindings-node, bindings-wasm, bindings-uniffi
deploy/      compose, cli (odeon), releases, terraform (aws)
scripts/     release, api and mcp breaking-change checks, bundle-content.sh
docs/        upgrades (one note per release)
assets/      the logo, the icons and the images of this page
```

The zod schema in `packages/schema` defines every shape that is stored or sent over the wire, and the rest is generated from it. The same Rust core runs in the server, in the browser and in both apps, so a schedule filter or a check-in decision gives the same answer on all of them. If you plan to touch the apps, read [apps/DEVELOPING.md](apps/DEVELOPING.md) first.

- [CONTRACT.md](CONTRACT.md): the schema is the contract
- [VERSIONING.md](VERSIONING.md): versions, releases and upgrades
- [GOVERNANCE.md](GOVERNANCE.md): licensing and contributions
- [SECURITY.md](SECURITY.md): reporting vulnerabilities

## License

The server, the website, the web renderer and the apps are licensed under AGPL-3.0 ([LICENSE](LICENSE)). The apps carry an additional permission for distribution through app stores ([LICENSE-APP-STORE](LICENSE-APP-STORE)), and the Android app one for linking Google's optional client libraries ([LICENSE-GOOGLE-LIBRARIES](LICENSE-GOOGLE-LIBRARIES)). The SDK, schema and map style packages are licensed under MIT, with a `LICENSE` file in each package.

The code is open. The name is not. [TRADEMARK.md](TRADEMARK.md) says what you may do with the openodeon name and logo, and [assets](assets/README.md) holds the logo files.
