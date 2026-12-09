#!/bin/sh
# Builds openodeon Go (-Pgo, com.openodeon.go) and installs it on the Android phone plugged into
# this machine. It builds into app/build-go (-PodeonBuildDir, app/build.gradle.kts), so the event's
# app's outputs in app/build (app-debug.apk, the test results) stay as they are.
#
#   scripts/install-go.sh                          the one phone connected (emulators do not count)
#   scripts/install-go.sh --perf                   the release build under the debug key (build type
#                                                  `perf`): the one to judge speed on, as a debug build
#                                                  is several times slower
#   ANDROID_SERIAL=<serial> scripts/install-go.sh  that device or emulator (`adb devices`)
#   scripts/install-go.sh -PapiUrl=…               any extra arguments go to Gradle
set -eu

android=$(cd "$(dirname "$0")/.." && pwd)
cd "$android"

install=installDebug
if [ "${1:-}" = "--perf" ]; then
  install=installPerf
  shift
fi

if [ -z "${ANDROID_SERIAL:-}" ]; then
  phones=$(adb devices | awk 'NR > 1 && $2 == "device" && $1 !~ /^emulator-/ { print $1 }')
  if [ "$(printf '%s\n' "$phones" | grep -c .)" != 1 ]; then
    echo "install-go.sh: not exactly one phone connected; name a device with ANDROID_SERIAL=<serial>" >&2
    adb devices >&2
    exit 1
  fi
  ANDROID_SERIAL=$phones
fi
export ANDROID_SERIAL

./gradlew ":app:$install" -Pgo -PodeonBuildDir=build-go "$@"
