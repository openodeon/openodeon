#!/bin/sh
# Builds the Rust core's AAR if it is missing and the core for this machine (the JVM tests load it
# through JNA), then lints the main sources (detekt, the rules of detekt.yml), runs the unit tests,
# compares the golden images, builds the debug APKs and gates the licenses of what they ship: the
# app's and openodeon Scan's (scan/). CI calls this.
#
#   scripts/test.sh             any extra arguments go to Gradle
#   scripts/test.sh --record    re-record the golden images instead (review the PNGs before committing)
#   scripts/test.sh --quick FilterGoldenTest LogicTest
#                               while iterating: only the named test classes (Class.method for one
#                               test), golden images compared. No lint, no APK, no license gate. Run the
#                               plain script once before a commit. A class named Scan… is
#                               openodeon Scan's (scan/), any other the app's.
#   ODEON_RECORD=1 scripts/test.sh --quick FilterGoldenTest
#                               record the golden images of those classes instead
#   scripts/test.sh --maestro   install the debug APK on the standard emulator (scripts/emulator.sh, or
#                               ANDROID_SERIAL) and run maestro/ offline
set -eu

android=$(cd "$(dirname "$0")/.." && pwd)
root=$(cd "$android/../.." && pwd)
uniffi="$root/crates/bindings-uniffi"

if [ ! -f "$android/local.properties" ] && [ -z "${ANDROID_HOME:-}" ]; then
  echo "test.sh: set ANDROID_HOME or write apps/android/local.properties with sdk.dir" >&2
  exit 1
fi

if [ ! -f "$uniffi/build/android/OpenodeonCore.aar" ]; then
  sh "$uniffi/scripts/build-aar.sh"
fi
# Always, so the host library matches the sources the AAR's bindings were generated from; a no-op
# when nothing changed. app/build.gradle.kts points jna.library.path at its directory.
(cd "$root" && cargo build --quiet --lib -p openodeon-bindings-uniffi)

cd "$android"
if [ "${1:-}" = "--maestro" ]; then
  shift
  ANDROID_SERIAL=${ANDROID_SERIAL:-$(sh scripts/emulator.sh)}
  export ANDROID_SERIAL
  ./gradlew :app:installDebug "$@"
  # The flow starts from the bundle: no network while it runs.
  adb shell "svc wifi disable; svc data disable"
  status=0
  maestro --device "$ANDROID_SERIAL" test maestro/ || status=$?
  adb shell "svc wifi enable; svc data enable"
  exit $status
fi
if [ "${1:-}" = "--quick" ]; then
  shift
  mode=verify
  [ "${ODEON_RECORD:-0}" = 1 ] && mode=record
  app= scan= rest=
  for name in "$@"; do
    case $name in
      -*) rest="$rest $name" ;;
      Scan*) scan="$scan --tests *.$name" ;;
      *) app="$app --tests *.$name" ;;
    esac
  done
  # Word splitting is wanted (each holds whole arguments without spaces), globbing not.
  set -f
  # shellcheck disable=SC2086
  if [ -n "$app" ] || [ -z "$scan" ]; then ./gradlew :app:testDebugUnitTest "-Proborazzi.test.$mode=true" $app $rest; fi
  # shellcheck disable=SC2086
  if [ -n "$scan" ]; then ./gradlew :scan:testDebugUnitTest "-Proborazzi.test.$mode=true" $scan $rest; fi
  exit 0
fi
if [ "${1:-}" = "--record" ]; then
  shift
  ./gradlew :app:recordRoborazziDebug :scan:recordRoborazziDebug "$@"
  exit 0
fi
# detekt first: `detektDebug` of every module in the build (:push-fcm with a tenant that has it).
# It fails on a finding. It only warns when it could not resolve the sources (it runs without the
# compiler's plugins, see build.gradle.kts) and its findings are then not to be trusted, so that
# fails here; --rerun, because a task Gradle finds up to date does not warn again.
lint=$(mktemp)
trap 'rm -f "$lint"' EXIT
./gradlew detektDebug --rerun "$@" >"$lint" 2>&1 || { cat "$lint"; exit 1; }
cat "$lint"
if grep -q 'compiler errors found during analysis' "$lint"; then
  echo "test.sh: detekt did not resolve the sources (above); see the note on detekt in build.gradle.kts" >&2
  exit 1
fi
./gradlew :app:testDebugUnitTest :app:verifyRoborazziDebug :app:assembleDebug :app:openSourceLicenses \
  :scan:testDebugUnitTest :scan:verifyRoborazziDebug :scan:assembleDebug :scan:openSourceLicenses "$@"
# The licenses of what the app and openodeon Scan ship, as the build listed them: every one within
# deny.toml's policy.
node "$root/scripts/licenses/licenses.ts" gate "$android/app/build/licenses/open-source-licenses.json" \
  "$android/scan/build/licenses/open-source-licenses.json"
