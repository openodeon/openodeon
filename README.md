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

openodeon runs an event's website, iPhone and Android apps, ticketing and forms from one admin. You enter artists, sessions, stages and sponsors once, and a change reaches the website and the apps a few seconds later.

## What you get

- **Website.** Pages built from 21 kinds of blocks, in your colours, previewed on phone, tablet and desktop.
- **iPhone and Android apps.** Native, in SwiftUI and Jetpack Compose, published under your name. They store the programme on the phone and work offline.
- **Ticketing.** Passes, day tickets and single-session tickets, sold on the website and in the apps. Staff scan the QR codes with openodeon Scan, online or offline.
- **Forms.** Volunteer sign-ups, contests and contact forms, on the website and in the apps. Answers land in one inbox.
- **Admin.** The programme as a list or a calendar, a site plan drawn on a street map, a translation screen, a role per team member. The interface is in English, French, German, Spanish, Italian, Dutch and Portuguese. Content can be in any language.
- **Insights.** Visits, page views and ticket sales, without tracking anyone.
- **API.** Everything the admin does goes through a public API, with a [TypeScript SDK](packages/sdk-js/README.md). An MCP server lets an assistant such as Claude or ChatGPT edit the event.

<p align="center">
  <img src="assets/readme/three-looks.webp" alt="Three sample festivals from the demo, each with its own colours, fonts and layout" width="100%">
</p>

<p align="center">
  <img src="assets/readme/native-apps.webp" alt="The iPhone app's home, lineup, schedule, map and artist screens" width="100%">
</p>

## Where it stands

No release yet, and no app is in a store. The API and the schema change without notice until the first release. openodeon Cloud opens in early 2027.

## Try it

The demo runs a full install on your machine with three made-up festivals. It needs Docker, Node 24, Bun 1.4 (which runs the server and the websites), pnpm 12 and the Rust toolchain named in `rust-toolchain.toml`.

```sh
pnpm install
pnpm build
pnpm demo
```

`pnpm demo` prints where to go and who to sign in as. The [demo's README](packages/demo/README.md) has the rest.

## Run it for real

### openodeon Cloud

We run the install for you. It opens in early 2027, and you can [talk to us](https://openodeon.com/contact) before then.

- **No servers to run.** We host it, upgrade it and watch it on event day.
- **App builds without a Mac.** We build your iPhone and Android apps and publish them under your name.
- **Mail, maps and backups set up.** Nothing to configure or to pay for elsewhere.
- **Support.** You write to the people who built it.

### Self-hosting

The whole stack is open source and runs on one host with Postgres. We do not recommend it. You bring the mail provider, the backups, the street tile archive and a Mac to build the apps, and you carry every upgrade yourself while the API and the schema still change without notice.

Self-host only if you know what you are doing. We give no support for self-hosted installs. The [Compose install's README](deploy/compose/README.md) is the place to start.

## Contributing

We do not accept pull requests for now ([GOVERNANCE.md](GOVERNANCE.md)). Report a vulnerability as [SECURITY.md](SECURITY.md) describes.

## License

AGPL-3.0 ([LICENSE](LICENSE)) for the server, the website, the web renderer and the apps. The apps add a permission for app store distribution ([LICENSE-APP-STORE](LICENSE-APP-STORE)), and the Android app one for linking Google's optional client libraries ([LICENSE-GOOGLE-LIBRARIES](LICENSE-GOOGLE-LIBRARIES)). The SDK, schema and map style packages are MIT, with a `LICENSE` file in each.

The name and logo are not open: see [TRADEMARK.md](TRADEMARK.md). The logo files are in [assets](assets/README.md).
