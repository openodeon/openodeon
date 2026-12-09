#!/bin/sh
# Typechecks the generated Swift (Swift 6 language mode, warnings as errors), then compiles it with
# verify/swift/main.swift and runs it against verify/cases and the server's current-protocol output
# (verify/server/proto1). When a protocol is superseded, its decoders are frozen under
# verify/proto<N>/swift and run here against the server's output in that protocol.
# Needs swiftc (Swift 6 toolchain).
set -eu
HERE=$(cd "$(dirname "$0")/.." && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
swiftc -swift-version 6 -warnings-as-errors -typecheck "$ROOT"/apps/ios/Generated/*.swift
swiftc -swift-version 6 -o "$OUT/verify" "$ROOT"/apps/ios/Generated/*.swift "$HERE/verify/swift/main.swift"
"$OUT/verify" "$HERE/verify/cases" "$HERE/verify/server/proto1"
