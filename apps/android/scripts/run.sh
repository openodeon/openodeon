#!/bin/sh
# Builds the debug app (or, with --perf, the release build under the debug key), installs it on the standard emulator (scripts/emulator.sh), starts it and
# checks that it is the app in front. With a path, saves a screenshot there.
#
#   scripts/run.sh                    the app on its bundled content, offline
#   scripts/run.sh --demo             against `pnpm demo` on port 3000 (ODEON_EVENT: the event's id,
#                                     default chanclachella's; ODEON_DEMO_PORT: another install's port)
#   scripts/run.sh --tenant <dir>     a tenant's app (app/tenant.gradle), offline; a tenant without
#                                     bundle/ gets this app's bundled content. apps/fixtures/tenant is one
#   scripts/run.sh --go <link>        openodeon Go opened on that app preview link (`pnpm demo:api go-link`),
#                                     its preview button shown (`go.button`); a link to localhost
#                                     is opened at 10.0.2.2, this machine from the emulator
#   scripts/run.sh --perf             the release build under the debug key (build type `perf`):
#                                     the one to judge speed on, as a debug build is several times slower
#   scripts/run.sh --no-build         the installed build as it is: start it again
#   scripts/run.sh --frames <dir>     also the launch as pictures: <dir>/001.png and on, ten a second
#                                     for six seconds, at half size, from a recording that starts
#                                     about a second before the launch (needs ffmpeg)
#   scripts/run.sh [options] shot.png also save a screenshot (1080x2400) once the app has drawn
#   scripts/run.sh --shot shot.png    only a screenshot of the app as it is now, nothing restarted
#
# --tenant builds into app/build-tenant and --go into app/build-go, so the event's app's outputs
# in app/build (app-debug.apk, the test results) stay as they are.
#
# It prints the emulator's serial. To drive the app afterwards:
#   maestro --device <serial> test <flow.yaml>      elements by id (ui/ElementIds.kt) or text
#   adb -s <serial> shell input tap <x> <y>         by pixel, from a screenshot
set -eu

android=$(cd "$(dirname "$0")/.." && pwd)
app=com.openodeon.app
event=${ODEON_EVENT:-5adb5d25-9de6-45f9-992c-8ec6772c2dd5}
port=${ODEON_DEMO_PORT:-3000}
demo=0 build=1 start=1 shot= install=installDebug tenant= go= frames=
while [ $# -gt 0 ]; do
  case $1 in
    --demo) demo=1 ;;
    --tenant) tenant=${2:?run.sh: --tenant takes a directory}; shift ;;
    --go) go=${2:?run.sh: --go takes a preview link}; shift ;;
    --frames) frames=${2:?run.sh: --frames takes a directory}; shift ;;
    --perf) install=installPerf ;;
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
if [ -n "$tenant" ]; then
  tenant=$(cd "$tenant" && pwd)
  app=$(jq -r .appId "$tenant/tenant.json")
fi
if [ -n "$go" ]; then
  app=com.openodeon.go
  go=$(printf '%s' "$go" | sed -E 's#^(https?://)(localhost|127\.0\.0\.1)([:/])#\110.0.2.2\3#')
fi

ANDROID_SERIAL=$(sh "$android/scripts/emulator.sh")
export ANDROID_SERIAL

if [ $build = 1 ]; then
  if [ -n "$tenant" ]; then
    # The tenant as the seam reads it, with this app's content when it brings none.
    stage=$android/app/build-tenant/tenant
    rm -rf "$stage"
    mkdir -p "$stage"
    cp -R "$tenant/." "$stage"
    [ -d "$stage/bundle" ] || cp -R "$android/bundle" "$stage/bundle"
    (cd "$android" && ./gradlew -q ":app:$install" "-Ptenant=$stage" -PodeonBuildDir=build-tenant)
  elif [ -n "$go" ]; then
    (cd "$android" && ./gradlew -q ":app:$install" -Pgo -PodeonBuildDir=build-go)
  elif [ $demo = 1 ]; then
    (cd "$android" && ./gradlew -q ":app:$install" "-PapiUrl=http://10.0.2.2:$port" "-Pevent=$event")
  else
    (cd "$android" && ./gradlew -q ":app:$install")
  fi
fi
if [ $start = 1 ]; then
  adb shell am force-stop "$app"
  if [ -n "$frames" ]; then
    rm -f "$frames"/[0-9][0-9][0-9].png "$frames/launch.mp4"
    adb shell screenrecord --time-limit 7 /sdcard/odeon-launch.mp4 &
    recorder=$!
    sleep 1
  fi
  if [ -n "$go" ]; then
    adb shell "am start -n $app/com.openodeon.app.MainActivity -a android.intent.action.VIEW -d '$go' --ez odeon.go.button true" >/dev/null
  else
    adb shell am start -n "$app/com.openodeon.app.MainActivity" >/dev/null
  fi
  if [ -n "$frames" ]; then
    wait "$recorder" || true
    adb pull /sdcard/odeon-launch.mp4 "$frames/launch.mp4" >/dev/null
    adb shell rm -f /sdcard/odeon-launch.mp4
    ffmpeg -loglevel error -i "$frames/launch.mp4" -vf "fps=10,scale=iw/2:-2" -start_number 1 "$frames/%03d.png"
    rm -f "$frames/launch.mp4"
  elif [ -n "$go" ]; then
    # The draft comes from the server before anything of it shows.
    sleep 8
  else
    sleep 4
  fi
fi
# Another app in front (a system dialog, another build) would make the screenshot a lie.
focus=$(adb shell dumpsys window | grep mCurrentFocus || true)
case $focus in
  *" $app/"*) ;;
  *) echo "run.sh: $app is not in front: $focus" >&2; exit 1 ;;
esac
if [ -n "$shot" ]; then
  adb exec-out screencap -p >"$shot"
fi
echo "$ANDROID_SERIAL"
