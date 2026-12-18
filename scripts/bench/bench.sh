#!/bin/sh
# Requests a second of the built server and site images, on Linux: what a change that claims a
# speed-up is measured with, before and after.
#
#   pnpm demo --scratch                      # an install to read from; note its directory
#   docker build -f apps/server/Dockerfile -t odeon-server:a .
#   docker build -f apps/site/Dockerfile -t odeon-site:a .
#   docker build -f scripts/bench/loadgen.Dockerfile -t odeon-loadgen scripts/bench
#   export DEMO=.demo-scratch/<id>           # the install's directory (its passwords)
#   scripts/bench/bench.sh up a odeon-server:a odeon-site:a [docker run arguments...]   # or pnpm bench:runtime up ...
#   scripts/bench/bench.sh run a             # every scenario, appended to scripts/bench/results/a.tsv
#   scripts/bench/bench.sh one a feed_gz     # one scenario
#   scripts/bench/bench.sh up a-uncached odeon-server:a odeon-site:a \
#     -e ODEON_FEED_CACHE_TTL_MS=0 -e ODEON_SITE_PAGE_CACHE_MAX_BYTES=0
#   scripts/bench/bench.sh run-uncached a-uncached
#   scripts/bench/bench.sh down
#
# The server and the site run from their images against the install's Postgres, each with one CPU
# and 2 GiB (a Fargate task of a hosted install), and wrk runs beside them on the same Docker
# network, pinned to other cores. The bench server runs no jobs and reads the install's files
# without writing any. A scenario runs two seconds unmeasured, then DUR (12 s). The
# results name requests a second, the median and 99th percentile latency, and wrk's errors.
# Two runs of one image differ by a few percent, and by more for the two uncached scenarios.
set -eu
HERE=$(cd "$(dirname "$0")" && pwd)
: "${DEMO:?set DEMO to the directory of a running demo install (.demo-scratch/<id>, or .demo)}"
DEMO=$(cd "$DEMO" && pwd)
# The install's Postgres container: openodeon-demo-pg-<id> for a scratch install.
if [ -z "${PG:-}" ]; then
  PG=openodeon-demo-pg
  case "$DEMO" in */.demo-scratch/*) PG="$PG-${DEMO##*/}" ;; esac
fi
NET=odeon-bench
# The event the requests read: a festival of the demo with a feed of some 17 KB compressed.
SLUG=${SLUG:-chanclachella}
CLIENT='bench/1.0 (proto 1)'
# A page of the event's website, for the page scenarios: its lineup.
PAGE=${PAGE:-/cartel}
SRV_CPUS=${SRV_CPUS:-0}
SITE_CPUS=${SITE_CPUS:-1}
# The cores wrk runs on: the rest of the Docker host's, from the third.
LOAD_CPUS=${LOAD_CPUS:-2-$(($(docker info --format '{{.NCPU}}') - 1))}
DUR=${DUR:-12s}
RESULTS=${RESULTS:-$HERE/results}
STATE=$(mktemp -d)
trap 'rm -rf "$STATE"' EXIT

envfile() {
  # Secrets go from the install's state file to an env file, never to the terminal.
  python3 - "$DEMO/state.json" "$PG" > "$STATE/server.env" <<'EOF'
import json,sys
s=json.load(open(sys.argv[1])); pg=sys.argv[2]
print(f"""ODEON_CONFIG_VERSION=1
ODEON_DATABASE_URL=postgres://odeon_server:{s['appPassword']}@{pg}:5432/openodeon
ODEON_BASE_URL=http://bench-server:3000
ODEON_SITE_URL=http://bench-site:3001
ODEON_AUTH_SECRET={s['authSecret']}
ODEON_SECRETS_KEY={s['secretsKey']}
ODEON_PUSH_TRANSPORT=fake
ODEON_WORKER_ENABLED=false
ODEON_SIGN_IN_LIMITS=false""")
EOF
  chmod 600 "$STATE/server.env"
}

operator_token() {
  python3 -c "import json,sys;print(json.load(open(sys.argv[1]))['operatorToken'])" "$DEMO/state.json"
}

wait_http() { # container url
  i=0
  while ! docker exec bench-load curl -sf -o /dev/null "$2"; do
    i=$((i+1)); [ $i -gt 300 ] && { echo "timeout $2" >&2; docker logs "$1" 2>&1 | tail -20 >&2; exit 1; }
    sleep 0.1
  done
}

