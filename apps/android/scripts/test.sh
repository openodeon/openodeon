#!/bin/sh
# Builds the Rust core for this machine (the JVM tests load it through JNA) and generates its Kotlin
# bindings from that build, then lints the main sources (detekt, the rules of detekt.yml), runs the
# unit tests, compares the golden images and gates the licenses of what the apps ship: the app's
# and openodeon Scan's (scan/). CI calls this. It builds no APK and does not build the core for
# Android: Gradle compiles the bindings as sources (-PcoreBindings, app/build.gradle.kts) in place
# of the AAR. The AAR and the APKs are built by scripts/run.sh, by --maestro here, and by the
# build agent's lanes (.github/workflows/openodeon-go.yml).
#
#   scripts/test.sh             any extra arguments go to Gradle
#   scripts/test.sh --record    re-record the golden images instead (review the PNGs before committing)
#   scripts/test.sh --quick FilterGoldenTest LogicTest
#                               while iterating: only the named test classes (Class.method for one
#                               test), golden images compared. No lint, no license gate. Run the
#                               plain script once before a commit. A class named Scan… is
#                               openodeon Scan's (scan/), any other the app's.
#   ODEON_RECORD=1 scripts/test.sh --quick FilterGoldenTest
#                               record the golden images of those classes instead
#   scripts/test.sh --maestro   build the AAR if it is missing, install the debug APK on the standard
#                               emulator (scripts/emulator.sh, or ANDROID_SERIAL) and run maestro/ offline
set -eu

android=$(cd "$(dirname "$0")/.." && pwd)
root=$(cd "$android/../.." && pwd)
uniffi="$root/crates/bindings-uniffi"

if [ ! -f "$android/local.properties" ] && [ -z "${ANDROID_HOME:-}" ]; then
  echo "test.sh: set ANDROID_HOME or write apps/android/local.properties with sdk.dir" >&2
  exit 1
fi

cd "$android"
if [ "${1:-}" = "--maestro" ]; then
  shift
  if [ ! -f "$uniffi/build/android/OpenodeonCore.aar" ]; then
    sh "$uniffi/scripts/build-aar.sh"
  fi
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

# The core for this machine, where app/build.gradle.kts points jna.library.path, and its bindings
# from that very library, unformatted (ktlint, where it is installed, takes minutes over them): a
# no-op when nothing changed.
target=${CARGO_TARGET_DIR:-$root/target}
(cd "$root" && cargo build --quiet --lib -p openodeon-bindings-uniffi)
library=$target/debug/libopenodeon_ffi.so
[ -f "$library" ] || library=$target/debug/libopenodeon_ffi.dylib
bindings=$android/build/core-bindings
rm -rf "$bindings"
(cd "$root" && cargo run --quiet --release --manifest-path "$uniffi/bindgen/Cargo.toml" --target-dir "$target" -- \
  generate --library "$library" --language kotlin --no-format --out-dir "$bindings")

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
  if [ -n "$app" ] || [ -z "$scan" ]; then ./gradlew :app:testDebugUnitTest "-PcoreBindings=$bindings" "-Proborazzi.test.$mode=true" $app $rest; fi
  # shellcheck disable=SC2086
  if [ -n "$scan" ]; then ./gradlew :scan:testDebugUnitTest "-PcoreBindings=$bindings" "-Proborazzi.test.$mode=true" $scan $rest; fi
  exit 0
fi
if [ "${1:-}" = "--record" ]; then
  shift
  ./gradlew :app:recordRoborazziDebug :scan:recordRoborazziDebug "-PcoreBindings=$bindings" "$@"
  exit 0
fi
# detekt first: `detektDebug` of every module in the build (:push-fcm with a tenant that has it).
# It fails on a finding. It only warns when it could not resolve the sources (it runs without the
# compiler's plugins, see build.gradle.kts) and its findings are then not to be trusted, so that
# fails here; --rerun, because a task Gradle finds up to date does not warn again.
lint=$(mktemp)
trap 'rm -f "$lint"' EXIT
./gradlew detektDebug --rerun "-PcoreBindings=$bindings" "$@" >"$lint" 2>&1 || { cat "$lint"; exit 1; }
cat "$lint"
if grep -q 'compiler errors found during analysis' "$lint"; then
  echo "test.sh: detekt did not resolve the sources (above); see the note on detekt in build.gradle.kts" >&2
  exit 1
fi
./gradlew :app:testDebugUnitTest :app:verifyRoborazziDebug :app:openSourceLicenses \
  :scan:testDebugUnitTest :scan:verifyRoborazziDebug :scan:openSourceLicenses "-PcoreBindings=$bindings" "$@"
# The licenses of what the app and openodeon Scan ship, as the build lists them: every one within
# deny.toml's policy.
node "$root/scripts/licenses/licenses.ts" gate "$android/app/build/licenses/open-source-licenses.json" \
  "$android/scan/build/licenses/open-source-licenses.json"
