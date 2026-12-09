#!/bin/sh
# The CI upgrade job: restores the database dump of every supported release into an install of the
# current code, which migrates it forward, then runs scripts/release/upgrade-dumps.test.ts on the
# result (VERSIONING.md, "Database changes").
#
#   scripts/release/upgrade-dumps.sh [--releases <dir>] [--image <server image>] [--site-image <id>]
#
# Dumps live in <releases>/<version>/dump/ (default deploy/releases), one per release, written by
# scripts/release/cut.sh. Keeping a release's dump is what keeps it supported here: removing the
# directory drops the release from the job. Every LTS release must keep its dump while supported,
# so the oldest supported LTS is always among them. With no dump at all the job passes and says so.
#
# Without --image it builds the server image (and the site image, when apps/site/Dockerfile
# exists) from the checkout.
set -eu
root=$(cd "$(dirname "$0")/../.." && pwd)
releases="$root/deploy/releases"
image=""
site_image=""
while [ $# -gt 0 ]; do
  case "$1" in
    --releases) releases=$(cd "$2" && pwd); shift 2 ;;
    --image) image=$2; shift 2 ;;
    --site-image) site_image=$2; shift 2 ;;
    *) echo "usage: upgrade-dumps.sh [--releases <dir>] [--image <id>] [--site-image <id>]" >&2; exit 2 ;;
  esac
done

# Release directories with a dump, oldest first.
dumps=$(cd "$releases" && for d in */dump/backup.json; do [ -f "$d" ] && dirname "$(dirname "$d")"; done | sort -t. -k1,1n -k2,2n -k3,3n)

# Every LTS release needs its dump in the job.
oldest_lts=""
for m in "$releases"/*/manifest.json; do
  [ -f "$m" ] || continue
  v=$(basename "$(dirname "$m")")
  if grep -q '"lts": *true' "$m"; then
    if [ ! -f "$releases/$v/dump/backup.json" ]; then
      echo "upgrade-dumps: LTS release $v has no dump in $releases/$v/dump" >&2
      exit 1
    fi
    [ -n "$oldest_lts" ] || oldest_lts=$v
  fi
done

if [ -z "$dumps" ]; then
  echo "upgrade-dumps: no release dumps in $releases, nothing to upgrade"
  exit 0
fi
echo "upgrade-dumps: dumps: $(echo $dumps | tr '\n' ' ')"
echo "upgrade-dumps: oldest supported LTS: ${oldest_lts:-none yet}"

if [ -z "$image" ]; then
  echo "upgrade-dumps: building the server image from the checkout"
  docker build -q -f "$root/apps/server/Dockerfile" -t openodeon/server:upgrade-dumps "$root" >/dev/null
  image=$(docker image inspect --format '{{.Id}}' openodeon/server:upgrade-dumps)
  if [ -z "$site_image" ] && [ -f "$root/apps/site/Dockerfile" ]; then
    echo "upgrade-dumps: building the site image from the checkout"
    docker build -q -f "$root/apps/site/Dockerfile" -t openodeon/site:upgrade-dumps "$root" >/dev/null
    site_image=$(docker image inspect --format '{{.Id}}' openodeon/site:upgrade-dumps)
  fi
fi

failed=""
for v in $dumps; do
  echo "upgrade-dumps: --- $v"
  if ! ODEON_UPGRADE_DUMP="$releases/$v/dump" ODEON_UPGRADE_IMAGE="$image" \
    ODEON_UPGRADE_SITE_IMAGE="$site_image" node --test "$root/scripts/release/upgrade-dumps.test.ts"; then
    failed="$failed $v"
  fi
done
if [ -n "$failed" ]; then
  echo "upgrade-dumps: failed to upgrade:$failed" >&2
  exit 1
fi
echo "upgrade-dumps: every dump upgraded"
