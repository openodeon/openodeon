# odeon-build-agent

Builds one native app of an openodeon install, for the organizer's own App Store or Play account, on a machine started for that build: a CI runner. The server starts the machine when a build needs one; the agent claims the build, builds it, and the machine goes away. It pulls its work and needs no inbound connection.

## What it does

1. Claims the oldest build a person started in the admin, for a platform it builds. With nothing to build it exits.
2. Checks the frozen manifest against its sha256 and its schema, and the toolchain against the manifest's pins (Node, Xcode, JDK, fastlane majors).
3. Downloads every file the manifest names (bundled content, icon, launch image), checks each against its sha256 and writes the tenant directory in its workspace.
4. For a real build only, fetches the build's store credentials. They stay in memory and in the environment of fastlane; the files written are the Android upload keystore and, while it is imported, the iOS distribution certificate (mode 0600, in the workspace's `secrets/`). iOS signing uses an ephemeral keychain named after the build.
5. Runs `fastlane <ios|android> dry_run`, or `build` then `upload` (`fastlane/Fastfile`). A build whose target is `file` (an Android build while Play does not take the app's builds, which the server decides) runs `build` alone: the agent sends the signed store file (the `.aab`) to the server, which keeps it for a person to download in the admin, and the build ends built. When the iOS `build` lane had to make a distribution certificate, the agent stores it on the server before the upload (Store accounts, below).
6. Sends its log lines with every credential masked (the server masks them again), its state, and what it built (names, sizes, sha256).
7. Removes the workspace, the secret files and the keychain, whatever happened.

A promotion is a build that sends for store review a build the store already has (`POST /v1/builds/{id}/promote`): its manifest names that build in `promotes`. The agent compiles nothing for it. Of the toolchain it checks fastlane only, it downloads no file, writes no tenant directory and signs nothing. It fetches the credentials that talk to the store (`asc_api_key`, or `play_service_account`; no signing key), runs the one lane `fastlane <ios|android> promote` and ends uploaded. On iOS the lane submits the build number, which is in TestFlight, for App Store review. On Android it promotes the version code from the app's testing track to production. An agent run with `--dry-run` fails a promotion (`promotion_in_dry_run`): it sends nothing to a store.

A heartbeat renews the build's lease every thirty seconds. If a person cancels the build, the next heartbeat learns it and the running lane is stopped. Any number of machines build at once on one token, each the build it claimed.

A build is started again by itself only when the machine failed, never when the build did:

| What happened | Then |
|---|---|
| The machine died: its lease ran out | queued again, and the server starts another machine within ten minutes |
| The agent broke or lost the server (`agent_error`, `http_error`, `internal`) | queued again, with a machine started at once |
| A lane failed (`lane_build_failed`, `lane_upload_failed`, `lane_promote_failed`), a credential is missing, the manifest or a file does not match, the toolchain differs, the certificate could not be stored | failed: another attempt would fail the same way. A person starts a new build |
| The machine was stopped by a person (`agent_stopped`: its run was cancelled or timed out) | failed. The lane is stopped and the workspace, the secret files and the keychain are removed first |
| The upload or the promotion went through and the server could not be told (`uploaded_not_recorded`, after five tries) | failed, and never built again: the store has the build, and a second upload of its number would be refused |

Three attempts at most, then the build fails (`claim_expired`, or the agent's code). Each attempt's log follows the one before in the build's log.

## Set it up

The machine, when it starts, needs:

- for iOS, a Mac with Xcode (the major the server pins, `BUILD_TOOLCHAIN` in `packages/core/src/builds/service.ts`), `xcodegen`, `jq`
- for Android, JDK 17 and the Android SDK (`ANDROID_HOME`); Linux will do
- Rust with the platform's targets, or the Rust core already built (the XCFramework or the AAR, see `crates/bindings-uniffi`)
- Node 24 and pnpm, fastlane 2
- a checkout of the openodeon release the server runs, `pnpm install --filter '@openodeon/build-agent...'` at its root

On the server:

1. The operator issues the agent's token, shown once (`deploy/cli/README.md`):

   ```sh
   odeon build-agents add --name runners
   ```

   `odeon build-agents revoke runners` stops it at once. The admin neither shows nor issues these tokens: the machine that holds one is handed every organization's signing credentials.

2. `ODEON_BUILD_HOOK_URL` names what starts a machine, with `ODEON_BUILD_HOOK_TOKEN` and `ODEON_BUILD_HOOK_BODY` if it needs them (`apps/server/src/build-wake.ts`). The server posts there once for each build that needs a machine: when a person starts it, when it is queued again, and every ten minutes for a build no machine came for (fifteen minutes after it was requested, for an hour). The call names the platform and nothing of the build. A machine started for a build another one took finds nothing and stops.

Nothing is kept on the machine between builds, which is why the iOS distribution certificate lives on the server (Store accounts, below).

## Run it

```sh
export ODEON_BUILD_AGENT_TOKEN=odeon_ba_...
node apps/build-agent/src/main.ts run --server https://api.example.org --platform ios
```

It claims one build, builds it and exits: 0 when it built or there was nothing to build, 1 when the build failed, 2 when the server refused the token.

| Option | |
|---|---|
| `--platform ios,android` | what this machine builds (default: both, narrowed to what the token allows) |
| `--dry-run` | builds unsigned (an iOS simulator app, an Android debug APK), uploads nothing and asks for no credentials, whatever the manifest says. No store account needed |
| `--keep` | keeps the workspace for debugging (secret files are removed regardless) |
| `--work-dir <dir>` | where the workspace goes (default: the system's temporary directory) |
| `--fastlane <path>` | the fastlane executable (default: `fastlane` on `PATH`) |
| `--skip-toolchain-check` | builds when the tools differ from the manifest's pins |
| `--insecure` | allows plain http to another machine (only http to this machine is allowed otherwise) |

The token is read from the environment only, so it never shows in `ps`, and it is removed from the environment fastlane and Gradle see. Logs go to stdout and to the build's log on the server (`GET /v1/builds/{id}/logs`).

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

- `asc_api_key`: an App Store Connect API key with the App Manager role (issuer id, key id, `.p8`). The `build` lane fetches or creates the App Store profile through the API. The bundle id needs the Push Notifications and Associated Domains capabilities, which the app is signed for: the admin's "Register with Apple" turns them on (`POST /v1/app-identity/apple-bundle-id`), also on an identifier made by hand.
- `apple_dist_cert`: the Apple Distribution certificate the iOS app is signed with, and its private key. Nobody has to enter it. The first real iOS build finds none, makes one with the API key, and the agent stores it (`PUT /v1/build-agent/jobs/{id}/credentials/apple_dist_cert`); the builds that follow sign with it. A build whose stored certificate expired or was revoked makes a new one and stores that. Apple allows a team only a few distribution certificates: an organizer whose team already holds them all stores one of their own in the admin instead, as a `.p12` with its export password. A build that made a certificate and could not store it fails with `dist_cert_not_stored`, and that certificate is to be revoked in the Apple developer account. The certificate is the Apple team's: an event's first build takes the one another event of the organization on the same team already has, and each event's card shows it. A certificate the lane made is stored even when the lane then fails.
- `android_upload_key`: the upload keystore with its passwords and alias. Nobody has to enter it. The first real Android build of an event that has none makes one with `keytool` (PKCS12, one RSA key) and stores it before it signs with it (`PUT /v1/build-agent/jobs/{id}/credentials/android_upload_key`); the builds that follow sign with it. An organizer whose app is already on Play stores the keystore it was set up with in the admin instead. A build that made one and could not store it fails with `upload_key_not_stored` and has signed nothing. Play App Signing holds the app signing key.
- `play_service_account`: a Google Cloud service account invited to the Play Console with release rights.

The first upload of a new Play app must be made by hand in the Play Console; after that the agent uploads to its internal testing track. Until Play has reviewed the app once it takes only draft releases: the lanes send a release Play refuses for that again as a draft, the build's log says so, and a person rolls the draft out in the Play Console. The file for it comes from a build whose target is `file`, which an Android build is until the event has a Play service account and Play has the app. It needs the upload keystore only: the admin offers the `.aab` in the Android steps and in the list of builds (`GET /v1/builds/{id}/artifacts/{name}/file`). The server keeps one such file for an event's platform, the latest.

A build that is in TestFlight or on the Play testing track goes to review as a promotion, without being built again. That holds for the `.aab` a person uploaded by hand to the testing track too: its `file` build is promoted.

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
