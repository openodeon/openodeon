#!/bin/sh
# Fetches the content this app ships with into bundle/, packaged as the APK's bundle/ assets: the
# shared script at the repository root (scripts/bundle-content.sh, which documents the format)
# with this app's header.
#
#   scripts/bundle-content.sh <api-url> <event-id|event-slug> [out-dir]
#   scripts/bundle-content.sh http://localhost:3000 festival-demo
set -eu
exec sh "$(cd "$(dirname "$0")/../../.." && pwd)/scripts/bundle-content.sh" android "$@"
