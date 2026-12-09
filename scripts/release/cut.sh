#!/bin/sh
# Cuts a release: builds the images, writes their SBOMs, the signed manifest, provenance, the
# changelog, the upgrade note and the release's database dump.
#
#   scripts/release/cut.sh <version> [--dry-run] [--out <dir>] [--channel stable|beta|edge]
#     [--min-previous <version>] [--lts] [--key <cosign.key>] [--save-images <dir>]
#     [--push <registry>] [--platforms <list>]
#
# Writes <out>/deploy/releases/<version>/ and <out>/docs/upgrades/<version>.md (if missing).
# <out> defaults to the checkout.
#
#   manifest.json(.bundle)     pinned images, migration head and checksums, protocols, signed
#   sbom/<image>.spdx.json.gz(.bundle)  SPDX SBOM of each image (syft), gzip -9 -n
#   provenance.json(.bundle)   SLSA-style provenance; locally NOT a CI attestation (provenance.ts)
#   CHANGELOG.md               from the pending changesets and templates/CHANGELOG.md
#   dump/                      `odeon backup` of an install of these images with the fixtures
#   openapi.json               the /v1 OpenAPI document of this release
#   ir.json, schema.json       the wire contract the apps decode and the schema of stored documents
#
# --dry-run changes nothing in the checkout: no version bump, no `changeset version`, and <out>
# should be a temporary directory. Without it the working tree must be clean; the script then sets
# the root package.json version, writes into the checkout and runs `changeset version`, and leaves
# the commit to you.
#
# Without --push nothing leaves this machine but the signatures of a key that logs to Rekor (none
# with the development key): the images exist only in the local Docker, pinned by image id in the
# manifest, which no other host can run. --save-images writes `docker save` archives that keep the
# image ids, for `docker load` elsewhere.
#
# --push <registry> (the release's: ghcr.io/openodeon) builds each image for --platforms (default
# linux/amd64,linux/arm64) with `docker buildx`, pushes it as <registry>/<name>:<version> and pins
# it in the manifest by the digest of its multi-platform index, <registry>/<name>@sha256:<digest>,
# which `odeon init` and `odeon upgrade` pull on any host. The SBOMs, the migration checksums and
# the dump are then made from the pushed image, pulled back by that digest. It needs `docker
# login` to the registry, a buildx builder that pushes multi-platform images (the `docker-container`
# driver), and QEMU for the platforms this machine is not. Nothing is published to npm.
#
# The key defaults to $ODEON_RELEASE_KEY, else the development key in
# ~/.config/openodeon/release-dev/cosign.key; `env://VAR` reads it from a variable (CI). It must
# match the current key of deploy/releases/release-keys.json (the last one without validUntil).
# sign.sh uploads the signatures to the Rekor transparency log when that key says so
# ("transparencyLog": true), never for a development key. A release that is not a prerelease is
# refused while the keyring holds a development key ("development": true): those are cut once the
# keyring holds the production key (deploy/releases/README.md). It is refused without --push too: only a prerelease may pin
# images that exist on this machine alone.
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
here="$root/scripts/release"
dev_key="$HOME/.config/openodeon/release-dev/cosign.key"

usage() {
  echo "usage: cut.sh <version> [--dry-run] [--out <dir>] [--channel <c>] [--min-previous <v>] [--lts] [--key <file>] [--save-images <dir>] [--push <registry>] [--platforms <list>]" >&2
  exit 2
}
[ $# -ge 1 ] || usage
version=$1
shift
dry_run=0 out=$root channel=stable min_previous="" lts=0 save_images="" push=""
platforms=linux/amd64,linux/arm64
key="${ODEON_RELEASE_KEY:-$dev_key}"
while [ $# -gt 0 ]; do
  case "$1" in
    --dry-run) dry_run=1; shift ;;
    --out) mkdir -p "$2"; out=$(cd "$2" && pwd); shift 2 ;;
    --channel) channel=$2; shift 2 ;;
    --min-previous) min_previous=$2; shift 2 ;;
    --lts) lts=1; shift ;;
    --key) key=$2; shift 2 ;;
    --save-images) mkdir -p "$2"; save_images=$(cd "$2" && pwd); shift 2 ;;
    --push) push=${2%/}; shift 2 ;;
    --platforms) platforms=$2; shift 2 ;;
    *) usage ;;
  esac
done

log() { echo "cut: $*" >&2; }
die() { echo "cut: $*" >&2; exit 1; }

echo "$version" | grep -Eq '^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z.-]+)?$' ||
  die "not a semver version: $version"
for tool in docker cosign syft node git; do
  command -v "$tool" >/dev/null || die "$tool is not installed"
