#!/bin/sh
# Builds openodeon Scan (the :scan module, com.openodeon.scan), installs it on the standard emulator
# (scripts/emulator.sh), starts it and checks that it is in front. With a path, saves a screenshot.
#
#   scripts/run-scan.sh                    build, install, start
#   scripts/run-scan.sh --perf             the release build under the debug key (build type `perf`)
#   scripts/run-scan.sh --no-build         start the installed build again
#   scripts/run-scan.sh --shot shot.png    only a screenshot of the app as it is now
#   scripts/run-scan.sh [options] shot.png also save a screenshot (1080x2400) once it has drawn
#
# It prints the emulator's serial. A paired device needs a server the emulator reaches: a pairing
# code's `api` on localhost works after `adb reverse tcp:<port> tcp:<port>`. A debug build takes a
# code as if the camera read it, on the pairing screen or a list's scanner:
#   adb shell am start -n com.openodeon.scan/.ScanActivity --es scan '<text>'
set -eu

android=$(cd "$(dirname "$0")/.." && pwd)
app=com.openodeon.scan
build=1 start=1 shot= install=installDebug
while [ $# -gt 0 ]; do
  case $1 in
    --perf) install=installPerf ;;
    --no-build) build=0 ;;
    --shot) build=0 start=0 ;;
    -*) echo "run-scan.sh: unknown option $1" >&2; exit 1 ;;
    *) shot=$1 ;;
  esac
  shift
done

ANDROID_SERIAL=$(sh "$android/scripts/emulator.sh")
export ANDROID_SERIAL

if [ $build = 1 ]; then
  (cd "$android" && ./gradlew -q ":scan:$install")
fi
if [ $start = 1 ]; then
  adb shell am force-stop $app
  adb shell am start -n $app/$app.ScanActivity >/dev/null
  sleep 3
fi
focus=$(adb shell dumpsys window | grep mCurrentFocus || true)
case $focus in
  *" $app/"*) ;;
  *) echo "run-scan.sh: $app is not in front: $focus" >&2; exit 1 ;;
esac
if [ -n "$shot" ]; then
  adb exec-out screencap -p >"$shot"
fi
echo "$ANDROID_SERIAL"
