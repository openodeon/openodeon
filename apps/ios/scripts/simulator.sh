#!/bin/sh
# Prints the udid of the pinned simulator, created first when it does not exist: "iPhone 16 Pro"
# on iOS 27.2, the one the golden references are valid on (scripts/test.sh). The runtime must be
# installed (`xcodebuild -downloadPlatform iOS -buildVersion 27.2`).
#
#   scripts/simulator.sh          the udid
#   scripts/simulator.sh --boot   booted first, and waited for
set -eu

device_type=com.apple.CoreSimulator.SimDeviceType.iPhone-16-Pro
runtime=com.apple.CoreSimulator.SimRuntime.iOS-27-2

sim=$(xcrun simctl list devices available -j |
  jq -r --arg r "$runtime" --arg t "$device_type" '.devices[$r] // [] | map(select(.name == "iPhone 16 Pro" and .deviceTypeIdentifier == $t)) | first | .udid // empty')
if [ -z "$sim" ]; then
  sim=$(xcrun simctl create "iPhone 16 Pro" "$device_type" "$runtime")
fi
if [ "${1:-}" = "--boot" ]; then
  xcrun simctl bootstatus "$sim" -b >/dev/null
fi
echo "$sim"
