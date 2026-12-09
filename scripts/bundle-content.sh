#!/bin/sh
# Fetches the content an app build ships with, so a fresh install works offline in every locale:
# for each enabled locale of the event, the layout snapshot and every feed the apps read from the
# start: those packages/schema/src/bundle-feeds.json lists (the build manifest's content reads the
# same file), the custom collections the snapshot's blocks query (`collection:<key>`) and those its
# map features stand for (`target.entity`, the store's `map_target_feeds`). One script
# for both apps and the build agent; apps/ios/scripts/bundle-content.sh and
# apps/android/scripts/bundle-content.sh call it with their platform.
#
#   scripts/bundle-content.sh <ios|android> <api-url> <event> [out-dir]
#   scripts/bundle-content.sh ios http://localhost:3000 e7e00000-0000-4000-8000-000000000001
#   scripts/bundle-content.sh ios http://localhost:3000 festival-demo
#
# <event> is the event's id (a uuid), which names one event of the install, or its slug, the form
# a person types by hand: a slug that events of several organizations use is `409 event_ambiguous`.
#
# Requests carry the build's real `X-Odeon-Client` header and `caps`:
#   ios:      version and build from project.yml, protocol and block types from its generated
#             `Capabilities` in Generated/Protocol.swift (every app-surface type)
#   android:  version and build from gradle.properties, protocol from
#             generated/com/openodeon/generated/Protocol.kt, block types from its generated
#             `Capabilities` (every app-surface type)
# ODEON_VERSION and ODEON_BUILD override the version and build (a tenant's).
#
# Writes <out-dir> (default apps/ios/Bundle or apps/android/bundle):
#   manifest.json            { apiUrl, event, defaultLocale, locales, feeds, mapStyles?, source },
#                            `event` the event's id (the snapshot's `event.id`), which the app
#                            syncs by, and `source` the openodeon release and where its source is
#                            (`buildSource` in packages/schema/src/build.ts): the root
#                            package.json's version, or this checkout's commit while it is 0.0.0,
#                            and ODEON_SOURCE_URL when set
#   <locale>/snapshot.json   the snapshot's canonical JSON as served (its sha256 is its name)
#   <locale>/<feed>.json     each feed from the start, pages merged into one full response
#                            (`collection:<key>` is written `collection-<key>.json`)
# and, when the maps feeds name them (`mapStyles` lists them, sorted):
#   map-styles/<name>.json   each `app` style a `maps` item names (`styles.app`), as served
#   map-tiles/<path>         each tile file a style names (`odeon://map-tiles/<path>`)
#   media/<path>             each overlay image a style names (`odeon://media/<path>`)
# The app stores the styles (`Store.putMapStyle`) and copies the files under its map files
# directory at the same paths (`Store.recordMapFile`), so a fresh install draws its maps offline.
# Needs curl, jq and shasum.
set -eu

if [ $# -lt 3 ] || [ $# -gt 4 ]; then
  echo "usage: $0 <ios|android> <api-url> <event-id|event-slug> [out-dir]" >&2
  exit 2
fi
platform=$1
api=${2%/}
event=$3
root=$(cd "$(dirname "$0")/.." && pwd)

case $platform in
  ios)
    app="$root/apps/ios"
    out=${4:-$app/Bundle}
    setting() { sed -n "s/^ *$1: \"\{0,1\}\([^\"]*\)\"\{0,1\}$/\1/p" "$app/project.yml" | head -n 1; }
    version=$(setting MARKETING_VERSION)
    build=$(setting CURRENT_PROJECT_VERSION)
    proto=$(sed -n 's/.*static let current = \([0-9]*\).*/\1/p' "$app/Generated/Protocol.swift")
    rendered="$app/Generated/Protocol.swift"
    caps_hash=$(sed -n 's/.*static let capsHash = "\([0-9a-f]*\)".*/\1/p' "$rendered")
    caps=$(sed -n 's/.*static let blockTypes: \[String\] = \[\(.*\)\].*/\1/p' "$rendered" | tr -d '" ')
    ;;
  android)
    app="$root/apps/android"
    out=${4:-$app/bundle}
    property() { sed -n "s/^$1=\(.*\)$/\1/p" "$app/gradle.properties" | head -n 1; }
    version=$(property versionName)
    build=$(property versionCode)
    proto=$(sed -n 's/.*const val CURRENT: Int = \([0-9]*\).*/\1/p' "$app/generated/com/openodeon/generated/Protocol.kt")
    rendered="$app/generated/com/openodeon/generated/Protocol.kt"
    caps_hash=$(sed -n 's/.*const val CAPS_HASH: String = "\([0-9a-f]*\)".*/\1/p' "$rendered")
    caps=$(sed -n 's/.*val BLOCK_TYPES: List<String> = listOf(\(.*\)).*/\1/p' "$rendered" | tr -d '" ')
    ;;
  *)
    echo "bundle-content: platform must be ios or android" >&2
    exit 2
    ;;
