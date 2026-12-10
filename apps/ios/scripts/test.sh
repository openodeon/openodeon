#!/bin/sh
# Builds the Rust core's XCFramework unless the one there was built from the current sources, lints the sources and tests (SwiftLint, the
# rules of .swiftlint.yml), generates the Xcode project and runs the unit and golden tests on the
# pinned simulator: the app's (scheme Openodeon) and openodeon Scan's (scheme OpenodeonScan,
# OpenodeonScanTests). CI calls this.
#
#   scripts/test.sh                 any extra arguments go to xcodebuild
#   scripts/test.sh --quick FilterGoldenTests PayloadTests/testEveryLinkKind
#                                   while iterating: only the named test classes or tests of any
#                                   test target (none named: every test), without the lint and
#                                   the fixture, package and license checks. A name that is no test class is an
#                                   error. Run the plain script once before a commit.
#   ODEON_RECORD=1 scripts/test.sh  also write the golden references that fail their comparison
#                                   (Golden.swift; review, then commit them). With --quick too.
#
# Golden references are only valid on the pinned simulator: an iPhone 16 Pro on iOS 27.2, the
# runtime of Xcode 27.2 and one CI's runner carries (other runtimes render text slightly
# differently). It is created as "iPhone 16 Pro" when missing; the runtime must be installed
# (`xcodebuild -downloadPlatform iOS -buildVersion 27.2`). iOS 18 is the app's minimum; the
# references show the branches for iOS 26 and later, and the iOS 18 ones have none.
set -eu

ios=$(cd "$(dirname "$0")/.." && pwd)
root=$(cd "$ios/../.." && pwd)
uniffi="$root/crates/bindings-uniffi"

# A framework from other sources may not match its Swift bindings, and the app then stops at
# launch (UniFFI's checksum), once per test bundle.
if [ ! -d "$uniffi/build/OpenodeonCoreFFI.xcframework" ] || [ ! -f "$uniffi/build/swift/OpenodeonCore.swift" ] ||
  [ "$(cat "$uniffi/build/sources.sha256" 2>/dev/null)" != "$(sh "$uniffi/scripts/sources-hash.sh")" ]; then
  sh "$uniffi/scripts/build-xcframework.sh"
fi

quick=0
# -only-testing arguments per scheme; "all" runs the scheme's every test.
app_only=all scan_only=all
if [ "${1:-}" = "--quick" ]; then
  quick=1
  shift
  # A name is a test class, or class/test; its target is the one whose directory declares the
  # class. A name that matches nothing is an error: xcodebuild would run no test and succeed.
  named=0
  dirs="$ios/OpenodeonSnapshotTests $ios/OpenodeonTests $ios/OpenodeonScanTests"
  for name in "$@"; do
    shift
    case $name in -*) set -- "$@" "$name"; continue ;; esac
    [ $named = 1 ] || app_only= scan_only=
    named=1
    class=${name%%/*}
    file=$(for d in $dirs; do grep -lE "class $class *:.*XCTestCase" "$d"/*.swift || true; done 2>/dev/null | head -1)
    if [ -z "$file" ]; then
      echo "test.sh: no test class $class. The classes:" >&2
      for d in $dirs; do sed -nE 's/.*class ([A-Za-z0-9_]+) *:.*XCTestCase.*/\1/p' "$d"/*.swift; done | sort | tr '\n' ' ' >&2
      echo >&2
      exit 1
    fi
    if [ "$name" != "$class" ] && ! grep -qE "func ${name#*/} *\(" "$file"; then
      echo "test.sh: no test ${name#*/} in $class (${file#"$ios"/})" >&2
      exit 1
    fi
    target=$(basename "$(dirname "$file")")
    if [ "$target" = OpenodeonScanTests ]; then
      scan_only="$scan_only -only-testing:$target/$name"
    else
      app_only="$app_only -only-testing:$target/$name"
    fi
  done
fi

# The golden tests' fixtures come from the schema.
[ $quick = 1 ] || node "$ios/scripts/block-fixtures.ts" --check

cd "$ios"
if [ $quick = 0 ]; then
  if ! command -v swiftlint >/dev/null; then
    echo "test.sh: swiftlint is not installed (brew install swiftlint); --quick runs without it" >&2
    exit 1
  fi
  swiftlint lint --strict --quiet
fi
xcodegen generate --quiet

if [ $quick = 0 ]; then
# The open-source software the app ships (licenses.json): the Swift packages, read from their
# checkouts, and the core's crates, every license within deny.toml's policy.
xcodebuild -resolvePackageDependencies -project Openodeon.xcodeproj -scheme Openodeon \
  -derivedDataPath build/dd -quiet
node "$root/scripts/licenses/licenses.ts" ios "$ios/build/dd/SourcePackages/checkouts" --check
fi

# Booted before xcodebuild asks for it: a first boot takes minutes on a small machine, and
# xcodebuild's own wait for the simulator is the part of a test run that hangs.
sim=$(sh scripts/simulator.sh --boot)

# run_tests <scheme> <-only-testing arguments, or "all"> [xcodebuild arguments]
run_tests() {
  scheme=$1 only=$2
  shift 2
  [ -n "$only" ] || return 0
  [ "$only" = all ] && only=
  # shellcheck disable=SC2086 # the -only-testing arguments are words
  TEST_RUNNER_ODEON_RECORD=${ODEON_RECORD:-0} xcodebuild test \
    -project Openodeon.xcodeproj -scheme "$scheme" \
    -destination "platform=iOS Simulator,id=$sim" \
    -derivedDataPath build/dd \
    $only "$@"
}

status=0
run_tests Openodeon "$app_only" "$@" || status=$?
run_tests OpenodeonScan "$scan_only" "$@" || status=$?
exit $status
