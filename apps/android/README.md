# Android app (`apps/android`)

One Jetpack Compose app (Material 3, minSdk 26, package `com.openodeon.app`) that renders any published
app document offline-first, in every enabled locale. Content lives in the Rust offline store (one
SQLite file per install and event), seeded from the bundle on first launch and kept current by sync
rounds and the live channel.

## Commands

```sh
scripts/test.sh                       # AAR if missing, host core, detekt (detekt.yml), unit tests, golden check, debug APK (CI runs this)
scripts/test.sh --record              # re-record the golden images (review the PNGs before committing)
scripts/test.sh --quick FilterGoldenTest   # only the named test classes, golden images compared (about 10 s); ODEON_RECORD=1 records them
scripts/test.sh --maestro             # install the debug APK on the standard emulator and run maestro/ offline
scripts/run.sh shot.png               # build, install on the standard emulator, start, screenshot (--demo: against `pnpm demo`)
scripts/emulator.sh                   # the standard emulator's serial, created and started when needed (AVD "openodeon", Pixel 6, API 36)
./gradlew :app:installDebug -PapiUrl=http://10.0.2.2:3000 -Pevent=5adb5d25-9de6-45f9-992c-8ec6772c2dd5   # against `pnpm demo` (chanclachella's id)
scripts/bundle-content.sh http://localhost:3000 chanclachella   # refresh bundle/ (by slug; the manifest gets the event's id)
node apps/android/scripts/export-fixtures.ts   # (repo root) block fixtures for the goldens, after a schema change
adb logcat -s Odeon                   # seeding, sync rounds, live channel, device, push, reminders
./gradlew :app:assembleRelease          # one APK per ABI (arm64-v8a, armeabi-v7a, x86_64); bundleRelease for Play
scripts/install-go.sh                   # openodeon Go (com.openodeon.go) on the one phone connected, built into app/build-go
scripts/run-scan.sh shot.png            # openodeon Scan (com.openodeon.scan, the scan/ module) on the standard emulator
adb reverse tcp:3000 tcp:3000           # Go on the emulator reads a link made by `pnpm demo` (http://localhost:3000/go/…)
adb shell am start -a android.intent.action.VIEW -d "openodeon-go://open?link=http%3A%2F%2Flocalhost%3A3000%2Fgo%2F<token>" com.openodeon.go
```

Toolchain: Gradle 9.8.1 (wrapper) on JDK 17, AGP 9.4.1 with its built-in Kotlin, Kotlin 2.4.21, Compose BOM
2026.09.00, kotlinx-serialization 1.11.0, OkHttp 5.5.0, Coil 3.6.3, Media3 1.11.1, androidx.browser
1.10.0, the system's `android.webkit.WebView` (a form's page), MapLibre Native 13.6.1, ZXing core 3.5.3 (Apache-2.0, a ticket's QR code; R8 keeps its encoder alone), Play Install Referrer 2.2 (a tenant with link hosts only), JNA 5.19.1, Robolectric 4.17 (SDK 34), Roborazzi 1.77.0. `ANDROID_HOME` or
`local.properties` with `sdk.dir`; the Rust toolchain from `rust-toolchain.toml` and cargo-ndk for the AAR.

Gradle properties: `versionName` and `versionCode` (gradle.properties), for development `-PapiUrl` and
`-Pevent` (an event id; replace the bundle manifest's), `-Ptenant=<dir>` (the tenant seam, `app/tenant.gradle`)
and `-Pgo` (openodeon Go, `app/go.gradle`; not with `-Ptenant`). Both seams build into
the same outputs as the plain build (`app-debug.apk`), so build again without the flag before testing the
event's app, or give the second build its own directory with `-PodeonBuildDir=<dir>` (under `app/`), as
`scripts/install-go.sh` does.

How to run and drive the app on the emulator, which tests to run for which change, and where a
view's iOS counterpart is: [`../DEVELOPING.md`](../DEVELOPING.md).

## Inputs

| Path | What | Written by |
| --- | --- | --- |
| `generated/org/**` | decoders of snapshots, feeds and blocks; `Capabilities`, `AppIcon` | `pnpm codegen` |
| `generated/res/values-*/strings.xml` | interface strings from `packages/i18n/catalogs/app` | `pnpm codegen` |
| `bundle/` | a fresh install's content: `manifest.json` (with `feeds`), `<locale>/snapshot.json`, `<locale>/<feed>.json` for every feed | `scripts/bundle-content.sh` (the root script) |
| `app/src/test/resources/fixtures/en.json` | the schema's block fixtures and fixture feeds (`collections` and `collection:food-trucks` included) | `scripts/export-fixtures.ts` |
| `apps/fonts/*.ttf`, `*.OFL.txt` | the eight families a theme can name (`THEME_FONTS`), each with its licence, copied into the APK's `fonts/` assets at build time (`fontAssets`) | the renderer's woff2 files (`packages/renderer-web/assets/fonts`), decompressed |
| `packages/map-style/assets/{sprite,glyphs}` | the map's SDF sprite and glyphs, copied into the APK's `map/` assets at build time (`mapAssets`) | `@openodeon/map-style` |
| `crates/bindings-uniffi/build/android/OpenodeonCore.aar` | the Rust core and store with their Kotlin bindings | `crates/bindings-uniffi/scripts/build-aar.sh` |
| `target/debug/libopenodeon_ffi.{dylib,so}` | the core for the JVM tests | `cargo build -p openodeon-bindings-uniffi` |

Every user-facing string is an `R.string` / `R.plurals` from `generated/res` (`app.search.placeholder` is
`R.string.app_search_placeholder`); `pnpm i18n:check` maps them back to catalog ids. The
organizer's overrides of those strings (the snapshot's `strings`) are not applied: that is not
built. It means reading every `stringResource` through the overrides, and formatting an override's
named ICU arguments where a resource takes positional ones. Layout is left to right only. `res/font/nunito.ttf` (SIL Open Font License 1.1, its notice and text in `nunito.OFL.txt`, which Android does not allow beside the font) is the
`rounded` font design.

The theme's `fonts` name families of a fixed list, which every build carries as assets (`fonts/<name>.ttf`,
Latin, SIL Open Font License 1.1, each licence beside its file): `display` draws the titles (Material's
`display*`, `headline*` and `titleLarge`), `body` every other style (`ThemeEngine.typography`). A
role without a family is the system font in the theme's `fontDesign`. A variable file is drawn at
the weight asked for, held inside its axis; Archivo Black and Bebas Neue have one cut, drawn as it
is. Characters a file lacks are the system font's. Code set in a monospaced font stays so.

openodeon Go's own screens (the start screen, a link being opened, why one did not open) wear
openodeon's look, not a theme's (`go/GoBrand.kt`): the greys of `assets/README.md` in the device's
light or dark mode, the symbol and Sora (`apps/go/brand/sora.ttf`, SIL Open Font License 1.1, its
licence beside it), which only Go carries, as the asset `brand/sora.ttf` (`app/go.gradle`).

