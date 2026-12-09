#!/bin/sh
# Builds openodeon Scan (the OpenodeonScan scheme, com.openodeon.scan), installs it on the pinned
# simulator (scripts/simulator.sh) and launches it. With a path, saves a screenshot there.
#
#   scripts/run-scan.sh                    build, install, launch: pairing, or the lists once paired
#   scripts/run-scan.sh --no-build         the installed build as it is: launch it again
#   scripts/run-scan.sh --reset            erase the app first (its store and the Keychain's token)
#   scripts/run-scan.sh [options] shot.png also save a screenshot (1206x2622) once the app has drawn
#   scripts/run-scan.sh --shot shot.png    only a screenshot of the simulator as it is now
#
# The simulator has no camera. Pair by pasting the code's text (the `qr` of
# `POST /v1/checkin/pairings`) into `scan.pair.paste`; a Debug build's scanner has a field,
# `scan.debug.code`, that takes a ticket's secret as if the camera had read it. It prints the
# simulator's udid, for `maestro --device <udid> test <flow.yaml>`.
set -eu

ios=$(cd "$(dirname "$0")/.." && pwd)
app=com.openodeon.scan
build=1 start=1 reset=0 shot=
while [ $# -gt 0 ]; do
  case $1 in
    --no-build) build=0 ;;
    --reset) reset=1 ;;
    --shot) build=0 start=0 ;;
    -*) echo "run-scan.sh: unknown option $1" >&2; exit 1 ;;
    *) shot=$1 ;;
  esac
  shift
done

cd "$ios"
sim=$(sh scripts/simulator.sh --boot)

if [ $reset = 1 ]; then
  xcrun simctl terminate "$sim" $app 2>/dev/null || true
  # The token is in the Keychain, which outlives the app: the app drops a token without its store
  # at its next launch, so uninstalling is enough.
  xcrun simctl uninstall "$sim" $app 2>/dev/null || true
fi
if [ $build = 1 ]; then
  xcodegen generate --quiet
  xcodebuild build -project Openodeon.xcodeproj -scheme OpenodeonScan -destination "platform=iOS Simulator,id=$sim" \
    -derivedDataPath build/dd -quiet
fi
if [ $build = 1 ] || [ $reset = 1 ]; then
  xcrun simctl install "$sim" build/dd/Build/Products/Debug-iphonesimulator/OpenodeonScan.app
fi
if [ $start = 1 ]; then
  xcrun simctl terminate "$sim" $app 2>/dev/null || true
  xcrun simctl launch "$sim" $app >/dev/null
  sleep 3
fi
if [ -n "$shot" ]; then
  xcrun simctl io "$sim" screenshot "$shot" >/dev/null 2>&1
fi
echo "$sim"
