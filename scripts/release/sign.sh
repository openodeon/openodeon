#!/bin/sh
# Signs files with a release key: writes <file>.bundle (a Sigstore bundle, cosign 3's format) next
# to each file. Whether the signature goes to the Rekor transparency log is the key's, as the
# keyring declares it (deploy/releases/README.md, "Release keys"):
#
# - "transparencyLog": false (the development key dev-1): offline. Nothing is sent anywhere: the
#   signing config lists no transparency log, no timestamp authority and no certificate authority,
#   and cosign runs behind an unreachable proxy so any network call fails instead of leaking. A
#   bundle that carries a log entry or a timestamp is refused.
# - "transparencyLog": true: the signature is uploaded to the public Rekor v1 log
#   (signing-config.rekor.json), whose integrated time installs check the key's validity against.
#   A bundle without its log entry is refused.
#
#   scripts/release/sign.sh [--key <cosign.key>] [--keyring <release-keys.json>] <file>...
#
# The key defaults to $ODEON_RELEASE_KEY, else the development key in
# ~/.config/openodeon/release-dev/cosign.key. A key may also be `env://VAR`, cosign's
# form for a key held in an environment variable (CI secrets). Its password comes from
# $COSIGN_PASSWORD (empty when unset). The keyring defaults to deploy/releases/release-keys.json;
# the key must be in it or in a rotation statement of keys/ next to it, or nothing is signed.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
key="${ODEON_RELEASE_KEY:-$HOME/.config/openodeon/release-dev/cosign.key}"
keyring="$here/../../deploy/releases/release-keys.json"
while [ $# -gt 0 ]; do
  case "$1" in
    --key) key=$2; shift 2 ;;
    --keyring) keyring=$2; shift 2 ;;
    *) break ;;
  esac
done
[ $# -gt 0 ] || { echo "usage: sign.sh [--key <cosign.key>] [--keyring <file>] <file>..." >&2; exit 2; }
case "$key" in
  env://*) eval "[ -n \"\${${key#env://}:-}\" ]" || { echo "sign.sh: $key is empty" >&2; exit 1; } ;;
  *) [ -f "$key" ] || { echo "sign.sh: release key not found: $key" >&2; exit 1; } ;;
esac
[ -f "$keyring" ] || { echo "sign.sh: keyring not found: $keyring" >&2; exit 1; }

# The key's entry in the keyring (or in a rotation statement next to it), by its public key.
pub=$(COSIGN_PASSWORD="${COSIGN_PASSWORD:-}" HTTPS_PROXY=http://127.0.0.1:9 HTTP_PROXY=http://127.0.0.1:9 \
  NO_PROXY= no_proxy= cosign public-key --key "$key" 2>/dev/null) ||
  { echo "sign.sh: cannot read the public key of $key" >&2; exit 1; }
entry=$(printf '%s' "$pub" | node -e '
  const fs = require("node:fs"), path = require("node:path");
  const norm = (s) => s.replace(/\s+/g, "");
  const pub = norm(fs.readFileSync(0, "utf8"));
  const file = process.argv[1];
  const keys = [...JSON.parse(fs.readFileSync(file, "utf8")).keys];
  const dir = path.join(path.dirname(file), "keys");
  if (fs.existsSync(dir))
    for (const f of fs.readdirSync(dir).filter((f) => f.endsWith(".json")))
      keys.push(JSON.parse(fs.readFileSync(path.join(dir, f), "utf8")).key);
  const k = keys.find((k) => norm(k.publicKey) === pub);
  if (!k) process.exit(1);
  if (k.development && k.transparencyLog) process.exit(3);
  process.stdout.write(`${k.id} ${k.transparencyLog ? "log" : "offline"}`);' "$keyring") || {
  case $? in
    3) echo "sign.sh: a development key never logs to Rekor; fix its entry in $keyring" >&2 ;;
    *) echo "sign.sh: $key is not a key of $keyring or its rotation statements" >&2 ;;
  esac
  exit 1
}
id=${entry% *}
mode=${entry#* }

for f in "$@"; do
  rm -f "$f.bundle"
  if [ "$mode" = log ]; then
    if ! out=$(COSIGN_PASSWORD="${COSIGN_PASSWORD:-}" cosign sign-blob --yes --key "$key" \
      --signing-config "$here/signing-config.rekor.json" --bundle "$f.bundle" "$f" 2>&1); then
      echo "$out" >&2
      echo "sign.sh: cosign could not sign $f with $id" >&2
      exit 1
    fi
    if ! grep -q '"tlogEntries"' "$f.bundle" || ! grep -q '"integratedTime"' "$f.bundle"; then
      echo "sign.sh: $f.bundle has no transparency log entry, which $id requires; refusing" >&2
      rm -f "$f.bundle"
      exit 1
    fi
  else
    if ! out=$(COSIGN_PASSWORD="${COSIGN_PASSWORD:-}" HTTPS_PROXY=http://127.0.0.1:9 \
      HTTP_PROXY=http://127.0.0.1:9 NO_PROXY= no_proxy= cosign sign-blob --yes --key "$key" \
      --signing-config "$here/signing-config.offline.json" --bundle "$f.bundle" "$f" 2>&1); then
      echo "$out" >&2
      echo "sign.sh: cosign could not sign $f with $id" >&2
      exit 1
    fi
    # A bundle that carries a log entry or a timestamp means something went online.
    if grep -q '"tlogEntries"\|"timestampVerificationData"' "$f.bundle"; then
      echo "sign.sh: $f.bundle has a transparency log entry or a timestamp; refusing" >&2
      rm -f "$f.bundle"
      exit 1
    fi
  fi
done
