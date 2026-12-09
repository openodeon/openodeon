#!/bin/sh
# Builds OpenodeonCore.aar: the Rust library for arm64-v8a, armeabi-v7a and x86_64, plus the
# generated Kotlin bindings compiled to classes.jar. The AAR is assembled as a zip directly, no
# Gradle. Apps add JNA themselves: implementation("net.java.dev.jna:jna:5.19.1@aar").
#
# Needs: cargo-ndk, the Android NDK (ANDROID_NDK_HOME, or the newest under
# $ANDROID_HOME/ndk), an Android platform (android.jar), kotlinc and a JDK.
set -eu

crate_dir=$(cd "$(dirname "$0")/.." && pwd)
root=$(cd "$crate_dir/../.." && pwd)
out="$crate_dir/build/android"
cache="$crate_dir/.cache"
min_sdk=26
jna_version=5.19.1
jna_sha256=4fb141dd8ef6b0585ffceea4bc49602fbc6312fa977e2c488794ea3e6aafecae
# androidx.annotation, for the generated object cleaner's @RequiresApi. CLASS retention, so
# apps need nothing extra at runtime.
annotation_version=1.9.1
annotation_sha256=1e343917ebf27ba96fe4dc52b1cad7fd32b738fbc6355bb6cd5b3b305d7212d0

sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
if [ -z "${ANDROID_NDK_HOME:-}" ]; then
  ANDROID_NDK_HOME=$(find "$sdk/ndk" -mindepth 1 -maxdepth 1 -type d | sort -V | tail -n 1)
  export ANDROID_NDK_HOME
fi
android_jar=$(find "$sdk/platforms" -name android.jar | sort -V | tail -n 1)

# JNA, only to compile the bindings against. Cached and checked against a pinned hash.
jna="$cache/jna-$jna_version.jar"
if [ ! -f "$jna" ]; then
  mkdir -p "$cache"
  curl -sSfL -o "$jna.tmp" \
    "https://repo1.maven.org/maven2/net/java/dev/jna/jna/$jna_version/jna-$jna_version.jar"
  mv "$jna.tmp" "$jna"
fi
echo "$jna_sha256  $jna" | shasum -a 256 -c - >/dev/null

# The same for androidx.annotation, from Google's Maven repository.
annotation="$cache/annotation-jvm-$annotation_version.jar"
if [ ! -f "$annotation" ]; then
  mkdir -p "$cache"
  curl -sSfL -o "$annotation.tmp" \
    "https://dl.google.com/android/maven2/androidx/annotation/annotation-jvm/$annotation_version/annotation-jvm-$annotation_version.jar"
  mv "$annotation.tmp" "$annotation"
fi
echo "$annotation_sha256  $annotation" | shasum -a 256 -c - >/dev/null

rm -rf "$out"
mkdir -p "$out/aar"
cd "$root"
cargo ndk -t arm64-v8a -t armeabi-v7a -t x86_64 -P "$min_sdk" -o "$out/aar/jni" \
  build --release --lib -p openodeon-bindings-uniffi

cargo run --quiet --release --manifest-path "$crate_dir/bindgen/Cargo.toml" \
  --target-dir "$root/target" -- \
  generate --library "$out/aar/jni/arm64-v8a/libopenodeon_ffi.so" \
  --language kotlin --out-dir "$out/kotlin"

kotlinc "$out/kotlin" -classpath "$jna:$annotation:$android_jar" -jvm-target 17 -nowarn \
  -d "$out/classes"
(cd "$out/classes" && jar cf "$out/aar/classes.jar" .)

cat > "$out/aar/AndroidManifest.xml" <<XML
<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="com.openodeon.core">
    <uses-sdk android:minSdkVersion="$min_sdk" />
</manifest>
XML
: > "$out/aar/R.txt"
# Consumer R8 rules: JNA and the bindings are reached through reflection.
cat > "$out/aar/proguard.txt" <<'PRO'
-keep class com.sun.jna.** { *; }
-keep class * implements com.sun.jna.** { *; }
-keep class com.openodeon.core.** { *; }
PRO
(cd "$out/aar" && zip -qr "$out/OpenodeonCore.aar" AndroidManifest.xml R.txt proguard.txt classes.jar jni)
echo "Built $out/OpenodeonCore.aar"