esac
version=${ODEON_VERSION:-$version}
build=${ODEON_BUILD:-$build}

[ -n "$version" ] && [ -n "$build" ] && [ -n "$proto" ] && [ -n "$caps_hash" ] && [ -n "$caps" ] || {
  echo "bundle-content: cannot read version, build, proto or caps" >&2
  exit 1
}
# The hash the header carries is the hash of the types the query names.
if [ "$(printf '%s' "$caps" | tr ',' '\n' | shasum -a 256 | cut -d' ' -f1)" != "$caps_hash" ]; then
  echo "bundle-content: the caps hash in $rendered is not the hash of its block types" >&2
  exit 1
fi
header="X-Odeon-Client: $platform/$version (build $build; proto $proto; caps $caps_hash)"
echo "bundle-content: $header" >&2

get() { curl -fsS --compressed -H "$header" "$api/v1/$1"; }
urlenc() { jq -rn --arg v "$1" '$v|@uri'; }
limit=500

bundled=$(jq -r '.[]' "$root/packages/schema/src/bundle-feeds.json")

tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT

# The default locale's snapshot names the event's locales and edition. It is asked by the event's
# id (`event=`), or by slug for one named by hand; the id it carries names the event from then on.
if printf '%s' "$event" | grep -Eqi '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'; then
  named="event=$(urlenc "$event")"
else
  named="slug=$(urlenc "$event")"
fi
pointer=$(get "snapshots/current?$named&surface=app&caps=$(urlenc "$caps")")
get "snapshots/$(echo "$pointer" | jq -r .name)" > "$tmp/default.json"
event_id=$(jq -r .event.id "$tmp/default.json")
default_locale=$(jq -r .event.defaultLocale "$tmp/default.json")
locales=$(jq -r '.event.enabledLocales[]' "$tmp/default.json")

# One feed of $locale, from the start, as one full response: $tmp/$locale/<feed>.json.
bundle_feed() {
  feed=$1
  file="$tmp/$locale/$(echo "$feed" | tr ':' '-').json"
  if [ -z "$edition" ]; then
    # No edition yet: an empty feed, so the app shows its empty state.
    jq -n --argjson proto "$proto" --arg c "$feed" '{proto: $proto, collection: $c, cursor: "0", epoch: 0, full: true, more: false, upserts: [], tombstones: []}' \
      > "$file"
    return
  fi
  case $feed in
    collection:*) path="feeds/collections/${feed#collection:}" ;;
    *) path="feeds/$feed" ;;
  esac
  # Page through the feed while a page says `more`, then merge the pages: records in order, the
  # last page's cursor and epoch; the first page reads from the start, so the merged response is
  # a full one, with nothing more after it.
  since=""
  page=0
  while :; do
    page=$((page + 1))
    query="edition=$(urlenc "$edition")&locale=$(urlenc "$locale")&limit=$limit"
    [ -n "$since" ] && query="$query&since=$(urlenc "$since")"
    get "$path?$query" > "$tmp/$locale/page-$page.json"
    since=$(jq -r .cursor "$tmp/$locale/page-$page.json")
    [ "$(jq -r .more "$tmp/$locale/page-$page.json")" = true ] || break
  done
  jq -s '{proto: .[-1].proto, collection: .[-1].collection, cursor: .[-1].cursor,
          epoch: .[-1].epoch, full: .[0].full, more: false,
          upserts: (map(.upserts) | add), tombstones: (map(.tombstones) | add)}' \
    $(i=1; while [ $i -le $page ]; do printf '%s ' "$tmp/$locale/page-$i.json"; i=$((i + 1)); done) \
    > "$file"
  rm "$tmp/$locale"/page-*.json
}

