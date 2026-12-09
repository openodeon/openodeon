#!/bin/sh
# Prints a hash of everything the binding is built from: the crates' sources and manifests, the
# lockfiles, the toolchain and the UniFFI configuration. build-xcframework.sh records it beside
# what it builds, and the iOS test script compares it, so a framework built from other sources
# (or from sources that changed while it was built) is never linked into the app: its Swift
# bindings would not match its library, and the app would stop at launch on UniFFI's checksum.
# Tests are not part of it. The Xcode that built the framework is not either.
set -eu

root=$(cd "$(dirname "$0")/../../.." && pwd)
cd "$root"
files=$(
  find crates/core/src crates/sync/src crates/store/src crates/bindings-uniffi/src \
    crates/bindings-uniffi/bindgen/src -type f | LC_ALL=C sort
  for f in Cargo.toml Cargo.lock rust-toolchain.toml \
    crates/core/Cargo.toml crates/sync/Cargo.toml crates/store/Cargo.toml \
    crates/bindings-uniffi/Cargo.toml crates/bindings-uniffi/uniffi.toml \
    crates/bindings-uniffi/bindgen/Cargo.toml crates/bindings-uniffi/bindgen/Cargo.lock \
    crates/bindings-uniffi/scripts/build-xcframework.sh; do
    echo "$f"
  done
)
for f in $files; do
  if [ ! -f "$f" ]; then
    echo "sources-hash.sh: $f is missing" >&2
    exit 1
  fi
done
# shellcheck disable=SC2086 # one path per word; none has a space
shasum -a 256 $files | shasum -a 256 | cut -d ' ' -f 1