up() {
  mkdir -p "$RESULTS"
  label=$1 server=$2 site=$3; shift 3
  down >/dev/null 2>&1 || true
  docker network inspect $NET >/dev/null 2>&1 || docker network create $NET >/dev/null
  docker network connect $NET "$PG" 2>/dev/null || true
  envfile
  docker run -d --name bench-load --network $NET --cpuset-cpus="$LOAD_CPUS" --ulimit nofile=200000:200000 \
    -v "$HERE:/bench:ro" odeon-loadgen sleep infinity >/dev/null
  t0=$(python3 -c 'import time;print(time.time())')
  docker run -d --name bench-server --network $NET --cpuset-cpus="$SRV_CPUS" --cpus=1 --memory=2g \
    --sysctl net.core.somaxconn=65535 --ulimit nofile=200000:200000 \
    --env-file "$STATE/server.env" -v "$DEMO/files:/data/files:ro" "$@" "$server" >/dev/null
  wait_http bench-server http://bench-server:3000/readyz
  t1=$(python3 -c 'import time;print(time.time())')
  docker run -d --name bench-site --network $NET --cpuset-cpus="$SITE_CPUS" --cpus=1 --memory=2g \
    --ulimit nofile=200000:200000 \
    -e ODEON_API_URL=http://bench-server:3000 -e ODEON_SITE_EVENT=$SLUG -e ODEON_SITE_PORT=3001 "$@" "$site" >/dev/null
  wait_http bench-site http://bench-site:3001/healthz
  t2=$(python3 -c 'import time;print(time.time())')
  sleep 3
  python3 - "$label" "$t0" "$t1" "$t2" >> "$RESULTS/$label.tsv" <<'EOF'
import sys
l,t0,t1,t2=sys.argv[1],*map(float,sys.argv[2:])
print(f"{l}\tstart.server_ready_ms\t{(t1-t0)*1000:.0f}")
print(f"{l}\tstart.site_ready_ms\t{(t2-t1)*1000:.0f}")
EOF
  mem "$label" idle
}

mem() { # label when
  for c in bench-server bench-site; do
    # RSS of the container's processes (anonymous + file-backed resident), from the cgroup.
    rss=$(docker exec "$c" sh -c 'cat /sys/fs/cgroup/memory.current' 2>/dev/null || echo 0)
    anon=$(docker exec "$c" sh -c 'grep "^anon " /sys/fs/cgroup/memory.stat | cut -d" " -f2' 2>/dev/null || echo 0)
    anon=${anon:-0}
    printf '%s\tmem.%s.%s_mb\t%s\tanon_mb=%s\n' "$1" "$2" "$c" "$((rss/1048576))" "$((anon/1048576))" >> "$RESULTS/$1.tsv"
  done
}

down() {
  docker rm -f bench-server bench-site bench-load >/dev/null 2>&1 || true
  docker network disconnect $NET "$PG" >/dev/null 2>&1 || true
  docker network rm $NET >/dev/null 2>&1 || true
}

wrk_() { # label scenario conns url [lua env...]
  label=$1 name=$2 conns=$3 url=$4; shift 4
  # Two seconds unmeasured first: the code paths are compiled and the caches filled.
  docker exec "$@" -e NAME=warm -e LABEL=warm bench-load \
    wrk -t4 -c"$conns" -d2s -s /bench/report.lua "$url" >/dev/null 2>&1 || true
  docker exec "$@" -e NAME="$name" -e LABEL="$label" bench-load \
    wrk -t4 -c"$conns" -d"$DUR" --latency -s /bench/report.lua "$url" 2>&1 | grep '^RESULT' | cut -f2- >> "$RESULTS/$label.tsv"
}

