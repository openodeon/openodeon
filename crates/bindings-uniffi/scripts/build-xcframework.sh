#!/bin/sh
# Builds OpenodeonCoreFFI.xcframework (iOS device, iOS simulator and macOS, all arm64) and
# generates the Swift bindings. Output: build/OpenodeonCoreFFI.xcframework and
# build/swift/OpenodeonCore.swift, which Package.swift wraps as the OpenodeonCore library, and
# build/sources.sha256, the hash of the sources they were built from (sources-hash.sh).
#
# The three libraries and the bindings must come from the same sources: UniFFI stops the app at
# launch when they do not. The build takes minutes, so it fails, leaving no framework, when a
# source changed while it ran.
set -eu

crate_dir=$(cd "$(dirname "$0")/.." && pwd)
root=$(cd "$crate_dir/../.." && pwd)
out="$crate_dir/build"
lib=libopenodeon_ffi
targets="aarch64-apple-ios aarch64-apple-ios-sim aarch64-apple-darwin"

cd "$root"
before=$(sh "$crate_dir/scripts/sources-hash.sh")
# Nothing half-built is left for a test run to link.
rm -rf "$out/swift" "$out/headers" "$out/OpenodeonCoreFFI.xcframework" "$out/sources.sha256"
for t in $targets; do
  # The iOS slices (and the C code they compile, SQLite) target the app's minimum, iOS 18.
  IPHONEOS_DEPLOYMENT_TARGET=18.0 cargo build --release --lib -p openodeon-bindings-uniffi --target "$t"
done

# Swift sources and the C header + modulemap of the FFI module, from the macOS library.
cargo run --quiet --release --manifest-path "$crate_dir/bindgen/Cargo.toml" \
  --target-dir "$root/target" -- \
  generate --library "$root/target/aarch64-apple-darwin/release/$lib.dylib" \
  --language swift --out-dir "$out/swift"
mkdir -p "$out/headers"
mv "$out/swift/OpenodeonCoreFFI.h" "$out/headers/"
mv "$out/swift/OpenodeonCoreFFI.modulemap" "$out/headers/module.modulemap"

args=""
for t in $targets; do
  args="$args -library $root/target/$t/release/$lib.a -headers $out/headers"
done
# shellcheck disable=SC2086
xcodebuild -create-xcframework $args -output "$out/OpenodeonCoreFFI.xcframework"
if [ "$(sh "$crate_dir/scripts/sources-hash.sh")" != "$before" ]; then
  rm -rf "$out/swift" "$out/headers" "$out/OpenodeonCoreFFI.xcframework"
  echo "build-xcframework.sh: a source changed during the build; nothing is kept. Run it again." >&2
  exit 1
fi
echo "$before" > "$out/sources.sha256"
echo "Built $out/OpenodeonCoreFFI.xcframework"
