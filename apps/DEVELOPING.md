# Working on the iOS and Android apps (`apps/ios`, `apps/android`)

Read this before changing either app. It is a document to open when needed, not one loaded into
every session; the element ids a flow taps are in [`ELEMENT-IDS.md`](ELEMENT-IDS.md), to grep.

Paths are from the repository root (`platform/`). Each app's README has its layout and inputs.

## A UI change goes to both apps

Unless the request names one platform, a change to what a screen shows or does is made in
`apps/ios` and in `apps/android`, with one commit per app (`ios: …`, `android: …`). Both apps
draw the same blocks from the same snapshot, so every view has a counterpart:

| What | iOS (`apps/ios/Sources`) | Android (`apps/android/app/src/main/kotlin/com/openodeon/app`) |
| --- | --- | --- |
| a block | `BlockRegistry/Blocks/<Name>Block.swift` (several small blocks share `ContentBlocks`, `CountdownTicketsBlocks`, `NewsFaqSponsorsBlocks`) | `blocks/<Name>BlockView.kt` (`ContentBlocks`, `DataBlocks`) |
| schedule parts | `BlockRegistry/Blocks/Schedule{Block,Controls,Dates,Timetable}.swift` | `blocks/Schedule{BlockView,Controls,Dates,Timetable}.kt` |
| detail screens | `Details/DetailViews.swift`, `Details/ActivityRows.swift` | `ui/DetailScreens.kt`, `blocks/ActivityViews.kt` |
| shell, tabs, bars | `Navigation/AppShellView.swift`, `UI/Adaptive.swift` | `ui/Shell.kt`, `ui/Chrome.kt`, `ui/ScreenPage.kt` |
| search, favorites, More, settings | `Search/`, `Details/FavoritesView.swift`, `Settings/` | `ui/SearchPage.kt`, `ui/Pages.kt` |
| filters | `UI/FilterViews.swift`, `UI/VisitorFilters.swift` | `blocks/FilterViews.kt`, `blocks/VisitorFilters.kt` |
| shared components | `UI/Components.swift`, `UI/Markdown.swift`, `UI/PictureViewer.swift` | `blocks/Components.kt`, `blocks/Markdown.kt`, `blocks/PictureViewer.kt` |
| map | `Map/` | `map/` |
| forms | `Forms/FormPage.swift` (the page's address and what the web view may open), `Forms/FormSheet.swift` (the sheet and its web view), `BlockRegistry/Blocks/FormBlock.swift` (the card) | `forms/FormPages.kt` (`FormAddress`, `FormPages`, `FormLoad`), `blocks/FormBlockView.kt`, `ui/FormSheet.kt` (the sheet and the web view kept through a new configuration) |
| promos | `Promos/` | `promos/`, `blocks/PromoBlockView.kt` |
| openodeon Go | `Go/` | `go/` |
| My tickets, the `sale` style's data, claims (G3, J3, J5) | `Tickets/`: `TicketWallet` (claims, kept links, refresh, passes), `TicketSale` (types, availability, the choice's rules and the checkout's address), `SalePicker` (the cards, the stepper, the bar, a session's sheet), `TicketViews` (My tickets, a ticket, a session's tickets and booking, My tickets' group under More with today's ticket), `EmailViews` (finding tickets by email, the address in My tickets), `TicketQR`; the `sale` style in `CountdownTicketsBlocks`, a session's button in `Details/DetailViews.swift` | `tickets/` (`TicketRules`: the choice's rules and the checkout's address), `ui/SalePicker.kt` (the cards, the stepper, the bar, a session's sheet), `ui/TicketScreens.kt`, `ui/EmailScreens.kt` (finding tickets by email, the address in My tickets), My tickets' group under More with today's ticket in `ui/Pages.kt` |
| openodeon Scan (check-in) | `Scan/`, its own target `OpenodeonScan` (`com.openodeon.scan`): `ScanModel` (the flow over the engine), `PairingView`, `ListsView`, `ScannerView` (and the result), `SearchView`, `DeviceView`, `ScanCamera` (AVFoundation); tests `apps/ios/OpenodeonScanTests`, run `scripts/run-scan.sh` | its own module, `apps/android/scan` (`com.openodeon.scan`): `ScanController` (the flow over the engine), `ui/` (pairing, lists, scanner and result, search, device), `camera/` (CameraX and zxing-cpp); tests `scan/src/test`, run `scripts/run-scan.sh` |
| theme | `ThemeEngine/` | `theme/` |
| golden tests | `apps/ios/OpenodeonSnapshotTests/<Name>GoldenTests.swift` | `apps/android/app/src/test/kotlin/com/openodeon/app/golden/<Name>GoldenTest.kt` |

When the table does not name the file, grep the other app for something both sides share: an
interface string (`t("app.search.placeholder")` on iOS is `R.string.app_search_placeholder` on
Android), a block's type name (`ActivitiesBlock`), or an element id (`accessibilityIdentifier("picture.close")`
is `testTag("picture.close")`).

## How much to verify

Pick the first row that matches the change; do no more than it says.

| The change | While iterating | Before the commit |
| --- | --- | --- |
| text, colour, spacing, size, order: layout only | `test.sh --quick` on the golden suite that draws it, if one does (about ten images per app, of composite screens); look at the images that changed, or at the app with `run.sh` | nothing more: ci runs the full `test.sh` |
| a gesture, scrolling, navigation, a sheet, the keyboard, animation, anything a still image cannot show | the row above, then `run.sh` it on the simulator or emulator, drive it with a Maestro flow and screenshot the result | the same |
| no pixels: logic, sync, parsing | `test.sh --quick` on the test class | the same |

A golden image that changed is part of the commit. One that changed without the change explaining
it is a bug, not something to record.

## Tests

| | iOS (`apps/ios`) | Android (`apps/android`) |
| --- | --- | --- |
| named suites, about 20 s | `scripts/test.sh --quick FilterGoldenTests PayloadTests/testEveryLinkKind` | `scripts/test.sh --quick FilterGoldenTest LogicTest` |
| record the goldens of those suites | `ODEON_RECORD=1 scripts/test.sh --quick FilterGoldenTests` | `ODEON_RECORD=1 scripts/test.sh --quick FilterGoldenTest` |
| everything (CI runs this), 1 to 2 min once built | `scripts/test.sh` | `scripts/test.sh` |
| record every golden | `ODEON_RECORD=1 scripts/test.sh` | `scripts/test.sh --record` |

- Android's `test.sh` compiles the core's bindings from the host build (`-PcoreBindings`) and builds
  no APK; an APK needs the AAR, which `run.sh` builds.
- iOS names are test classes, not files: one file can hold several. `--quick` refuses a name
  that is no class or test and lists the classes.
- Recording writes only the images that differ from their reference (iOS: `Golden.swift`; Android
  renders the same bytes again), so `git status` after it lists what changed. On iOS the run that
  recorded an image still fails that test; run again without `ODEON_RECORD` to see it pass.
- Golden images: `apps/ios/OpenodeonSnapshotTests/__Snapshots__/<Suite>/`,
  `apps/android/app/src/test/snapshots/`. Read the PNG to look at one.
- The iOS references are valid on the pinned simulator only; `test.sh` finds or creates it.

## Running the apps

One command per app builds it, installs it on the standard simulator or emulator, starts it and
saves a screenshot. Each prints the device's id, which Maestro takes as `--device`.

```sh
apps/ios/scripts/run.sh shot.png              # the bundled content (the fixture "Demo Festival"), offline
apps/android/scripts/run.sh shot.png          # the bundled content (chanclachella), offline
apps/ios/scripts/run.sh --demo shot.png       # against the demo server; the same for Android
apps/android/scripts/run.sh --no-build shot.png   # start the installed build again
apps/android/scripts/run.sh --shot shot.png   # only a screenshot of the app as it is now
apps/android/scripts/run.sh --perf shot.png   # the release build under the debug key (build type `perf`)
apps/ios/scripts/run.sh --tenant apps/fixtures/tenant shot.png   # a tenant's app; the same for Android
apps/ios/scripts/run.sh --go "$(pnpm -s demo:api go-link)" shot.png   # openodeon Go on a draft; the same for Android
apps/android/scripts/run.sh --tenant apps/fixtures/tenant --frames frames/   # the launch as pictures, ten a second
```

- `--tenant <dir>` builds the tenant seam (`apply-tenant.sh`, `tenant.gradle`) into its own
  directory and installs the tenant's app beside the event's. `apps/fixtures/tenant` is a tenant
  with an icon, a launch image (white, pure green and pure blue bars, wider than tall, transparent
  around them) and a launch background (`#E4572E`); it has no `bundle/`, so each app gives it its
  own bundled content. Copy it to the scratch directory to try other values.
- `--go <link>` builds openodeon Go into its own directory and opens it on an app preview link,
  with the preview button showing (`go.button`; a Debug build's `-OdeonGoButton YES` on iOS,
  `--ez odeon.go.button true` on Android), as a flow cannot shake the device. `pnpm demo:api go-link`
  prints a link of the demo server; `--port <port>` names a scratch install's.
- `--frames <dir>` records the launch and writes it as pictures (`001.png` and on, ten a second,
  half size), for what one screenshot cannot show: the launch screen, a fade, a gap between two
  screens. Look at a few of them, or at all of them on one sheet:
  `ffmpeg -i <dir>/%03d.png -frames:v 1 -vf "select='not(mod(n\,3))',scale=150:-2,tile=24x1" -fps_mode passthrough sheet.png`.
- `ODEON_DEMO_PORT=<port>` with `--demo` runs the app against another install (`pnpm demo --scratch`).

openodeon Scan on iOS: `apps/ios/scripts/run-scan.sh shot.png` (`--reset` erases it first). The
simulator has no camera: pair by typing the `qr` text of `POST /v1/checkin/pairings` into
`scan.pair.paste` and pressing Enter; a Debug build's scanner has a field, `scan.debug.code`, that
takes a ticket's secret as if the camera had read it. Pairing by an invite link on iOS:
`xcrun simctl openurl <device> 'openodeon-scan://pair?link=<the https link, percent-encoded>'`
(the first time the system asks "Open in openodeon Scan?": tap Open); on a paired scanner it shows
the system's alert instead, whose button has no id and is tapped by its text, Done. On Android:
`adb shell "am start -a android.intent.action.VIEW -d 'openodeon-scan://pair?link=<the link, percent-encoded>'"`
(the demo server's link from the emulator is `http://10.0.2.2:3000/scan/pair/<token>`); on a paired
scanner the dialog's button is `scan.link.paired.ok`. Its elements are the `scan.` ids of
`ELEMENT-IDS.md`.

- Judge speed (scrolling, a tab switch, a push) on an optimised build only: `run.sh --perf` on
  Android, and on a phone `install-go.sh --perf` (Android) or `install-go.sh --release` (iOS). A
  debug build of either app is several times slower.

- The devices are fixed, and the scripts create and start them: the simulator "iPhone 16 Pro" on
  iOS 27.2 (`apps/ios/scripts/simulator.sh`, 1206x2622) and the emulator "openodeon", a Pixel 6 on
  Android 16 (`apps/android/scripts/emulator.sh`, 1080x2400, no window). Use no other.
- A phone may be plugged into this machine. Install on a physical device only when the user asks.
  For your own `adb` and Gradle calls: `export ANDROID_SERIAL=$(apps/android/scripts/emulator.sh)`;
  they then leave the phone alone. In zsh a variable holding `adb -s <serial>` is not split into
  words, so do not build commands that way.
- The Android script fails when another app is in front instead of taking the screenshot.
- The demo server (`pnpm demo`, port 3000) serves the festival chanclachella, event id
  `5adb5d25-9de6-45f9-992c-8ec6772c2dd5` (`ODEON_EVENT` names another). Check it is up:
  `lsof -iTCP:3000 -sTCP:LISTEN`. The same content in both apps makes a side-by-side comparison.

## The launch screen

What the platforms fix, which a design has to fit before any code:

- Android 12 and later show the system's splash screen before the app draws, and nothing replaces
  it: a background colour and one icon on a canvas of 288 dp, of which only a circle of 192 dp is
  sure to show. No full-screen image, no text, no layout. An image inside a centred square of
  136 dp is whole in that circle, which is why the launch image has that size on both platforms.
  The app's own first frame then repeats the same picture, so nothing jumps.
- iOS shows a storyboard (`apply-tenant.sh` writes a tenant's) before any code runs: static views
  only. The system keeps a picture of it per installed app, so a changed launch screen shows on a
  fresh install (`run.sh --tenant` uninstalls first).
- A colour is sRGB everywhere: the storyboard names the colour space (`customColorSpace="sRGB"`),
  as a colour without one is drawn in the display's, oversaturated on a P3 screen. Compare a
  screenshot's pixels with the tenant's `splashColor`.
- The launch image is a PNG; both builds fit it into the square whole, whatever its shape.
- Verify one with `run.sh --tenant apps/fixtures/tenant --frames <dir>` on both apps, and a
  draft's in openodeon Go with `run.sh --go <link>` and the menu's `go.launch.show`.

## Driving the apps

Taps, swipes and typing go through Maestro. An element has the same id in both apps (iOS
`accessibilityIdentifier`, Android `testTag`), so a flow that names elements by `id:` drives
either. `ELEMENT-IDS.md` lists them, one a line: grep it for the screen at hand
(`grep -n 'ticket' apps/ELEMENT-IDS.md`) instead of reading it through. One that is
not there yet: `grep -rn 'accessibilityIdentifier' apps/ios/Sources` or
`grep -rn 'testTag' apps/android/app/src/main`, or list what is on screen:
`maestro --device <id> hierarchy | grep resource-id`.

```sh
maestro --device <id> test apps/maestro/demo.yaml   # one flow for both apps, after run.sh --demo
```

- Write a flow of your own in the scratch directory, starting from `apps/maestro/demo.yaml`. Give
  the app a few seconds after a launch (`extendedWaitUntil`) before the first tap.
- A new element that a flow would tap gets the same id in both apps, and a line in `ELEMENT-IDS.md`. On Android the tag goes on
  the element that takes the tap, and the content of a sheet, a dialog or a menu needs
  `Modifier.elementIds()` at its root (`ui/ElementIds.kt`).
- A form's fields are the web page's. Inside the sheet on Android the page's own HTML ids are the
  resource ids (`form-volunteers-name`); on iOS a flow names a field by its text. The question
  before answers are discarded is the system's dialog on iOS: tap its buttons by their text.
  Maestro's `hideKeyboard` is the Back key on Android, which closes the sheet when no keyboard is
  up.
- Where the apps differ: the settings choices (`settings.language`, `settings.timeFormat`,
  `settings.reminders`) are a menu button on iOS and a group of rows on Android, where the option
  is tapped by its text; Android's code scanner is Google's and has no ids; `back` is Android only.
- `apps/android/maestro/` holds the Android app's offline flows over its own bundled content
  (`scripts/test.sh --maestro`); the iOS app has none.
- Without Maestro, on Android: `adb shell input tap <x> <y>` from a screenshot's pixels,
  `adb shell input swipe x1 y1 x2 y2 300`, `adb shell input keyevent KEYCODE_BACK`.

## openodeon Go on the simulator and emulator

`run.sh --go <link>` of either app (above). The link is an app preview link: the admin's
"openodeon Go" button makes one, and so does `pnpm demo:api go-link` (the platform root).

## openodeon Go on a plugged-in phone

Only when the user asks. One command per platform; each builds into its own directory, so the
event's app's build stays as it is.

```sh
pnpm go:android    # apps/android/scripts/install-go.sh: the one phone connected; builds into app/build-go
pnpm go:ios        # apps/ios/scripts/install-go.sh: the one iPhone on a cable; builds into build/dd-go
pnpm go:android --perf    # arguments go to the script; `pnpm go:ios --release`
```

The iOS one signs with the developer's team from `apps/ios/local.xcconfig` (gitignored,
`DEVELOPMENT_TEAM = <id>`) or the `DEVELOPMENT_TEAM` environment variable; the script says so when
neither is there.