scenario() {
  label=$1 s=$2
  S=http://bench-server:3000 W=http://bench-site:3001
  ptr=$(docker exec bench-load curl -s "$S/v1/snapshots/current?slug=$SLUG" -H "x-odeon-client: $CLIENT")
  snap=$(printf %s "$ptr" | python3 -c 'import sys,json;print(json.load(sys.stdin)["name"])')
  edition=$(docker exec bench-load curl -s "$S/v1/snapshots/$snap" -H "x-odeon-client: $CLIENT" |
    python3 -c 'import sys,json;print(json.load(sys.stdin)["event"]["editionId"])')
  feed="$S/v1/feeds/sessions?edition=$edition&locale=en"
  etag=$(docker exec bench-load curl -s -o /dev/null -D - "$feed" -H "x-odeon-client: $CLIENT" | tr -d '\r' | awk 'tolower($1)=="etag:"{print $2}')
  case $s in
    healthz)        wrk_ "$label" $s 64 "$S/healthz" ;;
    pointer)        wrk_ "$label" $s 64 "$S/v1/snapshots/current?slug=$SLUG" -e "H_x-odeon-client=$CLIENT" -e H_accept-encoding=gzip ;;
    snapshot_gz)    wrk_ "$label" $s 64 "$S/v1/snapshots/$snap" -e "H_x-odeon-client=$CLIENT" -e H_accept-encoding=gzip ;;
    feed_gz)        wrk_ "$label" $s 64 "$feed" -e "H_x-odeon-client=$CLIENT" -e H_accept-encoding=gzip ;;
    feed_identity)  wrk_ "$label" $s 64 "$feed" -e "H_x-odeon-client=$CLIENT" ;;
    feed_304)       wrk_ "$label" $s 64 "$feed" -e "H_x-odeon-client=$CLIENT" -e H_accept-encoding=gzip -e "H_if-none-match=$etag" ;;
    feed_uncached)  wrk_ "$label" $s 8 "$feed" -e "H_x-odeon-client=$CLIENT" -e H_accept-encoding=gzip -e VARY_LIMIT=1 ;;
    operator)       wrk_ "$label" $s 32 "$S/v1/instance/organizations" -e "H_authorization=Bearer $(operator_token)" ;;
    admin_static)   wrk_ "$label" $s 64 "$S/admin/" -e H_accept-encoding=gzip ;;
    admin_asset)    asset=$(docker exec bench-server sh -c 'ls -S /app/apps/admin/dist/assets | grep "\.js$" | head -1')
                    wrk_ "$label" $s 64 "$S/admin/assets/$asset" -e H_accept-encoding=gzip ;;
    media_image)    img=$(docker exec bench-load curl -s "$W$PAGE" | grep -o '/_/media/[^" ,]*w960\.webp' | head -1)
                    wrk_ "$label" $s 64 "$W$img" ;;
    site_home)      wrk_ "$label" $s 64 "$W/" -e H_accept-encoding=gzip ;;
    site_lineup)    wrk_ "$label" $s 64 "$W$PAGE" -e H_accept-encoding=gzip ;;
    site_render)    wrk_ "$label" $s 8 "$W$PAGE" -e H_accept-encoding=gzip ;;
    site_asset)     asset=$(docker exec bench-load curl -s "$W/" | grep -o '/_/assets/[^"]*\.css' | head -1)
                    wrk_ "$label" $s 64 "$W$asset" -e H_accept-encoding=gzip ;;
    burst)          DUR=10s wrk_ "$label" $s 10000 "$S/v1/snapshots/current?slug=$SLUG" -e "H_x-odeon-client=$CLIENT" -e H_accept-encoding=gzip ;;
    *) echo "unknown scenario $s" >&2; exit 2 ;;
  esac
}

ALL="healthz pointer snapshot_gz feed_gz feed_identity feed_304 operator admin_static admin_asset media_image site_home site_lineup site_asset burst"
# With the caches off: up ... -e ODEON_FEED_CACHE_TTL_MS=0 -e ODEON_SITE_PAGE_CACHE_MAX_BYTES=0
UNCACHED="feed_uncached site_render"

case ${1:-} in
  up) shift; up "$@" ;;
  down) down ;;
  one) scenario "$2" "$3"; tail -1 "$RESULTS/$2.tsv" ;;
  run-uncached) for s in $UNCACHED; do scenario "$2" "$s"; tail -1 "$RESULTS/$2.tsv"; done ;;
  run) for s in $ALL; do scenario "$2" "$s"; tail -1 "$RESULTS/$2.tsv"; done; mem "$2" after; tail -2 "$RESULTS/$2.tsv" ;;
  *) echo "usage: bench.sh up|run|run-uncached|one|down" >&2; exit 2 ;;
esac
