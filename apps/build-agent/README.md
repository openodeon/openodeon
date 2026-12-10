# odeon-build-agent

Builds the native apps of an openodeon install on a Mac you control, for the organizers' own App Store and Play accounts. The agent pulls work: it needs no inbound connection, so the Mac can sit outside the server's network, behind NAT, on a desk.

## What it does

1. Claims the oldest build a person started in the admin, for a platform it builds.
2. Checks the frozen manifest against its sha256 and its schema, and the toolchain against the manifest's pins (Node, Xcode, JDK, fastlane majors).
3. Downloads every file the manifest names (bundled content, icon, launch image), checks each against its sha256 and writes the tenant directory in its workspace.
4. For a real build only, fetches the build's store credentials. They stay in memory and in the environment of fastlane; the Android upload keystore is the one file written (mode 0600, in the workspace's `secrets/`). iOS signing uses an ephemeral keychain named after the build.
5. Runs `fastlane <ios|android> dry_run`, or `build` then `upload` (`fastlane/Fastfile`).
6. Sends its log lines with every credential masked (the server masks them again), its state, and what it built (names, sizes, sha256).
7. Removes the workspace, the secret files and the keychain, whatever happened.

A heartbeat renews the build's lease every few minutes. If the agent dies, the lease runs out and another agent (or the same one, restarted) takes the build again, up to three attempts. If a person cancels the build, the running lane is stopped. An agent builds one app at a time.

## Set it up

On the Mac:

- Xcode (the major the server pins, `BUILD_TOOLCHAIN` in `packages/core/src/builds/service.ts`), `xcodegen`, `jq`
- JDK 17 and the Android SDK (`ANDROID_HOME`)
- Rust with the iOS and Android targets (the Rust core's XCFramework and AAR are built on first use, see `crates/bindings-uniffi`)
- Node 24 and pnpm, fastlane 2
- a checkout of the openodeon release the server runs, `pnpm install` at its root

On the server, an instance admin issues the agent's token, shown once:

```sh
curl -X POST https://api.example.org/v1/instance/build-agents \
  -H 'content-type: application/json' --cookie "$SESSION" \
  -d '{ "name": "mac-mini-1", "platforms": ["ios", "android"] }'
```

`POST /v1/instance/build-agents/{id}/revoke` stops a token at once.

## Run it

```sh
export ODEON_BUILD_AGENT_TOKEN=odeon_ba_...
export ANDROID_HOME=~/Library/Android/sdk
node apps/build-agent/src/main.ts run --server https://api.example.org
```

| Option | |
|---|---|
| `--platform ios,android` | what this Mac builds (default: both, narrowed to what the token allows) |
| `--dry-run` | builds unsigned (an iOS simulator app, an Android debug APK), uploads nothing and asks for no credentials, whatever the manifest says. No store account needed |
| `--once` | claims one build, or none, and exits; the exit code is 1 when it failed |
| `--keep` | keeps each workspace for debugging (secret files are removed regardless) |
| `--work-dir <dir>` | where workspaces go (default: the system's temporary directory) |
| `--skip-toolchain-check` | builds when the tools differ from the manifest's pins |
| `--insecure` | allows plain http to another machine (only http to this machine is allowed otherwise) |

The token is read from the environment only, so it never shows in `ps`, and it is removed from the environment fastlane and Gradle see.

Run it under `launchd` to keep it going. Logs go to stdout and to the build's log in the admin.

`node apps/build-agent/src/main.ts bundle ios <api-url> <event-id|event-slug> [out-dir]` fetches an event's bundled content with the shared `scripts/bundle-content.sh`, for building an app by hand. The event's id names it on every request; a slug, the form typed by hand, names it for the first one only, and the manifest holds the event's id.

## The tenant directory

Both apps build for a tenant through their seams, `apps/ios/scripts/apply-tenant.sh` (run by XcodeGen) and `apps/android/app/tenant.gradle` (`-Ptenant=<dir>`). The agent writes the directory (`src/tenant.ts`):

```
tenant.json          { appId, displayName: { locale: name }, defaultLocale, version, buildNumber, urlScheme, splashColor,
                       linkHosts: [host], linkPath, appStoreId, shellVersion }
google-services.json an Android build's Firebase client, when the event's Android push credential holds one
icon.png             the app icon (PNG, square, 1024 pixels)
splash.png           the launch image (PNG), drawn in a centred square of 136 points on splashColor, else on the bundled theme's background
bundle/              manifest.json, <locale>/snapshot.json and <locale>/<feed>.json per bundled feed
build-manifest.json  the manifest, for the record (no secrets)
```

Build one by hand: `ODEON_TENANT_DIR=<dir> xcodegen generate` in `apps/ios`, or `./gradlew :app:assembleDebug -Ptenant=<dir>` in `apps/android`.

## Store accounts

The organizer owns the accounts. Their credentials are entered in the admin (`PUT /v1/app-identity/credentials/{kind}?event=`), sealed in the database and sent only to the agent holding a real build of that event:

- `asc_api_key`: an App Store Connect API key with the App Manager role (issuer id, key id, `.p8`). The `build` lane fetches or creates the distribution certificate and the App Store profile through the API.
- `android_upload_key`: the upload keystore with its passwords and alias. Play App Signing holds the app signing key.
- `play_service_account`: a Google Cloud service account invited to the Play Console with release rights.

The first upload of a new Play app must be made by hand in the Play Console; after that the agent uploads to the app's track.

The agent uploads the binary only. What the organizer fills in themselves in App Store Connect and the Play Console before a store build, and how to answer the stores' privacy questions: [`docs/store-review.md`](../../docs/store-review.md).

## openodeon Go for testers

openodeon Go is not an organizer's app and never goes through the agent. `.github/workflows/openodeon-go.yml` builds it with the same lanes and `ODEON_GO=1` (the `OpenodeonGo` scheme, Gradle's `-Pgo`, no tenant directory) and uploads it to TestFlight internal testing and to Play's internal testing track.

```sh
gh workflow run openodeon-go.yml -f version=0.1.0 -f platform=both      # ios, android or both
gh workflow run openodeon-go.yml -f version=0.1.0 -f dry_run=true       # unsigned, no secrets, no upload
```

- It only starts by hand. The build number is the workflow's run number, the same on both platforms, so it grows with every run and needs no commit. Start a new run instead of re-running one whose upload went through: a re-run keeps its number. Renaming the workflow file starts the count again.
- The Rust core is built once per platform and handed on as an artifact; `apps/ios/scripts/test.sh` and `apps/android/scripts/test.sh` run beside it. None of those jobs has a secret. The `ios` and `android` jobs wait for the tests, read the secrets in the steps that sign and upload, and write no cache.
- `dry_run` runs the `dry_run` lanes instead (a simulator app, a debug APK kept as a run artifact for 14 days) and does not wait for the tests.
- The signed `.ipa` with its dSYMs and the `.aab` with its mapping file are run artifacts for 14 days.
- Runners are GitHub's own, but for `test-ios`, which runs on Blacksmith's and needs their GitHub app on the organization. fastlane is the version `.github/fastlane/Gemfile.lock` names.

### Secrets

In the environment `go-testers`, which only the two signing jobs name. Environment secrets in a private repository need GitHub Team; on GitHub Free, create them as repository secrets under the same names and the workflow reads them the same way, with nothing but the workflow file keeping them to those jobs.

| Secret | Value |
|---|---|
| `ASC_KEY_ID`, `ASC_ISSUER_ID` | the App Store Connect API key's id and the issuer id shown above the keys |
| `ASC_KEY_P8` | the contents of the key's `.p8` file, with its BEGIN and END lines |
| `APPLE_TEAM_ID` | the ten-character team id (developer.apple.com, Membership) |
| `APPLE_DIST_CERT_P12`, `APPLE_DIST_CERT_PASSWORD` | an Apple Distribution certificate with its private key, `base64 -i dist.p12`, and the export password. Optional: without them every run makes a new certificate, and a team may hold only a few |
| `ANDROID_UPLOAD_KEYSTORE` | `base64 -i upload.keystore` |
| `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD` | the keystore's password, the key's alias and its password |
| `PLAY_SERVICE_ACCOUNT_JSON` | the service account's JSON key file, as it is |

The repository variable `GO_PLAY_RELEASE_STATUS` set to `draft` makes the Play upload a draft release, which someone then sends to testers in the Play Console. Play takes nothing else for an app it has not reviewed yet; delete the variable once it has.

### Once, by hand

Apple (an Apple Developer Program membership):

1. Register the bundle id `com.openodeon.go` under Certificates, Identifiers & Profiles. It needs no capability.
2. In App Store Connect, add a new iOS app with that bundle id.
3. Under Users and Access, Integrations, create a team API key with the App Manager role. The `.p8` downloads once.
4. Create an Apple Distribution certificate from a signing request made in Keychain Access, and export it with its key as a `.p12`.
5. Under TestFlight, add an internal group with its testers (they are users of the App Store Connect team) and turn on automatic distribution, so every processed build reaches them.

Google (a Play Console developer account):

1. Create the app in the Play Console. Its package name is set by the first upload.
2. Make the upload keystore: `keytool -genkeypair -keystore upload.keystore -alias upload -keyalg RSA -keysize 2048 -validity 10000`.
3. Make the first upload by hand: run the workflow for `android` with the keystore's secrets in place. Its Play step fails, since the API cannot create an app's first release; download the run's `.aab` artifact and upload it to Internal testing in the Play Console, which also enrols the app in Play App Signing.
4. In Google Cloud, enable the Google Play Android Developer API, create a service account and a JSON key for it. In the Play Console, under Users and permissions, invite the account's address with the permission to release to testing tracks for this app.
5. Under Internal testing, add the testers' list and send them the opt-in link.