done
rel="$out/deploy/releases/$version"
[ ! -e "$rel" ] || die "$rel already exists"
case "$key" in
  env://*) ;; # a CI secret; sign.sh checks it
  *) [ -f "$key" ] || die "release key not found: $key" ;;
esac
keyring="$root/deploy/releases/release-keys.json"
pub=$(mktemp)
node -e 'const ks = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).keys;
  const k = ks.filter((k) => k.validUntil === null).at(-1);
  if (!k) { console.error("no current key"); process.exit(1); }
  process.stdout.write(k.publicKey);' "$keyring" >"$pub" || die "cannot read the current key of $keyring"
development_key=$(node -e 'const ks = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).keys;
  process.stdout.write(ks.some((k) => k.development) ? "1" : "0");' "$keyring")
case "$version" in
  *-*) ;; # a prerelease may be cut while the keyring holds a development key
  *) [ "$development_key" = 0 ] ||
    die "$keyring holds a development key: only prereleases (like $version-rc.1) until the keyring holds the production key"
    [ -n "$push" ] ||
      die "a release's images are pushed, so that installs can pull them: --push ghcr.io/openodeon" ;;
esac

if [ "$dry_run" = 0 ]; then
  [ -z "$(git -C "$root" status --porcelain)" ] || die "the working tree is not clean"
  if [ "$out" = "$root" ] && [ -d "$root/deploy/releases" ]; then
    newest=$(cd "$root/deploy/releases" && ls -d */ 2>/dev/null | tr -d / |
      grep -E '^[0-9]+\.[0-9]+\.[0-9]+' | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)
    if [ -n "$newest" ]; then
      [ "$(printf '%s\n%s\n' "$newest" "$version" | sort -t. -k1,1n -k2,2n -k3,3n | tail -n 1)" = "$version" ] ||
        die "$version is not newer than the newest release $newest"
    fi
  fi
fi

# Fail fast when the key does not match the published public key. Compared as public keys: a
# signed probe would go to the transparency log for a key that logs.
norm() { tr -d ' \n\r\t'; }
have=$(COSIGN_PASSWORD="${COSIGN_PASSWORD:-}" cosign public-key --key "$key" 2>/dev/null | norm) ||
  die "cannot read the public key of $key"
[ -n "$have" ] && [ "$have" = "$(norm <"$pub")" ] ||
  die "$key does not match the current key of $keyring"
rm -f "$pub"

started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
commit=$(git -C "$root" rev-parse HEAD)
log "release $version from $commit$([ "$dry_run" = 1 ] && echo ' (dry run)')"

if [ "$dry_run" = 0 ]; then
  log "setting the product version in package.json"
  node -e '
    const fs = require("node:fs"), f = process.argv[1];
    const p = JSON.parse(fs.readFileSync(f, "utf8"));
    p.version = process.argv[2];
    fs.writeFileSync(f, JSON.stringify(p, null, 2) + "\n");' "$root/package.json" "$version"
fi

# 1. Images: built here and named by their image id, or with --push built for every platform,
# pushed, pulled back and named by their registry digest. `ref` is what Docker runs here.
[ -z "$push" ] || [ -z "$save_images" ] || die "--save-images is for images that are not pushed"
build() { # name dockerfile
  name=$1
  log "building the $name image"
  set -- -q -f "$root/$2" \
    --label "org.opencontainers.image.version=$version" \
    --label "org.opencontainers.image.revision=$commit" \
    --label "org.opencontainers.image.source=https://github.com/openodeon/openodeon"
  if [ -z "$push" ]; then
    docker build "$@" -t "openodeon/$name:$version" "$root" >/dev/null
    docker image inspect --format '{{.Id}}' "openodeon/$name:$version"
    return
  fi
  # No buildx attestation manifests: the release's provenance and SBOMs are its own signed files.
  docker buildx build "$@" --platform "$platforms" --provenance=false --push \
    -t "$push/$name:$version" "$root" >/dev/null
  digest=$(docker buildx imagetools inspect "$push/$name:$version" --format '{{.Manifest.Digest}}')
  echo "$digest" | grep -Eq '^sha256:[0-9a-f]{64}$' ||
    die "no digest for $push/$name:$version: $digest"
  docker pull -q "$push/$name@$digest" >/dev/null
  echo "$push/$name@$digest"
}
server=$(build server apps/server/Dockerfile)
site=""
[ -f "$root/apps/site/Dockerfile" ] && site=$(build site apps/site/Dockerfile)
ref() { # name: the image as Docker names it here
  if [ -z "$push" ]; then
    echo "openodeon/$1:$version"
  elif [ "$1" = server ]; then
    echo "$server"
  else
    echo "$site"
  fi
}

