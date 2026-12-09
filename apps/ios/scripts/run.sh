#!/bin/sh
# Builds the app, installs it on the pinned simulator (scripts/simulator.sh), and launches it.
# With a path, saves a screenshot there.
#
#   scripts/run.sh                    the app on its bundled content (the fixture "Demo Festival"), offline
#   scripts/run.sh --demo             against `pnpm demo` on port 3000 (ODEON_EVENT: the event's id,
#                                     default chanclachella's; ODEON_DEMO_PORT: another install's port)
#   scripts/run.sh --tenant <dir>     a tenant's app (scripts/apply-tenant.sh), offline, installed
#                                     afresh so the system shows its launch screen; a tenant without
#                                     bundle/ gets this app's bundled content. apps/fixtures/tenant is one
#   scripts/run.sh --go <link>        openodeon Go opened on that app preview link (`pnpm demo:api go-link`),
#                                     its preview button shown (`go.button`)
#   scripts/run.sh --no-build         the installed build as it is: launch it again
#   scripts/run.sh --frames <dir>     also the launch as pictures: <dir>/001.png and on, ten a second
#                                     for eleven seconds, at half size, from a recording that starts
#                                     about a second before the launch (needs ffmpeg). A fresh
#                                     install's first launch takes a few seconds to show anything
#   scripts/run.sh [options] shot.png also save a screenshot (1206x2622) once the app has drawn
#   scripts/run.sh --shot shot.png    only a screenshot of the simulator as it is now, nothing relaunched
#
# --tenant builds into build/dd-tenant and --go into build/dd-go, so the event's app's build
# (build/dd, which scripts/test.sh uses) stays as it is.
#
# It prints the simulator's udid. To drive the app afterwards:
#   maestro --device <udid> test <flow.yaml>        elements by id (accessibilityIdentifier) or text
set -eu

ios=$(cd "$(dirname "$0")/.." && pwd)
app=com.openodeon.app
event=${ODEON_EVENT:-5adb5d25-9de6-45f9-992c-8ec6772c2dd5}
port=${ODEON_DEMO_PORT:-3000}
demo=0 build=1 start=1 shot= tenant= go= frames=
while [ $# -gt 0 ]; do
  case $1 in
    --demo) demo=1 ;;
    --tenant) tenant=${2:?run.sh: --tenant takes a directory}; shift ;;
    --go) go=${2:?run.sh: --go takes a preview link}; shift ;;
    --frames) frames=${2:?run.sh: --frames takes a directory}; shift ;;
    --no-build) build=0 ;;
    --shot) build=0 start=0 ;;
    -*) echo "run.sh: unknown option $1" >&2; exit 1 ;;
    *) shot=$1 ;;
  esac
  shift
done
if [ -n "$tenant" ] && [ -n "$go" ]; then
  echo "run.sh: --tenant and --go are two apps: name one" >&2
  exit 1
fi
if [ -n "$frames" ]; then
  command -v ffmpeg >/dev/null || { echo "run.sh: --frames needs ffmpeg" >&2; exit 1; }
  mkdir -p "$frames"
  frames=$(cd "$frames" && pwd)
fi
[ -n "$tenant" ] && tenant=$(cd "$tenant" && pwd)
case $shot in "" | /*) ;; *) shot=$PWD/$shot ;; esac

cd "$ios"
sim=$(sh scripts/simulator.sh --boot)

scheme=Openodeon dd=build/dd product=Openodeon.app
if [ -n "$go" ]; then
  scheme=OpenodeonGo dd=build/dd-go product=OpenodeonGo.app app=com.openodeon.go
elif [ -n "$tenant" ]; then
  dd=build/dd-tenant
  app=$(jq -r .appId "$tenant/tenant.json")
fi

if [ $build = 1 ]; then
  if [ -n "$tenant" ]; then
    # The tenant as the seam reads it, with this app's content when it brings none.
    stage=$ios/build/tenant
    rm -rf "$stage"
    mkdir -p "$stage"
    cp -R "$tenant/." "$stage"
    [ -d "$stage/bundle" ] || cp -R "$ios/Bundle" "$stage/bundle"
    # The project and .tenant/ are the tenant's from here: put today's app back whatever happens.
    trap 'cd "$ios" && xcodegen generate --quiet' EXIT
    ODEON_TENANT_DIR=$stage xcodegen generate --quiet
  else
    xcodegen generate --quiet
  fi
  xcodebuild build -project Openodeon.xcodeproj -scheme "$scheme" -destination "platform=iOS Simulator,id=$sim" \
    -derivedDataPath "$dd" -quiet
  # A launch screen is kept by the system per installed app: a tenant's is seen on a fresh install.
  [ -n "$tenant" ] && xcrun simctl uninstall "$sim" "$app" 2>/dev/null
  xcrun simctl install "$sim" "$dd/Build/Products/Debug-iphonesimulator/$product"
fi
if [ $start = 1 ]; then
  xcrun simctl terminate "$sim" "$app" 2>/dev/null || true
  if [ -n "$frames" ]; then
    rm -f "$frames"/[0-9][0-9][0-9].png "$frames/launch.mov"
    xcrun simctl io "$sim" recordVideo --codec h264 --force "$frames/launch.mov" >/dev/null 2>&1 &
    recorder=$!
    sleep 1
  fi
  if [ -n "$go" ]; then
    xcrun simctl launch "$sim" "$app" -OdeonGoLink "$go" -OdeonGoButton YES >/dev/null
  elif [ $demo = 1 ]; then
    xcrun simctl launch "$sim" "$app" -OdeonApiURL "http://localhost:$port" -OdeonEvent "$event" >/dev/null
  else
    xcrun simctl launch "$sim" "$app" -OdeonOffline YES >/dev/null
  fi
  if [ -n "$frames" ]; then
    sleep 10
    kill -INT "$recorder"
    wait "$recorder" 2>/dev/null || true
    ffmpeg -loglevel error -i "$frames/launch.mov" -vf "fps=10,scale=iw/2:-2" -start_number 1 "$frames/%03d.png"
    rm -f "$frames/launch.mov"
  elif [ -n "$go" ]; then
    # The draft comes from the server before anything of it shows.
    sleep 8
  else
    sleep 4
  fi
fi
if [ -n "$shot" ]; then
  xcrun simctl io "$sim" screenshot "$shot" >/dev/null 2>&1
fi
echo "$sim"
