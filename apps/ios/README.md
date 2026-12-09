# iOS app (`apps/ios`)

One SwiftUI app (iOS 18, iPhone, bundle id `com.openodeon.app`) that renders any published app
document offline-first. Content lives in the Rust offline store, seeded from the bundle on first
launch and kept current by sync rounds and the live channel. The Xcode project is generated from
`project.yml` (XcodeGen) and not committed.

How to run and drive the app, which tests to run for which change, and where a view's Android
counterpart is: [`../DEVELOPING.md`](../DEVELOPING.md).

## Commands

```sh
scripts/test.sh                               # XCFramework if missing, SwiftLint (.swiftlint.yml), fixture, package and license checks, unit and golden tests (CI runs this)
scripts/test.sh --quick FilterGoldenTests     # only the named test classes, without the checks (about 20 s)
ODEON_RECORD=1 scripts/test.sh --quick FilterGoldenTests   # also write the golden references that fail (review, then commit)
scripts/run.sh shot.png                       # build, install on the pinned simulator, launch, screenshot (--demo: against `pnpm demo`)
scripts/simulator.sh                          # the pinned simulator's udid, created when missing
xcodegen generate                             # the Xcode project alone, after adding or removing a file
scripts/bundle-content.sh http://localhost:3000 festival-demo   # refresh Bundle/, the content a fresh install shows
node apps/ios/scripts/block-fixtures.ts       # (repo root) block fixtures for the goldens, after a schema change
scripts/install-go.sh                         # openodeon Go on the iPhone connected by cable
scripts/run-scan.sh shot.png                  # openodeon Scan on the pinned simulator (--reset: erased first)
```

Launch arguments, for development: `-OdeonApiURL <url>`, `-OdeonEvent <event id>`,
`-OdeonOffline YES` (`Sources/App/OpenodeonApp.swift`).

## Inputs

| Path | What | Written by |
| --- | --- | --- |
| `Generated/` | Codable decoders of snapshots, feeds and blocks | `pnpm codegen` |
| `Resources/Localizable.xcstrings` | interface strings from `packages/i18n/catalogs/app` | `pnpm codegen` |
| `Bundle/` | a fresh install's content | `scripts/bundle-content.sh` |
| `.tenant/`, `.go/`, `Sources/Info.plist` | the tenant seam and the generated Info.plists (gitignored) | `scripts/apply-tenant.sh`, run by XcodeGen |
| `crates/bindings-uniffi/build/` | the Rust core as an XCFramework with its Swift bindings | `crates/bindings-uniffi/scripts/build-xcframework.sh` |
| `licenses.json` | the open-source software the app ships | `scripts/licenses/licenses.ts` |
| `local.xcconfig` | this developer's signing team, for device builds (gitignored) | by hand |

## Tests

- `OpenodeonTests/`: unit tests. A file holds several test classes; `--quick` takes class names.
- `OpenodeonScanTests/`: openodeon Scan's flows over the real engine and a fake server, and its
  golden images (`__Snapshots__/ScanGoldenTests/`), in the scheme `OpenodeonScan`; `test.sh` runs
  both schemes and `--quick` takes their classes alike.
- `OpenodeonSnapshotTests/`: golden images of every block fixture and of the screens the suites
  build, compared with `__Snapshots__/<Suite>/`. The references are valid on the pinned simulator
  only, an iPhone 16 Pro on iOS 27.2. Every suite records through `Golden.record`
  (`Golden.swift`): with `ODEON_RECORD=1` only an image that fails its comparison is written again.
- `maestro/smoke.yaml`, `maestro/map.yaml`: flows over the bundled content, offline.
  `maestro --device <simulator udid> test maestro/smoke.yaml`.

## Tickets

`Sources/Tickets/` holds what the app shows of the event's own sale and of the tickets it claimed
(CONTRACT.md, "In the apps" and "My tickets"):

- A buyer's link (`{scheme}://order/{token}`, `ticket/{token}`, or the same after the app link's
  path) is claimed under the install's device identity, registering first when there is none. The
  link is kept in the Keychain until the server answered it, so one opened offline is claimed
  later. A token is never logged and never taken from the first launch's link claim.
- The tickets are the offline store's (`replaceTickets`), refreshed at launch, in the foreground,
  on a pull and after a claim; a rebuilt store is filled again from the server.
- A ticket's QR code is drawn from its secret with Core Image (level L), on white with a quiet zone
  of four modules, at full brightness while it shows.
- `tickets@1`'s `sale` style lists the store's `ticket-types` items (`allItems`; the core's feed
  plan names the feed for a `sale` block) with the availability endpoint's states, and opens
  `{ticketsUrl}?source=app` in the in-app browser.

## Builds

`Openodeon` is the event's app; `ODEON_TENANT_DIR=<dir> xcodegen generate` makes it a tenant's
(`scripts/apply-tenant.sh`). `OpenodeonGo` is openodeon Go (`com.openodeon.go`): the same sources
with `ODEON_GO`, no bundled content, opened on the draft of any event's app by a link.

The launch screen (`Sources/UI/LaunchScreen.swift`) is the launch image inside a centred square
of 136 points, on the launch background. A tenant build's system launch screen is a
storyboard `apply-tenant.sh` writes to that layout, and the app keeps the same picture up until
its content shows. openodeon Go shows a draft's over the shell when the draft sets an image or a
background, and again from its menu's "Show launch screen" (`go.launch.show`); it goes 1.6 s
after its image has loaded (waited for 4 s at most) or at a tap (`go.launch`).

`OpenodeonScan` is openodeon Scan (`com.openodeon.scan`), check-in at the door and nothing else
(CONTRACT.md, "openodeon Scan"). It is built from `Sources/Scan` alone, with `UI/L10n.swift` and
the string catalog, over the Rust core's `ScanEngine`; the other two targets leave `Sources/Scan`
out. Its icon and privacy manifest are in `ScanResources/`, its Info.plist is generated at
`.scan/Info.plist` and its camera prompt in every locale in `.scan/Resources/`.

- Screens: pairing (camera, the code's text or an invite link), the device's lists, the scanner of
  one list with the result over it, search (`names` devices), the device's page with "Unpair and
  erase".
- An invite link's page (`{server}/scan/pair/{token}`) opens the app with
  `openodeon-scan://pair?link=…`, the target's URL scheme. Unpaired, the app pairs with it, also
  when the link launches it; paired, it keeps its pairing and says to unpair first
  (`ScanModel.open(link:)`). On the simulator:
  `xcrun simctl openurl <device> 'openodeon-scan://pair?link=<the https link, percent-encoded>'`.
- The camera is AVFoundation's metadata output on the back camera: QR codes are decoded as frames
  arrive, with no tap and no pause between tickets, and the torch is the same device's.
- The device token is in the Keychain (this device only); the engine's store is
  `Application Support/Scan/checkin.sqlite`, out of backups. Every engine call runs on the
  `ScanCore` actor, off the main thread.
- Sync rounds: at launch, back in the foreground, every minute (not while the offline switch is
  on), when the connection comes back, and after a scan queued while the server answers. While
  local-first it probes every `scanProbeIntervalMs()`.
- The simulator has no camera. A Debug build's scanner has a field (`scan.debug.code`) that takes a
  code's text as if the camera had read it; Release builds leave it out.
