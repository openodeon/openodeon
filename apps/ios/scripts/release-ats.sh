#!/bin/sh
# A build phase of the event's app (project.yml): a Release build does not allow plain HTTP to
# local network addresses. Debug builds keep NSAllowsLocalNetworking, for a development server on
# the local network. openodeon Go keeps it in every build: a preview link may name such a server.
set -eu

[ "${CONFIGURATION:-}" = Release ] || exit 0
/usr/libexec/PlistBuddy -c "Delete :NSAppTransportSecurity" "$TARGET_BUILD_DIR/$INFOPLIST_PATH" 2>/dev/null || true
