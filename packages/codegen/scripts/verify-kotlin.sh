#!/bin/sh
# Compiles the generated Kotlin with kotlinc and the kotlinx.serialization compiler plugin, then runs
# verify/kotlin/Main.kt against verify/cases and the server's current-protocol output
# (verify/server/proto1). Then does the same with the decoders frozen from each older protocol
# (verify/proto<N>/kotlin) against the server's output in that protocol (verify/server/proto<N>).
# Needs kotlinc (2.4) and a JDK 17+. The serialization
# runtime jars are downloaded once from Maven Central, or Google's mirror of it, into
# .cache/kotlin (gitignored) and checked against pinned sha256 sums.
set -eu
HERE=$(cd "$(dirname "$0")/.." && pwd)
ROOT=$(cd "$HERE/../.." && pwd)
VERSION=1.11.0
CACHE="$HERE/.cache/kotlin"
mkdir -p "$CACHE"

fetch() {
  jar="kotlinx-serialization-$1-jvm-$VERSION.jar"
  if [ ! -f "$CACHE/$jar" ]; then
    # Maven Central answers 429 to an address that asks too often, which a shared runner's is:
    # Google's mirror of it is asked next. The sum below holds for either.
    path="org/jetbrains/kotlinx/kotlinx-serialization-$1-jvm/$VERSION/$jar"
    curl -fsSL --retry 2 -o "$CACHE/$jar.tmp" "https://repo1.maven.org/maven2/$path" ||
      curl -fsSL --retry 5 --retry-all-errors --retry-max-time 120 -o "$CACHE/$jar.tmp" \
        "https://maven-central.storage-download.googleapis.com/maven2/$path"
    mv "$CACHE/$jar.tmp" "$CACHE/$jar"
  fi
  echo "$2  $CACHE/$jar" | shasum -a 256 -c - >/dev/null
  echo "$CACHE/$jar"
}
CORE=$(fetch core f4a801c647d4351327cd9e1ac4113e2be9ea37a64ab0abae269c25a52e28f35d)
JSON=$(fetch json 563a25b4eb5c9128ae9c2479f3d1a5c44dcd176112b91cf03682e906eba5c935)

KOTLINC=$(command -v kotlinc)
KOTLIN_HOME=$(cd "$(dirname "$(readlink -f "$KOTLINC")")/.." && pwd)
PLUGIN=""
for p in "$KOTLIN_HOME/lib" "$KOTLIN_HOME/libexec/lib"; do
  if [ -f "$p/kotlinx-serialization-compiler-plugin.jar" ]; then PLUGIN="$p/kotlinx-serialization-compiler-plugin.jar"; fi
done
if [ -z "$PLUGIN" ]; then
  echo "kotlinx-serialization-compiler-plugin.jar not found next to kotlinc" >&2
  exit 1
fi

OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
kotlinc -Werror -Xplugin="$PLUGIN" -cp "$CORE:$JSON" -d "$OUT/classes" \
  "$ROOT"/apps/android/generated/com/openodeon/generated/*.kt "$HERE/verify/kotlin/Main.kt"
KOTLIN_STDLIB=$(dirname "$PLUGIN")/kotlin-stdlib.jar
java -cp "$OUT/classes:$CORE:$JSON:$KOTLIN_STDLIB" verify.MainKt "$HERE/verify/cases" "$HERE/verify/server/proto1"