for locale in $locales; do
  mkdir -p "$tmp/$locale"
  pointer=$(get "snapshots/current?event=$(urlenc "$event_id")&locale=$(urlenc "$locale")&surface=app&caps=$(urlenc "$caps")")
  name=$(echo "$pointer" | jq -r .name)
  get "snapshots/$name" > "$tmp/$locale/snapshot.json"
  if [ "$(shasum -a 256 "$tmp/$locale/snapshot.json" | cut -d' ' -f1)" != "$name" ]; then
    echo "bundle-content: snapshot $name does not match its name" >&2
    exit 1
  fi
  edition=$(jq -r '.event.editionId // empty' "$tmp/$locale/snapshot.json")
  custom=$(jq -r '[.. | objects | select(.source? == "custom" and (.collection? | type) == "string")
    | "collection:" + .collection] | unique | .[]' "$tmp/$locale/snapshot.json")
  # map-features is among the bundled feeds: once it is read, the custom collections its features
  # stand for (`target.entity`, as the store's map_target_feeds and the server's freeze read it)
  # are fetched too, so the map's features draw on a fresh install offline.
  for feed in $bundled $custom; do
    bundle_feed "$feed"
  done
  targets=$(jq -r '[.upserts[] | .target.entity? // empty | select(type == "string")
    | select(startswith("collection:") and length > 11)] | unique | .[]' "$tmp/$locale/map-features.json")
  for feed in $targets; do
    [ -f "$tmp/$locale/$(echo "$feed" | tr ':' '-').json" ] || bundle_feed "$feed"
  done
  echo "bundle-content: $locale snapshot $name, $(jq '.upserts | length' "$tmp/$locale/sessions.json") sessions" >&2
done

feeds=$(for locale in $locales; do ls "$tmp/$locale"; done | grep -v '^snapshot.json$' | sed 's/[.]json$//; s/^collection-/collection:/' | LC_ALL=C sort -u)

# The maps' app styles and the files they name (CONTRACT.md, "The map"), so the maps draw offline
# from the first launch. A file below `odeon://map-tiles/` or `odeon://media/` is fetched from the
# API at the same path; one whose path is not a plain relative path is not a file (the core's
# `is_file_path`) and is left out.
styles=$(for locale in $locales; do
  if [ -f "$tmp/$locale/maps.json" ]; then
    jq -r '.upserts[] | .styles.app // empty' "$tmp/$locale/maps.json"
  fi
done | LC_ALL=C sort -u)
for name in $styles; do
  mkdir -p "$tmp/map-styles"
  get "map-styles/$name" > "$tmp/map-styles/$name.json"
  if [ "$(shasum -a 256 "$tmp/map-styles/$name.json" | cut -d' ' -f1)" != "$name" ]; then
    echo "bundle-content: map style $name does not match its name" >&2
    exit 1
  fi
done
urls="$tmp/map-urls"
for name in $styles; do
  jq -r '[(.sprite | if type == "array" then .[].url? else . end), .glyphs,
      (.sources // {} | .[] | (.url, (.tiles // [])[], (.urls // [])[]))]
    | .[] | strings | sub("^pmtiles://"; "")
    | select(startswith("odeon://map-tiles/") or startswith("odeon://media/"))' \
    "$tmp/map-styles/$name.json"
done | LC_ALL=C sort -u > "$urls"
while read -r url; do
  case $url in
    odeon://map-tiles/*) rest=${url#odeon://map-tiles/}; dir=map-tiles; remote=map-tiles ;;
    *) rest=${url#odeon://media/}; dir=media; remote=media-files ;;
  esac
  case "/$rest/" in
    *//* | */./* | */../* | *[?#\\]*) echo "bundle-content: skipping $url" >&2; continue ;;
  esac
  mkdir -p "$(dirname "$tmp/$dir/$rest")"
  curl -fsS -H "$header" -o "$tmp/$dir/$rest" "$api/v1/$remote/$rest"
done < "$urls"
rm "$urls"
map_styles=$styles

# The openodeon release this is built from and where its source is, as the server's
# `buildSource`: the tag of a release, the commit while unreleased (0.0.0), else the repository.
repository=https://github.com/openodeon/openodeon
release=$(jq -r .version "$root/package.json")
source_url=$repository/tree/v$release
if [ "$release" = 0.0.0 ]; then
  source_url=$repository
  commit=$(git -C "$root" rev-parse HEAD 2>/dev/null || true)
  if printf '%s' "$commit" | grep -Eq '^[0-9a-f]{40}$'; then
    release=$(printf '%s' "$commit" | cut -c1-12)
    source_url=$repository/tree/$commit
  fi
fi
source_url=${ODEON_SOURCE_URL:-$source_url}

jq -n --arg api "$api" --arg event "$event_id" --arg def "$default_locale" --arg feeds "$feeds" \
  --arg styles "$map_styles" --arg release "$release" --arg source "$source_url" --args \
  '{apiUrl: $api, event: $event, defaultLocale: $def, locales: $ARGS.positional, feeds: ($feeds | split("\n"))}
    + (if $styles == "" then {} else {mapStyles: ($styles | split("\n"))} end)
    + {source: {release: $release, url: $source}}' $locales \
  > "$tmp/manifest.json"
rm "$tmp/default.json"

rm -rf "$out"
mkdir -p "$out"
cp -R "$tmp/." "$out/"
echo "bundle-content: wrote $out" >&2