# 2. SBOMs, from the images as built. syft does not read Docker contexts (OrbStack, Colima).
if [ -z "${DOCKER_HOST:-}" ]; then
  DOCKER_HOST=$(docker context inspect --format '{{.Endpoints.docker.Host}}')
  export DOCKER_HOST
fi
mkdir -p "$rel/sbom"
for name in server site; do
  [ "$name" = site ] && [ -z "$site" ] && continue
  log "SBOM of the $name image"
  SYFT_CHECK_FOR_APP_UPDATE=false syft scan -q "docker:$(ref "$name")" \
    -o "spdx-json=$rel/sbom/$name.spdx.json"
  # About 3 MB of JSON each; gzipped they are ~0.4 MB. -n leaves out the name and time, so the
  # same SBOM always gives the same bytes.
  gzip -9 -n "$rel/sbom/$name.spdx.json"
done

# 3. Manifest. Caddy is stock, pinned by registry digest in docker-compose.yml: the release pins
# the same, so `odeon upgrade` moves an install to the Caddy this release was tested with.
caddy=$(sed -n 's/^ *image: \${ODEON_CADDY_IMAGE:-\(caddy@sha256:[0-9a-f]*\)}$/\1/p' "$root/deploy/compose/docker-compose.yml")
set -- --version "$version" --server "$server" --channel "$channel" --out "$rel/manifest.json"
[ -n "$site" ] && set -- "$@" --site "$site"
[ -n "$caddy" ] && set -- "$@" --caddy "$caddy"
[ -n "$min_previous" ] && set -- "$@" --min-previous "$min_previous"
[ "$lts" = 1 ] && set -- "$@" --lts
node "$here/manifest.ts" "$@" >&2

# 4. Dump: an install of these images, initialized, seeded, used, backed up.
log "making the database dump"
set -- --version "$version" --server "$server" --out "$rel/dump"
[ -n "$site" ] && set -- "$@" --site "$site"
node "$here/dump.ts" "$@"

# 5. Provenance.
set -- --version "$version" --dir "$rel" --image "server=$server" --started-on "$started"
[ -n "$site" ] && set -- "$@" --image "site=$site"
[ "$dry_run" = 1 ] && set -- "$@" --dry-run
node "$here/provenance.ts" "$@" >&2

# The release's OpenAPI document, so later releases can be diffed against it
# (`pnpm openapi:breaking --release <version>`), and its wire contract and stored-document schema,
# which `pnpm contract:breaking` holds every later change to.
cp "$root/apps/server/openapi/v1.json" "$rel/openapi.json"
cp "$root/packages/schema/generated/ir.json" "$rel/ir.json"
cp "$root/packages/schema/generated/schema.json" "$rel/schema.json"

# 6. Changelog and upgrade note.
notice=""
if [ "$development_key" = 1 ]; then
  notice="Signed with the development key: a prerelease for testing. No release keyring that ships to installs holds the development key."
fi
node "$here/changelog.ts" --version "$version" --manifest "$rel/manifest.json" \
  --changelog "$rel/CHANGELOG.md" --upgrade-note "$out/docs/upgrades/$version.md" \
  --key-notice "$notice" >&2

# 7. Sign: offline, or with the Rekor upload for a key that logs (sign.sh).
log "signing"
sh "$here/sign.sh" --key "$key" "$rel/manifest.json" "$rel/provenance.json" "$rel"/sbom/*.spdx.json.gz

# 8. Path graph, then check everything with the same check CI runs.
if [ "$out" != "$root" ]; then
  cp "$keyring" "$out/deploy/releases/release-keys.json"
  [ ! -d "$root/deploy/releases/keys" ] || cp -R "$root/deploy/releases/keys" "$out/deploy/releases/"
fi
node "$here/index.ts" --releases "$out/deploy/releases" >&2
node "$here/check.ts" --releases "$out/deploy/releases" --root "$out" >&2

if [ -n "$save_images" ]; then
  log "saving the images to $save_images"
  docker save -o "$save_images/server-$version.tar" "openodeon/server:$version"
  [ -n "$site" ] && docker save -o "$save_images/site-$version.tar" "openodeon/site:$version"
fi

if [ "$dry_run" = 0 ]; then
  log "changeset version: bumping public packages and consuming the changesets"
  # `changeset version` exits 1 when nothing is pending (e.g. the first release).
  if ls "$root"/.changeset/*.md 2>/dev/null | grep -qv '/README.md$'; then
    (cd "$root" && pnpm -s changeset version)
    # The SDK's generated sources carry its version (X-Odeon-Client).
    (cd "$root" && pnpm -s sdk:generate)
  else
    log "no pending changesets"
  fi
fi

log "done: $rel"
[ "$dry_run" = 1 ] || log "review the upgrade note docs/upgrades/$version.md, then commit"
echo "$rel"