A role can also name a font file of the organizer's own (`fonts.displayFileId`, `fonts.bodyFileId`:
a media item of type `font/ttf` or `font/otf`), which wins over its family. `ThemeFontFiles` keeps
such files under the app's files (`theme-fonts/`, one file per address of an original, so a new
upload is a new file): `AppRoot` asks for what the theme names once the media say where it is and
again after each round of sync, draws the theme again when a file arrives, and removes the files
the theme names no more. A file on the device draws from the first frame of the next launch,
offline included; until it is there the role is drawn as without it (its family, else the system
font). A file that could not be fetched is asked for again after each round of sync; one that is
no font, or that the system does not read as one, is not kept and its address is not asked again
until the next launch. Every weight is declared with the weight axis set: a variable file follows
it, a file of one weight is drawn as it is at every weight, never thickened. A font of the theme
(a family or a file) has no italic and is never slanted: emphasis in such text stays upright.
openodeon Go keeps one such store for the drafts it opens.

## Layout (`app/src/main/kotlin/com/openodeon/app`)

| Package | Role |
| --- | --- |
| `OpenodeonApplication`, `MainActivity` | process start, foreground/background (ProcessLifecycleOwner), per-app language before Android 13 |
| `AppContainer` | the object graph by hand: OkHttp, the store, the syncer, the live channel, the network callback (never built in Go, see `go/`) |
| `AppModel` | locale, snapshot, lookups, favorites, settings, sync status as one `StateFlow`; sync rounds as the core's `SyncScheduler` runs them (one at a time, requests made during a round merged into the next); the server's answers through the core; the store opened in `start`, a failed state with a retry when it cannot be |
| `ClientInfo` | `X-Odeon-Client` with the generated `Capabilities` hash; `caps` only after `400 caps_unknown` |
| `sync/` | `ContentBundle`, `OfflineStore` (the Rust `Store` on `Dispatchers.IO`, its file opened on first use), `SyncClient` (cancellable calls), `Syncer` (a `SnapshotSource`, the pointer's or Go's draft, then the feeds the core's `planFeeds` names, paged by its `feedStep`), `Feeds` (what a snapshot needs; `collections` with any `collection:<key>`), `LiveChannel` (the stream over OkHttp, its lines handed to the core's `LivePolicy`, whose actions it performs), `CoreBridge` (`moment`, query context), `LocaleMatch` |
| `content/` | `ContentSource` (queries, items, search over the store), `Editions` (the other editions a snapshot lists), `Lookups`, `MediaUrls` (variants, loopback rewrite), `CollectionItems` (custom items presented by the core's `presentCollectionItem` under their collection's schema from the `collections` feed, refs named) |
| `blocks/` | `BlockRegistry` (`type@major` to a composable, moments, `block:` switches), one view per block (a schedule's agenda, calendar and compact day picker in `ScheduleDates`), `Markdown`, `Formats` (venue time, festival days, months), `Components`, `CollectionValues` (a custom item's fields as text, credits one row per role), `SessionModel` (a session's headliners, support, minimum age and the line under its title: place, label, "with …", "N times"), `ActivityViews` (activity rows, facts, roles, fields by the core's `presentActivityFields`) |
| `map/` | `MapSource` (the store's `mapData`, the style online, offline or the fallback), `MapCanvas` (MapLibre: features source, uploaded icons, selection filters, camera, hit-testing, location), `MapSheet` (three heights), `MapScreen` (the map screen and its sheet), `MapViews` (`map@1`, the places map, attribution), `MapModel` (rows, chips, search) |
| `navigation/` | `Navigator` (tabs + More, a back stack per tab; each route in a stack is an entry under which the shell saves what the screen holds, kept while it stays in its stack and dropped when it leaves), `Destination`/`Links` (link targets), `AppLink` (push, scheme and app links, `LinkConfig`, `PendingLinks`), `InstallLink` (the Play install referrer's link), `Opener` (Custom Tabs, intents) |
| `ui/` | `AppRoot` (theme, gates, moments, `BlockEnv`), `Shell` (bottom bar, predictive back), `ScreenPage`, detail screens, search, My schedule, More, settings, `ElementIds` (an element's `testTag` is the iOS app's `accessibilityIdentifier`, read by UI automation as its resource id) |
| `theme/` | `ThemeEngine`: `AppTheme` to Material 3, shapes, spacing, the families and the font design, motion scaled by the system animator setting; `ThemeFontFiles`: a theme's own font files on the device |
| `update/` | `Gate` (the core's `appGate`: forced update, suspension, update prompt, maintenance, in that order), `KillSwitches`, their screens |
| `device/` | `DeviceSync` (registration with its proof of work, the device id switch, profile `PATCH`, favorites upload, `401`, deleting the data), `DeviceClient` (the device API over OkHttp), `KeystoreIdentityStore`, `DeviceServices` (wires them, push, reminders and the permission to the model) |
| `forms/` | `FormAddress` (the page's address from the snapshot's `event.formsUrl`), `FormPages` (the rules: what is the form's page, its post, the same page on another host, a link out) and `FormLoad` (one load of the page: what the web view may load, where a navigation goes, where the page stands); `form@1` is `blocks/FormBlockView`, the page in its sheet `ui/FormSheet` (`FormWebViews`, `FormWeb`: the web view kept through a new configuration) |
| `promos/` | `PromoSlots` (a screen's slots in reading order: `promo@1` blocks, the lineup, schedule and places lists, an item's screen; the search, favorites and More screens' own slot, `messageOrGroups`: the message as one row, else one group per section), `PromoScope` (one draw per screen through the store's `drawPromos`, the showing's seed, a redraw when a list reports other rows, the content changes, a promo starts or stops, or the app comes back), `ListLayout` (a list's rows and groups as the core reads them, and where its promos go), `screenPromos` (where the core puts the promo of search, favorites or More: above the message or a section's heading, above More's first row); `promo@1` and the promo itself are `blocks/PromoBlockView` |
| `insights/` | `Insights` (each counting moment as one call, recorded in order off the main thread: foreground and background of the process, screens, entity pages, partner and promo impressions and clicks, ticket taps, map opens, push opens), `LocalInsights`, `ScreenView` and `Modifier.impression` (half the logo or promo visible for one continuous second, once per showing of a route and key), `StatsJob` (the send on going to the background, a `JobScheduler` job with a network constraint) |
| `push/` | `Push` and `FcmTransport` (the optional `:push-fcm` module by reflection), `PushMessage` (`data.odeon`), `Notifier` (channels, the notifications the app posts) |
| `reminders/` | `ReminderPlan` (which reminders, pure), `Reminders` (what is set, kept in the store), `AndroidAlarms`, `ReminderReceiver` (fire, boot) |
| `tickets/` | My tickets (G3): `MyTickets` (claims under the install's identity, links kept until answered in `SealedPendingClaims`, refresh, removal, a pass's bookings, the availability of the moment), `TicketClient` (the device calls of My tickets and `/availability`), `TicketRules` (the groups, a session's button, the `sale` style's cards), `QrCode` (ZXing's encoder, the quiet zone); the screens are `ui/TicketScreens.kt` |
| `go/` | openodeon Go only: `GoLink` (both link forms), `DraftClient` (`GET /v1/app/draft`, ETag check, `GoError`) and `DraftSource` (the draft as a round's snapshot), `GoSession` (the graph of one opened link), `GoController` (state, the remembered link, foreground, network), `GoScreens` (start, opening, errors, and over the shell the preview button, its menu and the shake that opens it), `GoButton` (where the button rests, `ShakeDetector`), `CodeScanner` |

## Sync, the live channel and the server's answers

- **The store** opens in `AppModel.start`, off the main thread. `StoreException.Unavailable` (a lock,
  an I/O error, a full disk; nothing deleted) shows the generic error with "Try again", which opens it
  again; the device services start once it is open. Go's `GoSession` opens its store on `Dispatchers.IO`
  and reports `Unavailable` as `GoError.Offline`, whose screen retries.
What to read, when to reconnect and what the server's answers mean are the Rust core's (CONTRACT.md
"What the apps do", vectors in `packages/schema/vectors/sync.json`); the app does the I/O
and performs what the core answers.

- **Rounds** check the snapshot, then read the feeds `planFeeds` names from their cursors (it is
  given the pointer's `heads` and the store's cursors, and leaves out a feed already at its head), for the
  edition `Store.edition` names, which `applyFeed` is given back: up to three at once in `neededFeeds`
  order, each paged while `feedStep` says so (at most 200 pages; an edition that moved stops the feed),
  one feed's failure reported without stopping the others. `SyncScheduler.finish` folds the reports:
  a full round follows a moved edition once, `succeeded` sets the status, `offline` the offline bar.
  A round that stores a new snapshot reads every feed it needs, whatever asked for it (`layout`,
  `draft`). The network coming back runs a full round when the last one did not succeed.
- **Other editions.** A snapshot lists in `event.editions` the editions a block's query names
  besides its own. After its own feeds, a full round reads the feeds `planEditionFeeds` names for
  each of them, asked with `edition=<that id>` from the cursor of the name the store holds them
  under (`sessions@<id>`) and reported under that name. The pointer's `heads` say nothing of them,
  the bundle holds none (a first launch reads them from the network), and neither the live channel
  nor a `feed` event reads them. A block whose query names a listed edition is drawn in it
  (`BlockEnv.inEdition`: that edition's items, lookups, time zone and festival days; nothing of it
  is "on now"; no map), one that names an edition the snapshot does not list is not drawn, and an
  item's screen opens in the edition that holds it (`ContentSource.locate`: the snapshot's, else
  the latest listed one), a participant's or a place's with its sessions of each other edition
  under that edition's name. Search, My schedule, reminders and maps are the snapshot's edition's.
- **The live channel** hands every line, the stream's opening and end to `LivePolicy` and performs its
  actions: `connect` after a wait with `Last-Event-ID`, `sync` (a round, after the event's spread),
  `stop`. A stream that opens after one had been open runs a full round; the reconnect waits are the
  `retry:` hint or 5 to 10 s, a doubling jittered backoff after a failure, `Retry-After`; the network
  coming back brings a waiting reconnect forward.
- **`503 organization_suspended`** (CONTRACT.md, Suspended organizations) from a feed or the stream: the
  content is hidden behind the maintenance screen with the app's own text, kept in the store's settings
  (`shell.suspended`) so a restart offline shows it too. The stream is not held while it lasts; the next
  round whose pointer check succeeds without that answer clears it. A device call answered so is not
  retried on a timer. The pointer's maintenance snapshot shows the same screen through `maintenance`.

## Devices, push, reminders and links

- **Registration** runs after the first render, in the app scope: a challenge, its proof of work on
  `Dispatchers.Default` (16 bits: about 0.2 s on the emulator, ~200k hashes/s), `POST /v1/devices`. The
  id and secret are AES-GCM sealed with an Android Keystore key in `noBackupFilesDir`; nothing of the
  app goes to backup or device transfer (`allowBackup=false`, `data_extraction_rules.xml`). It needs the
  event's uuid, the shown snapshot's `event.id` (`AppContainer.eventId`), which the bundled snapshot
  carries too; without one the app does not register.
  Failures retry after the core's `deviceRetryMs` (30 s doubling to 30 min, ±20 %, never shorter than
  `Retry-After`) and when the network comes back. The install id is not logged.
- **The device id switch.** Favorites carry the store's device id, a local UUID until registration.
  Adopting an install id rewrites every entry written under another id with `setFavorite(item, state, 0)`
  (same state, `updatedAt` + 1 ms, pending) before each upload, under `OfflineStore.favoriteLock`, so the
  server never sees a foreign `deviceId` and a crash mid-switch heals on the next round. The same rewrite
  re-posts every favorite after a `401` or after "delete my data".
- **Delete my data** (settings): `DELETE /v1/devices/{id}`, then the identity and the pending state are
  forgotten and local favorites kept. The app stays off the server until the attendee taps "Sync with
  the event's server again". That mark is a sealed file beside the identity (`<identity file>.paused`),
  so a store rebuilt after corruption does not register the install again.
- **Favorites** upload in batches of 500 after a toggle (2 s debounce), on foreground and after
  registration; the answer is merged with the store's Rust merge and the batch acknowledged. An entry the
  server can never take (bad id, negative `updatedAt`, `400`/`422` with its index) is dropped, not retried.
- **Push**: `settings.gradle.kts` includes `:push-fcm` only for a tenant whose directory holds
  `google-services.json`, which the build agent writes from the Firebase client stored with the event's
  Android push credential (the admin's Push settings); `tenant.gradle` turns that file into the SDK's
  resources. Without it the APK has
  no Firebase or Play services code and push is unavailable. A message in the foreground is shown by
  `Notifier`; in the background FCM shows it on the `odeon.announcements` channel. A tap carries the
  `odeon` extra either way; `MainActivity` hands its link to `PendingLinks` and the shell opens it once
  the content says the target exists (entity, screen as tab or pushed, page by `event.pageUrls`, url).
  `MainActivity` is exported, so the extra is trusted only on an intent that also carries the install's
  `NotificationKey` (32 random bytes in `noBackupFilesDir`, compared in constant time), which only
  `Notifier`'s intents carry: those may open a web address, an email or a phone number and count as a
  push open. Any other intent, FCM's background notifications included, opens in-app targets only and
  counts nothing (`LaunchIntent.read`).
- **Permission**: asked after a first favorite, with a rationale, or from settings; never at launch.
  Settings shows the state and opens the system settings once the dialog cannot be shown again.
- **Deep links**: `<scheme>://session/<id>`, `participant`, `place`, `article`, `screen/<id>`,
  `settings`, `map/<mapId>?feature=<id>` and `collection/<key>/<id>` (a custom item, the key a slug),
  for a tenant with `urlScheme`. A custom item whose collection the store does not hold makes a round
  read that feed and `collections` (the core's `syncRequestLinked`) before the link opens or is dropped.
- **App links**: `https://<host><linkPath>/<target>`, the same targets but `settings`, for a
  tenant whose `tenant.json` has `linkHosts` (the canonical one first) and `linkPath` (`/app`, or
  `/app/<eventId>`). `tenant.gradle` adds an `autoVerify` intent filter per host for `<linkPath>` and
  everything under `<linkPath>/` (never `/apple`), and `BuildConfig.LINK_HOSTS` and `LINK_PATH`.
  `AppLinks.fromAddress` reads both forms from the intent through one parser (`fromTarget`/`fromParts`),
  the grammar of the iOS app and the server: ids `[A-Za-z0-9_-]{1,64}` after one percent-decoding, a
  collection key a slug, a feature an id or `place:<id>`, exact segment counts; a trailing slash, a kind
  in any case and unknown query parameters are accepted. Any listed host in any case answers,
  `<linkPath>` alone opens the app on its home. Android opens the app without
  asking only once the host's `assetlinks.json` names the app's signing certificate; until then the
  link opens the browser. Share on a place, a session, an activity, a participant, a custom item and
  a map feature sends the item's app link on the first host and nothing else (the title is the
  subject); without link hosts the map feature shares the scheme's address and the others have no
  Share. openodeon Go claims no host and shares on the address
  its draft gives (the snapshot's `event.appLinkUrl`, `LinkConfig.sharing`): the link the event's
  app shares, which opens that app and never Go.
- **The link through a Play install**: a build with link hosts, and only that build, has the
  Play Install Referrer library (`installreferrer`, which talks to the Play Store app, not Play
  services) and `PlayInstallReferrer` (`src/referrer`), found by name from `navigation/InstallLink`.
  On the first launch ever `MainActivity` starts `InstallLink` in the app scope, so the first screen
  never waits: it marks the read as done in SharedPreferences (`install`), then reads the referrer
  (10 s at most, the connection always ended) and hands its `odeon_link` (a percent-encoded target,
  among Google's own pairs) to `PendingLinks.offerFromInstall`. An answer later than 5 s after the read
  started is dropped, and so is any answer once the person has tapped a link in the process (a push,
  a deep link or an app link, the one to the home included), before or after it. A failed, missing or
  unreadable referrer opens the home and is never read again. The default build and
  openodeon Go have neither the library nor the filters.
- **Reminders**: `AlarmManager.setWindow` with a 10-minute window centred on `start - lead` (no exact-alarm
  permission; in Doze it may wait for a maintenance window, so the text says when the session starts).
  A cancelled session (`cancelledAt`) gets none. Planned again when favorites, content, language, time
  display or lead time change, which drops the reminder of a session cancelled since; set again at boot
  and after an update.
- **Statistics**: the store counts per the snapshot's `app.measurement` and the attendee's
  choice (`AppModel.State.measurement`, read with every stored snapshot). `ask` puts one question at
  first launch; `choice` and `ask` show a switch under Privacy in settings, and every value but `off`
  shows the sentence about the counters. The pending counts go to `POST /v1/devices/{id}/stats` on
  the foreground and, from `StatsJob`, on the background: registered, online, one send at a time,
  acknowledged on 204. openodeon Go marks its stores as previews (`markPreview`) and has no `StatsJob`.
- **Debug builds**: `DebugPushReceiver` hands a push to the same handler FCM's bridge calls, or a stand-in
  token: `adb shell am broadcast -n <appId>/com.openodeon.app.debug.DebugPushReceiver --es token t1`.

## Tickets

What CONTRACT.md "In the apps", "My tickets" and "Claimed tickets" say, drawn by `ui/TicketScreens.kt` and `blocks/DataBlocks.kt`.

- **`tickets@1`'s `sale` style** (`SaleTicketsView`): while the snapshot has `event.ticketsUrl`, a card per public `edition` and `days` admission of the `ticket-types` feed (not `requiresCode`, sale not ended; `sale.type.<id>`), its days, description and price in `ticketsCurrency` minor units ("Free" for 0), its state of the moment from `GET /v1/events/{id}/availability` (few left, in checkouts, sold out; "On sale …" before `saleFrom`), and one button (`sale.buy`) opening `{ticketsUrl}?source=app` in a Custom Tab, with a claim code (below). Without `ticketsUrl` the block draws its props as the other styles do, which is nothing for a block made for `sale`. The core's `neededFeeds` names `ticket-types` for a `sale` block, and the store lists the feed whole (`allItems`).
- **A session's button** (`SessionTicketButton`, `session.buy`): one that `sellsNatively` opens `{ticketsUrl}?session={id}&source=app` until its `saleUntil`; "On sale …" before `onSaleAt`, few left, "in checkouts" (no button), sold out, from `/availability` when read, else the feed. Any other session keeps its `tickets` link (`detail.tickets`). The availability read last is kept in the store (`tickets.availability`) and shown offline as it was.
- **Claiming**: `<scheme>://order/<token>`, `<scheme>://ticket/<token>` (the order page's "Save to the app", an `intent:` address pinned to the package) and the app links `<linkPath>/order/<token>`, `<linkPath>/ticket/<token>` are `AppLink.Claim` when the token has the server's shape (a lowercase uuid, `.v` or `.m` for a ticket only, 22 base64url characters), else `AppLink.BadClaim`, which says the link is not valid instead of opening the home; the install referrer's link refuses both. A token is never logged (`toString` leaves it out), never sent but in the claim's body. A claim runs under the install's identity, registering first when the install has none yet (`DeviceSync.identityForTickets`); `401` forgets the identity and claims again once. The link is kept until the server answers, sealed by the identity's Keystore key in `noBackupFilesDir/claims-<event>.bin`, and claimed again on launch, foreground and the network back. A claim from the checkout's Custom Tab reaches a new `MainActivity` over the tab; it is handed to the one under it with `CLEAR_TOP`, which closes the tab, and My tickets opens with what the claim did (`tickets.claimed`).
- **A checkout claimed by itself** (`tickets/CheckoutClaims.kt`, `MyTickets.openingCheckout`): the checkout opens as `{ticketsUrl}?source=app#claim=<code>`, the install's 32-byte claim code (base64url), kept sealed beside the pending links in `noBackupFilesDir/checkouts-<event>.bin` (Go: per preview): one at a time, used again by every opening until an order is claimed with it, it ends, or an hour passed since the last opening. The app asks `POST /v1/devices/{id}/claims` about it: while the Custom Tab is open every 4 s for 10 minutes, then every 15 s until 45 minutes; back in front, and at launch while a code waits, at 0, 2, 4, 7, 11, 16, 22, 30, 40, 50, 60, 75, 90, 105 and 120 s; a `429` waits its `Retry-After` (4 s at least). `claimed` keeps the tickets as a claim does and drops the code; when they are new, the app comes back over the tab (`MainActivity.bringToFront`, `CLEAR_TOP`, which closes it) and My tickets shows them; after "Save to the app" claimed the order first nothing more shows. `ended` drops the code once the tab is closed. The checkout opens as a partial Custom Tab, a sheet 90% of the screen's height over the app, when the browser gives a session (`CheckoutTab`, bound once the event sells; `<queries>` names the Custom Tabs service): the app stays visible under it, so it keeps asking and may start its Activity over the tab (`BAL_ALLOW_VISIBLE_WINDOW`). Without a session the tab is a full one: Android freezes the app's process about 10 s after the tab covers it, so the claim lands when the person closes the tab. Every Custom Tab takes the app's ground as its toolbar and navigation bar and the palette's light or dark for the browser's controls, whatever the phone's setting.
- **My tickets** (`more.tickets` under More while the install holds tickets, has links waiting or the event sells; without a More tab `open.tickets` in the bar of every root screen while it holds tickets; `tickets.list`): sessions to come by time, passes and day tickets, then what is over, cancelled or blocked, dimmed with its state in words; pull to refresh. `GET /v1/devices/{id}/tickets` replaces the store's set on launch, foreground, a pull and after a claim, once the install claimed a link or holds tickets, and after `recovery()` says the store was rebuilt, which restores them; a ticket the server stops returning goes.
- **A ticket** (`ticket.<id>`): its QR code (`ticket.qr`) drawn from `secret` at level L on an opaque white card with a quiet zone of 4 modules whatever the theme, at full brightness while it shows; why there is none (cancelled, blocked, not paid); the type, the session's title, time and place, the holder, the order's code; a pass's uses and bookings, a booking's pass; Share (`ticket.share`, the `shareUrl`), "Change the name" opening that page for a personalized ticket claimed with `manage` (the holder's name is not edited in the app), and "Remove from this phone" (`ticket.remove`, `ticket.remove.confirm`; not for a booking). All of it offline.
- **On a session's screen**: the tickets the phone holds for it (`session.ticket.<id>`) and, for a holder of a pass claimed with `manage`, "Book with my pass" (`session.book`), its state asked of the server when the screen opens (bookable, booked with its cancel button `booking.cancel.<bookingId>`, overlaps, closed, not open, sold out, no uses left), a pick among several passes (`session.book.pass.<id>`), and "Booking needs a connection" offline.

## Maps

- **Drawing.** `map@1` `full` alone on a screen is the map screen: the map edge to edge and a sheet of
  three heights (search over what the map draws, chips of the tag kind most places on it carry, else
  place kinds, every named feature by `position`; a picked feature shows its picture, description, what
  is on now and next at a place, directions, share and its page; a custom item shows what its
  collection's schema presents: subtitle, picture, text, a few values, its link and its screen). `inline` and the places block's `map`
  variant draw a still map in the screen's flow (a swipe scrolls the screen, a tap opens the map screen
  or the place). A place's and a custom item's page offer "See on map"; `<scheme>://map/<mapId>?feature=<id>` opens one.
- **Style.** The store's `mapStyleJson` (from the kept files once every one is there, else the API);
  a style not stored yet is fetched, kept and drawn from the API; without one (no map, or nothing
  reachable) the core's `mapPlacesStyle` on the palette, as on iOS. `odeon://map/` is `asset://map/` (the APK's copy
  of the sprite and glyphs), which MapLibre reads, `pmtiles://file:///…` reads the kept tile file.
- **Offline files** (`sync/MapFiles`, beside the store in `files/maps/<store>/`): after every round the
  store's plan runs: styles are fetched, files downloaded to `<path>.part` (resumed with a range request)
  and renamed once whole (a tile file is checked against its sha256 name), files no style names are
  deleted. Policy: styles always; overlay images once the app shows a map (a `map@1` block or a places
  map); tile files (up to 64 MB) only on an unmetered network until a map is opened, then on any network
  for the rest of the process. A download that would leave less than 32 MB free is not started. A build's
  bundle seeds the styles and files it carries (`manifest.mapStyles`).
- **Position.** Asked for when the locate button is pressed, never on opening; MapLibre's location
  component on its default engine (the platform `LocationManager`, no Play services). The button cycles
  follow and heading; the compass shows while the map is turned.

## openodeon Go

A second build of the same sources that opens the draft of any event's app from a link, without a bundle
and without an account. `-Pgo` applies `app/go.gradle` (before `tenant.gradle`): application id
`com.openodeon.go` and label "openodeon Go" (installable beside the event's app), `BuildConfig.GO`, the
`openodeon-go` URL scheme on `MainActivity`, an empty bundle, and `src/go/`: a manifest overlay that drops
the notification and boot permissions and the reminder receiver, and `PlayCodeScanner`, Google's code
scanner (`play-services-code-scanner`, no camera permission), the only Play services code of either build,
found by name from `go/CodeScanner`. No product flavors: they would rename `assembleDebug`.

Builds for testers (Play's internal testing track, TestFlight) come from
`.github/workflows/openodeon-go.yml`: see "openodeon Go for testers" in `apps/build-agent/README.md`.

- **Links**: `{server}/go/{token}` (everything before `/go/` is the API's base, path prefixes included) or
  `openodeon-go://open?link=<that address, percent-encoded>`, from an intent, the scanner or the clipboard.
  The token is never read.
- **Opening**: `OpenodeonApplication` builds `GoController` instead of `AppContainer`. A link's draft is
  fetched first (`GET /v1/app/draft`, the caps hash and `caps` after `400 caps_unknown`, the body checked
  against its `ETag`), its `event.id` names the store file (`go-<sha256 of the base, 12>-<event id>.sqlite`),
  the draft of the content locale is put into it, and a `GoSession` builds the model, the syncer and the
  live channel around it. Another link, or "Close preview", tears it down (its store closes a few
  seconds later, once no screen of it is drawn). The last link is kept in SharedPreferences (`go`) and
  reopened at launch.
- **The launch screen** (`go/GoLaunch.kt`, `ui/LaunchScreen.kt`; the launch image inside a centred
  square of 136 dp on the launch background, which a tenant build's window and system splash
  screen show before the first frame, `tenant.gradle`): a draft that sets a launch image or a
  launch background shows it over the shell when it opens, and the menu's "Show launch screen"
  (`go.launch.show`) shows it again. It goes by itself 1.6 s after its image has loaded (waited for
  4 s at most), or at a tap or Back (`go.launch`).
- **Refresh**: `DraftSource` is the round's snapshot source in place of the pointer, sending
  `If-None-Match`; a round asks for it on `draft`, `layout`, every open of the stream, a refused stream,
  the foreground and the menu's reload, so a changed draft re-renders through the normal
  snapshot path and a note says "Draft updated". The stream is `GET /v1/app/draft/live?token=`, opened
  without an edition, with a preview's `LivePolicy` (no random delay). `410` (expired) and `401`/`404` (invalid) forget the link; a snapshot this
  build cannot read shows the update screen; anything else on opening is offline, with retry.
- **Off**: no `DeviceServices` (registration, favorites upload, push, reminders, the permission prompt)
  is built, so settings show none of them; `AppRoot(gates = false)` shows no update or maintenance screen
  (the draft has neither anyway). Favorites stay in the store. Debug builds allow cleartext (the debug
  network security config), which a link from a development server needs; release builds do not.

## openodeon Scan (`scan/`)

The check-in app: one store app for every install, application id `com.openodeon.scan`, label
"openodeon Scan". A Gradle module of its own (`:scan`), not a seam of `:app` as Go is: it shows no
event content, so it carries none of the app's code, bundle, MapLibre or Media3, and none of Go's.
It shares the Rust core (the AAR, whose `ScanEngine` decides, queues and syncs: CONTRACT.md,
"openodeon Scan"), the interface strings (`generated/res`, the app catalog's `app.scan.*`) and the
license list's build (`licenses.gradle.kts`). `./gradlew :scan:assembleDebug`; `scripts/test.sh`
runs its tests, compares its goldens and gates its licenses with the app's.

- **Flow** (`ScanController`, no Android in it): opening the store (`noBackupFilesDir/scan/checkin.sqlite`),
  pairing (`parseScanPairingCode`, `scanPairRequest`, `applyPairing`), sync rounds (launch, foreground,
  every minute while in front, the network back, a scan queued while online, the offline switch
  turned off), scans (`beginScan`, the 800 ms ask, `finishScan` or `finishScanUnanswered`; a code is
  dropped while one waits for its answer or a result waits to be dismissed), the probe every
  `scanProbeIntervalMs()` while local-first, counts (the server's while online, else the device's),
  undo (the last, or one of the recent list), search and check-in by ticket (`names` devices),
  `checkExpiry` on launch and foreground, "Unpair and erase". `ScanError.Unpaired` deletes the token
  and shows pairing with the reason. Every engine call runs on one thread of its own.
- **Token** (`KeystoreTokenStore`): AES-GCM sealed with an Android Keystore key, beside the store;
  nothing goes to backup or a new phone. A device whose token is lost is wiped and pairs again.
- **Camera** (`camera/CameraScanner`): CameraX `Preview` and `ImageAnalysis` (the latest frame only,
  1280x720) read by zxing-cpp (`io.github.zxing-cpp:android`, Apache-2.0, a native reader, QR codes
  only), continuously; the same text is handed on at most once a second. Google's code scanner
  (Go's) is a modal screen that returns one code per tap and lives in Play services, so Scan has
  no Play services code. The camera is asked for on the pairing screen with its reason, or on
  entering a scanner.
- **Results** (`ui/Scanner.kt`): ok green with a check, a refusal red with a bar, a test ticket or a
  type's `checkInText` amber with a warning, each with its tone and vibration pattern
  (`FeedbackPlayer`); read out by TalkBack (an assertive live region). The type's `checkInText`
  shows on an admission (`ok`) only, which then stays until dismissed; others clear after 1.5 s
  (ok) or 4 s. A list without a name is called by what it admits: its session's title, its day,
  or "Whole edition" (the automatic list of an edition that sells passes or day tickets).
- **Element ids**: `scan.pair.camera`, `scan.pair.paste`, `scan.pair.submit`, `scan.lists`,
  `scan.list.<listId>`, `scan.sync`, `scan.status`, `scan.scanner`, `scan.result`,
  `scan.result.dismiss`, `scan.torch`, `scan.offline`, `scan.undo`, `scan.recent` (Android: the
  recent scans' panel), `scan.counts`, `scan.search.open`, `scan.search.field`,
  `scan.search.row.<ticketId>`, `scan.checkin`, `scan.device.open`, `scan.unpair`, `scan.unpair.confirm`,
  `scan.link.paired.ok`.
- **Invite link**: the manifest registers `openodeon-scan://pair`, which the button of an invite
  link's page (`{server}/scan/pair/odeon_cp_…`) opens as `openodeon-scan://pair?link=<that address,
  percent-encoded>`. `ScanActivity` hands the address to `ScanController.openLink`: on the pairing
  screen it pairs as a code does (the engine reads the address, and the link itself pasted into the
  field); a paired scanner keeps its pairing and shows a dialog saying to unpair first, since
  pairing erases the scans waiting to upload; a link that launches the app waits for the store to
  open. On the emulator:
  `adb shell "am start -a android.intent.action.VIEW -d 'openodeon-scan://pair?link=<percent-encoded link>'"`.
- **Debug builds** take a code as if the camera read it (pairing or a ticket):
  `adb shell am start -n com.openodeon.scan/.ScanActivity --es scan '<text>'`. A release build ignores it.
- **Tests** (`scan/src/test`): `ScanFlowTest` drives the controller over the real engine (the host
  core through the Kotlin bindings) against a fake server: pairing and its errors, an invite link (on the pairing screen, on a paired
  scanner, while the store opens), an online answer,
  a timeout decided on the device and uploaded under the same nonce, local-first after three misses
  and the offline switch, undo, counts, a revoked device back on pairing without its token, and the
  token never in the store file. `golden/ScanGoldenTest` (Roborazzi): every kind of result, pairing,
  the lists, the scanner offline, the device and search, in `scan/src/test/snapshots/`.
- The launcher icon is the openodeon symbol on green (`res/drawable/scan_launcher_foreground.xml`).
  Not built: an install script for a phone (`scripts/run-scan.sh` is the emulator's).

## Forms

The website draws every form (CONTRACT.md, Forms). The app shows the form's own page in a web
view; it holds no field, rule or post of its own, and the `forms` feed tells it only that a form
is public, its key, its title and its button's label.

- **Where**: a `form@1` block is a card: the block's heading and intro and one button, titled by
  the form's `submitLabel`, else "Open the form" (`card`; `inline` is the same column without
  the card). The button and a `form` link (a button, a menu item, a card, a promo) open
  `Route.Form`, a sheet route (`Route.isSheet`): the `Shell` keeps the route under it drawn, as it
  was, and shows `ui/FormSheet`, a Material 3 `ModalBottomSheet`, over it. Opening and closing the
  sheet does not count as another showing of the screen under it, so its promos and counters stay.
- **The address** (`forms/FormPages.kt`, `FormAddress`): the server says where the forms' pages
  are, in the snapshot's `event.formsUrl`, already in the snapshot's language. The page is
  `{formsUrl}/{key}?source=app&theme=light|dark`, put together as text: `source=app` (no title and
  no frame of the page's own, the post declares the app) and `theme` from the app's palette
  (`LocalIsDark`). The app reads nothing out of the address and adds no locale. A snapshot without
  `formsUrl` has no form: a `form` link does not resolve and `form@1` draws nothing. The content
  bundled into the build (`bundle/`) names none, so offline from the first launch there is no
  form until the app has read a snapshot from the server. A debug build only
  (`BuildConfig.DEBUG`) reads a development server's `localhost` as the host the API is reached at
  (`10.0.2.2` on the emulator), on the site's own port.
- **The sheet**: as tall as the screen under the status bar. At the top stays a bar as the iOS
  app's: a text button "Close" at the start in the primary colour (`form.close`), then the form's
  title, else the event's name (`titleMedium`, semibold, one line, an ellipsis, a heading), and a
  hairline. It is the only title: the page shows none in the app. Under it the web view, on the
  theme's background until the page has drawn, so a dark sheet never flashes white, with a
  progress ring until the page is there. A page that does not load gives way to a message and
  "Try again" (`form.retry`), which loads the form's page again; the page puts back what it parked
  of the answers. The message is "not found" when the site answers `404` or `410`, else the
  generic error. While the ring or the message shows, the web view under it takes no touch and
  is hidden from TalkBack. A form gone from the feed, or switched off, shows "not found".
- **Closing**: the drag handle, a drag down from the bar, a tap outside, the close button and Back
  ask to close the sheet. The app then asks the page one fixed question with `evaluateJavascript`,
  `document.querySelector("[data-odeon-form-dirty]") !== null` (the page marks itself from the
  first change until it shows the form sent or closed). When it is true a dialog asks "Discard
  your answers?" (`form.discard.confirm`, `form.discard.keep`); when it is false, or no page is
  shown, the sheet closes at once. A drag that starts on the page is the page's (the web view
  takes the gesture from the sheet), so scrolling the form never moves the sheet. After a post
  the page shows the form's thanks; the sheet stays open until the person closes it.
- **A new configuration** (dark mode, the font size, a window resized): the Activity is made
  again, the web view is not. `FormWebViews`, a `ViewModel` of the Activity, holds each open
  sheet's `FormWeb` by the sheet's stack entry; the web view's context is a
  `MutableContextWrapper` that is given the new Activity, and the view is put into the new sheet
  as it was: the answers, the step and the scroll position stay, nothing is loaded again. The
  page keeps the ground it opened on. A web view scrolls the control being typed in above the
  keyboard by itself only in the Activity it was made in, so whenever the web view gets shorter
  while it has the focus the app asks the page for it (`FormWeb.FOCUSED_INTO_VIEW`,
  `scrollIntoView` on the focused element, which follows the page's scroll margins). When the
  system takes the process, the sheet comes back with the stack and loads the page again, empty:
  what the page parks of the answers is in the web view's `sessionStorage`, which ends with the
  process. The same when the system destroys the Activity alone ("Don't keep activities").
- **The keyboard**: the sheet's content ends above the keyboard (`contentWindowInsets` hold the
  IME), so the web view is as tall as what shows and the page scrolls the focused control into
  view.
- **The web view** (`android.webkit.WebView`, one per sheet): scripts on (the proof of work, the
  steps), DOM storage on (the page parks what was typed in `sessionStorage`, which is that web
  view's alone), no JavaScript interface, no file or content access, mixed content never allowed,
  no window of its own (`setSupportMultipleWindows(false)`: a `target=_blank` link is a
  navigation like any other), no position, Safe Browsing as the system has it, the text at the
  device's font scale between 85 and 200 %. Nothing is kept from one form to the next: cookies
  are refused (`CookieManager.setAcceptCookie(false)`; the form's web view is the app's only one,
  and a Custom Tab is the browser's), the HTTP cache is not read (`LOAD_NO_CACHE`), form data is
  not saved, and closing the sheet destroys the web view and clears the app's web storage, cookies
  and cache. No header of the app goes with its requests: a post counts against the address, not
  the install. A certificate the system does not trust ends the load (`onReceivedSslError` is not
  overridden).
- **Where it may go** (`FormLoad`, asked by `shouldOverrideUrlLoading` for navigations and
  redirects and by `shouldInterceptRequest` for every request). Origins are compared as scheme,
  host and port (the scheme's own when none is written), paths as written; an address with a user
  or a password, or a backslash before its query, is none of the following and is not opened
  outside either. In the main frame, in this order:
  1. the form's page: its origin and its path exactly, any query and fragment;
  2. the form's post: `{base}/_/forms/{id}` on that origin, `{id}` a lowercase UUID and nothing
     after it, `base` being `/form/{eventId}` when the page is under an event's id and empty
     otherwise (the challenge under it is fetched by the page and is no navigation);
  3. until the page has drawn after a load or "Try again": a redirect of the server to `https`
     with the page's own path and query on another host is followed, and that host is the page's
     from then on; any other navigation is refused and the sheet shows the failure with "Try
     again";
  4. once the page has drawn: a link the person tapped, that no server redirected, opens outside:
     a web address (the privacy notice, the button after sending, any other page of the site) in
     a Custom Tab, `mailto:` and `tel:` in the person's apps;
  5. anything else is dropped: a script, a timer or a redirect opens nothing.

  A frame of the page loads its document from the page's origin only (a request for a frame's
  document is told by its `Accept: text/html…`; one to another origin is answered with an empty
  `403`) and opens nothing in the app. The web view does not ask `shouldOverrideUrlLoading` about
  a POST: the site's policy (`form-action 'self'`) keeps a post on its origin, and
  `shouldInterceptRequest` answers any main-frame request that is not 1 to 3 with an empty `403`,
  which is the failure state.

## Custom collections

- **`collection@1`**: the items of the block's `custom` query, each a card of the core's
  `presentCollectionItem` under the collection's `jsonSchema` (the `collections` feed, found by the
  item's `collectionId`; without it an item is named by `name`, else `title`, and has no fields).
  `grid`: cards in columns (two on a phone, one at the largest font size), the image on top, every
  card keeping its place once one has an image; `list`: rows with the image at the end. A card shows
  the title, subtitle, text (paragraphs joined, cut to a few lines), up to two (grid) or three (list)
  labelled values in the schema's order, the labels of yes/no fields that are true, and the link's
  host, opened in a Custom Tab. Values follow the content locale and the time zone times show in;
  a `ref` shows the referenced participant's, place's, session's or custom item's name when the store
  holds it and is left out otherwise (a media ref always). A tap on a card opens the item's screen;
  the link stays a button of its own.
- **An item's screen** (`CollectionItemDetail`, `Route.CollectionItem`, `Destination.CollectionItem`):
  the picture, the collection's name, the title (the collection's name when the item has none), the
  subtitle, the link, "See on map" when a feature of the edition's map stands for the item, share
  (its app link), the text as paragraphs and every field as a labelled list
  in the schema's order (`CollectionValues.entries`). A ref to an item the store holds opens its
  screen, a media ref is a picture, a web address opens in a Custom Tab, a yes/no value is a check or
  a cross that TalkBack reads as checked or not. No favourite: favourites name sessions, participants
  and places only. Opened from a card, the map sheet's "See details", search and deep links.
- **Search**: hits of `collection:<key>` are rows of the presented title, subtitle and picture, in a
  section per collection titled by its name from `collections` (else its key), after the built-in
  kinds, by name then key (`SearchModel.custom`, `SearchModel.sections`).
- **Sync**: any `collection:<key>` a snapshot needs (a block's query, a map feature's target) brings
  `collections`; the bundle carries both like any other feed.

## Tests (`app/src/test`)

- `SyncTest`: seeding every locale and feed once, offline, the caps retry, cursors and deltas, a refused
  snapshot, a new one, live events, a round asked for while another hangs (the foreground miss), call
  cancellation, the network callback, a forced update across restarts, the language switch, favorites,
  a participant's and a place's sessions by the core query.
- `DeviceTest`: the proof of work, registration, favorites written before it uploaded once under the
  install id, a crash mid-switch, `401` and registering again, offline toggles, the server's newer entry,
  a toggle during an upload, batches of 500, refused entries, the profile `PATCH`, deleting the data, the
  HTTP client's requests and errors.
- `NotificationTest`: push payloads for every link kind and unknown versions and kinds, links resolved
  against the bundle and opened through the navigator (a custom item's included), deep links (the
  collection form and its key's checks), app links (every target, the home, hosts and their case,
  look-alike paths, a link path with an event id, percent-encoding), the grammar shared with iOS and
  the server (ids, segment counts, the lenient forms), an item's shared app link, the install
  referrer's `odeon_link`, a tapped link winning over it, and the first-launch read (a link, none, a
  failure, a hang, a late answer, once),
  reminder rules and scheduling.
- `LogicTest`: gates, kill switches, the shared moment vectors, theme mapping and motion, the registry
  against `Capabilities` and lenient decoding, feeds, festival days, timetable lanes, a session row's place,
  a lineup row's next performance, links, markdown, media, navigation.
- `FormTest`: the page's address from each shape of `formsUrl` and none without it (the bundle
  names none), a debug build's `localhost`; the rules as tables of addresses (the page exactly:
  the host's case and port, a trailing dot, a user, a backslash, `%2e%2e`, the key's case; the
  post of the page's own shape only); what one load does (a tapped link out, nothing without a
  tap or after a redirect, a redirect to the same page on another host followed, any other
  navigation before the page has drawn a failure, a redirect to itself, frames, a main-frame
  request that is not the form's refused, `404`/`410` missing); the client leaves
  `onReceivedSslError` alone; a `form` link resolving and not, the kill switch, the `forms` feed
  a block or a link brings and the bundle's read with this build's types; the card and its
  button drawn (Robolectric), nothing drawn for a missing form or without an address; and the
  sheet: the screen under it not shown again, the web view's address and settings, a link out
  handed to the opener, a failed page and "Try again", "not found", the web view hidden from
  TalkBack while not shown, an untouched form closing at once, a form with answers asking on
  Close, Back and the sheet's dismissal, and the web view kept through a new configuration.
- `TicketsTest`: buyers' links in both forms and the bad tokens and the referrer they refuse, a token never in a link's text, a claim through the store under an identity registered on the way, a link kept offline and claimed later, a busy server and refusals, `401` and registering again, revoked links and removal, a rebuilt store restored, the availability kept offline, the groups, a session's button, the `sale` style's cards, and the QR code read back by ZXing's reader with its quiet zone.
- `GoTest`: preview links in both forms, http and https, path prefixes and junk; the draft client's 200,
  ETag mismatch, 304, 401/404/410 and caps retry; the draft as a round's snapshot through the store,
  `draft` events and an expired link.
- `StringsTest` (Robolectric): the generated strings and plurals in every locale, and the platform's
  abbreviated lengths (`Formats.duration`).
- `SearchTest`: what a search result row shows for a session, a participant, an article, a partner,
  a question and a custom item; sections in order, custom collections by name.
- `LauncherIconTest`: the tenant's adaptive launcher icon (`app/tenant/LauncherIcon.java`), opaque tiles
  and icons on a colour, and the resources it writes.
- `CollectionTest`: the feeds a collection block and a map's custom features make a round read; a
  block's query and its collection's definition resolved over the fixtures and over the store seeded
  offline from a bundle; presentation, ref names, an item without its definition; what a card shows
  of its values in two locales; a map feature's custom item and where its "See details" leads; an
  item's screen (every field, refs that open, a title from the collection); a link's collection read
  in a round the snapshot does not need, and a key the server does not have.
- `MapTest`: the sheet's rows, chips and search, map links and routes, the shared map link in both forms, the fallback style against the
  shared vectors, the camera, attribution, the feeds a map reads. `MapFilesTest`: styles and files kept,
  resuming, a bad hash, the metered policy, a full disk, stale files, the bundle.
- `golden/BlockGoldenTest` (Roborazzi): every block fixture, one image per type, in en, en dark and de,
  in `src/test/snapshots/blocks/`, and one more per type (`-venue`) of the fixtures marked `venue`,
  with the event as a venue. `golden/CollectionGoldenTest`: `collection@1` over
  `resources/collections/exhibitors.json` (every role and kind of field), both variants, at the
  largest font size, in `src/test/snapshots/collection/`. `golden/MapGoldenTest`: the
  map screen's sheet over the stand-in, a custom item's included, in `src/test/snapshots/map/`.
  `golden/TicketGoldenTest`: the `sale` style, My tickets (and empty, and at twice the font size), a ticket, a cancelled one, a pass with its bookings, and a session's button, tickets and booking in each state, in `src/test/snapshots/tickets/`.
  `golden/CollectionItemGoldenTest`: a custom item's screen with every kind of field, one without a
  picture and a missing one, at twice the font size, in
  `src/test/snapshots/collection-item/`.
- `maestro/smoke.yaml`: offline from the bundle through tabs, a participant, a favorite and search.
  `maestro/map.yaml`: offline, a place's "See on map", the sheet's list, a feature picked from it and
  its page.
