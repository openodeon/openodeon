#!/bin/sh
# Downloads the database the server reads a website visitor's country from: the
# `user-country` CSV of ip-location-db (https://github.com/sapics/ip-location-db), IPv4 and IPv6
# in one file, published daily under the PDDL 1.0, which asks no attribution. It is about 26 MB.
#
#   scripts/fetch-country-db.sh [out-dir]
#
# Writes <out-dir>/user-country.csv (default: the current directory), checked against the
# SHA-256 the project publishes beside it, and replaces the file only once it checks out, so a
# server never reads half a file. Point ODEON_COUNTRY_DB at it and restart the server: it reads
# the file once, on the first page view after starting. Run it again now and then and restart to
# follow the updates; nothing else ever fetches it, and no visitor's address leaves the server.
set -eu

out="${1:-.}"
base="https://github.com/sapics/ip-location-db/releases/download"
name="user-country.csv"

mkdir -p "$out"
tmp="$(mktemp "$out/.$name.XXXXXX")"
trap 'rm -f "$tmp"' EXIT

curl -fsSL --retry 3 -o "$tmp" "$base/latest/$name"
want="$(curl -fsSL --retry 3 "$base/checksum/$name.sha256" | cut -d' ' -f1)"
if command -v sha256sum >/dev/null 2>&1; then
  got="$(sha256sum "$tmp" | cut -d' ' -f1)"
else
  got="$(shasum -a 256 "$tmp" | cut -d' ' -f1)"
fi
if [ -z "$want" ] || [ "$want" != "$got" ]; then
  echo "fetch-country-db: checksum mismatch for $name (want $want, got $got)" >&2
  exit 1
fi
chmod 644 "$tmp"
mv "$tmp" "$out/$name"
trap - EXIT
echo "$out/$name"
