#!/bin/sh
# Builds openodeon Go (the OpenodeonGo scheme, com.openodeon.go) and installs it on the iPhone
# plugged into this Mac. It builds into build/dd-go, so the event's app's build (build/dd, which
# scripts/test.sh uses) stays as it is.
#
#   scripts/install-go.sh                     the one iPhone connected by cable
#   scripts/install-go.sh --release           the Release build (optimised): the one to judge speed on,
#                                             as a Debug build is several times slower
#   ODEON_DEVICE=<udid> scripts/install-go.sh that device (`xcrun devicectl list devices`)
#
# A device build is signed, which needs an Apple developer team. The team is the developer's own
# and is not in the repository: write it once to apps/ios/local.xcconfig (gitignored),
#
#   DEVELOPMENT_TEAM = ABCDE12345
#
# or pass DEVELOPMENT_TEAM in the environment. Signing is automatic: Xcode creates the development
# profile for com.openodeon.go in that team when it is missing (-allowProvisioningUpdates).
set -eu

ios=$(cd "$(dirname "$0")/.." && pwd)
cd "$ios"

configuration=Debug
if [ "${1:-}" = "--release" ]; then
  configuration=Release
fi

team=${DEVELOPMENT_TEAM:-}
if [ -z "$team" ] && [ -f local.xcconfig ]; then
  team=$(sed -n 's/^[[:space:]]*DEVELOPMENT_TEAM[[:space:]]*=[[:space:]]*\([A-Z0-9]*\).*/\1/p' local.xcconfig | head -1)
fi
if [ -z "$team" ]; then
  echo "install-go.sh: no team. Write 'DEVELOPMENT_TEAM = <team id>' to apps/ios/local.xcconfig or set DEVELOPMENT_TEAM" >&2
  exit 1
fi

device=${ODEON_DEVICE:-}
if [ -z "$device" ]; then
  list=$(mktemp)
  xcrun devicectl list devices --json-output "$list" >/dev/null
  device=$(jq -r '[.result.devices[] | select(.hardwareProperties.reality == "physical" and .hardwareProperties.platform == "iOS"
    and .connectionProperties.transportType == "wired") | .hardwareProperties.udid] | if length == 1 then .[0] else empty end' "$list")
  rm -f "$list"
  if [ -z "$device" ]; then
    echo "install-go.sh: not exactly one iPhone connected by cable; name one with ODEON_DEVICE=<udid>" >&2
    xcrun devicectl list devices >&2
    exit 1
  fi
fi

xcodegen generate --quiet
xcodebuild build -project Openodeon.xcodeproj -scheme OpenodeonGo -configuration "$configuration" \
  -destination "id=$device" -derivedDataPath build/dd-go \
  DEVELOPMENT_TEAM="$team" CODE_SIGN_STYLE=Automatic -allowProvisioningUpdates -quiet
xcrun devicectl device install app --device "$device" build/dd-go/Build/Products/"$configuration"-iphoneos/OpenodeonGo.app
