#!/bin/sh
# Gives every tracked file under apps/ios and crates/bindings-uniffi a modification time that
# comes from its content, and tells Xcode's build system to disregard inode numbers. A fresh
# checkout stamps every file with the time of the checkout and gives it a new inode, either of
# which makes Xcode compile everything again over a build directory restored from a cache
# (apps/ios/build/dd). With this, a file whose content is the same as in the cached build is the
# same file to Xcode. For ci, before scripts/test.sh; nothing on a developer's machine needs it.
set -eu

root=$(cd "$(dirname "$0")/../../.." && pwd)
cd "$root"
defaults write com.apple.dt.XCBuild IgnoreFileSystemDeviceInodeChanges -bool YES
# The first seven hex digits of the blob's hash are a number of seconds after 2001: some instant
# within eight and a half years, the same for the same content.
git ls-files -s apps/ios crates/bindings-uniffi | while read -r _ sha _ path; do
  [ -f "$path" ] || continue
  touch -t "$(date -u -r $((978307200 + 0x$(printf '%s' "$sha" | cut -c1-7))) +%Y%m%d%H%M.%S)" "$path"
done
