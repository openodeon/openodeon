#!/bin/sh
# A build phase of both apps (project.yml): takes the pseudo-locale en-XA out of a Release build.
# It is for development and the golden tests; App Store Connect refuses an upload that carries its
# .lproj folder (error 90176). Debug builds keep it.
set -eu

[ "${CONFIGURATION:-}" = Release ] || exit 0
app="$TARGET_BUILD_DIR/$WRAPPER_NAME"
plist="$TARGET_BUILD_DIR/$INFOPLIST_PATH"
for locale in en-XA; do
  rm -rf "$app/$locale.lproj"
  # The same entry of CFBundleLocalizations, found by value.
  i=0
  while value=$(/usr/libexec/PlistBuddy -c "Print :CFBundleLocalizations:$i" "$plist" 2>/dev/null); do
    if [ "$value" = "$locale" ]; then
      /usr/libexec/PlistBuddy -c "Delete :CFBundleLocalizations:$i" "$plist"
    else
      i=$((i + 1))
    fi
  done
done
