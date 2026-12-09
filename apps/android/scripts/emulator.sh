#!/bin/sh
# Prints the adb serial of the standard emulator, started first when it is not running and created
# first when it does not exist: the AVD "openodeon", a Pixel 6 (1080x2400) on Android 16 (API 36).
# Every check on a device runs there, so screens, pixel positions and installed apps are the same
# from one session to the next.
#
#   export ANDROID_SERIAL=$(scripts/emulator.sh)   adb and Gradle then leave a plugged-in phone alone
#   ODEON_EMULATOR_WINDOW=1 scripts/emulator.sh    start it with its window (default: none; screenshots work)
#   adb -s <serial> emu kill                       stop it
set -eu

avd=openodeon
sdk=${ANDROID_HOME:-$HOME/Library/Android/sdk}
case $(uname -m) in arm64 | aarch64) abi=arm64-v8a ;; *) abi=x86_64 ;; esac
image="system-images;android-36;google_apis_playstore;$abi"

running() {
  for s in $(adb devices | awk 'NR > 1 && $1 ~ /^emulator-/ { print $1 }'); do
    if [ "$(adb -s "$s" emu avd name 2>/dev/null | head -1 | tr -d '\r')" = "$avd" ]; then
      echo "$s"
      return 0
    fi
  done
  return 1
}

if ! serial=$(running); then
  if ! "$sdk/emulator/emulator" -list-avds | grep -qx "$avd"; then
    tools="$sdk/cmdline-tools/latest/bin"
    [ -d "$sdk/$(echo "$image" | tr ';' '/')" ] || yes | "$tools/sdkmanager" "$image" >&2
    echo no | "$tools/avdmanager" create avd -n "$avd" -k "$image" -d pixel_6 >&2
  fi
  window=-no-window
  [ "${ODEON_EMULATOR_WINDOW:-0}" = 1 ] && window=
  # shellcheck disable=SC2086
  nohup "$sdk/emulator/emulator" -avd "$avd" $window -no-boot-anim -no-snapshot-save >/dev/null 2>&1 &
  tries=0
  until serial=$(running); do
    tries=$((tries + 1))
    [ $tries -lt 60 ] || { echo "emulator.sh: the emulator did not appear" >&2; exit 1; }
    sleep 2
  done
fi

tries=0
until [ "$(adb -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ]; do
  tries=$((tries + 1))
  [ $tries -lt 150 ] || { echo "emulator.sh: the emulator did not finish booting" >&2; exit 1; }
  sleep 2
done
echo "$serial"
