//! JSON-string entry points shared by the three bindings.
//!
//! Every binding passes structured data (items, queries, layouts) as JSON strings and simple
//! arguments (locale tags, capability lists) as native strings and string lists, then calls
//! these functions. Parsing lives here once, so the three bindings share one code path and give
//! the same results. The cost is one serialize and one parse on each call across the boundary.

use std::collections::HashSet;

use serde_json::Value;

use crate::Error;
use crate::collection;
use crate::compile::{self, Fallbacks};
use crate::locale::{self, BlockPaths};
use crate::map::{self, app_style};
use crate::moment::{self, MomentEvent};
use crate::promo::{self, Request};
use crate::query::{self, DataQuery, ResolveContext};
use crate::time;

mod ticket;

/// Parse a JSON string.
pub fn parse(s: &str) -> Result<Value, Error> {
    serde_json::from_str(s).map_err(|e| Error::InvalidJson(e.to_string()))
}

/// Serialize a value. Serializing a `serde_json::Value` or a plain struct cannot fail.
pub fn to_string<T: serde::Serialize>(v: &T) -> String {
    serde_json::to_string(v).unwrap_or_default()
}

fn array(v: Value, what: &str) -> Result<Vec<Value>, Error> {
    match v {
        Value::Array(a) => Ok(a),
        _ => Err(Error::InvalidJson(format!("{what} must be a JSON array"))),
    }
}

/// `resolveQuery(query, items, context)`: items is a JSON array, context is
/// `{ now, timeZone, dayStartsAt? }` (absent `dayStartsAt` means `00:00`). Returns the matching
/// items as a JSON array.
pub fn resolve_query(query: &str, items: &str, context: &str) -> Result<String, Error> {
    let q = DataQuery::from_json(&parse(query)?);
    let items = array(parse(items)?, "items")?;
    let ctx = ResolveContext::from_json(&parse(context)?)?;
    Ok(to_string(&query::resolve(&q, &items, &ctx)))
}

/// `localeChain(requested, defaultLocale)`.
pub fn locale_chain(requested: &str, default_locale: &str) -> Vec<String> {
    locale::chain(requested, default_locale)
}

/// `pick(map, chain)`: map is a JSON object of locale to string.
pub fn pick(map: &str, chain: &[String]) -> Result<Option<String>, Error> {
    match parse(map)? {
        Value::Object(m) => Ok(locale::pick(&m, chain).map(str::to_string)),
        _ => Err(Error::InvalidJson("map must be a JSON object".into())),
    }
}

/// `flatten(items, fields, chain)`: items is a JSON array; returns the flattened array.
pub fn flatten(items: &str, fields: &[String], chain: &[String]) -> Result<String, Error> {
    let items = array(parse(items)?, "items")?;
    let out: Vec<Value> = items
        .iter()
        .map(|i| locale::flatten(i, fields, chain))
        .collect();
    Ok(to_string(&out))
}

/// `flattenPaths(value, paths, chain)`: value is any JSON value, usually an object (a site
/// document, a block's props); paths are dot-separated, `*` standing for every element of a
/// list (`title`, `footer.text`, `navigation.*.link.label`). Returns the value with the
/// `{locale: value}` map at each path replaced by the picked value, or removed when no locale
/// of the chain holds one.
pub fn flatten_paths(value: &str, paths: &[String], chain: &[String]) -> Result<String, Error> {
    let mut value = parse(value)?;
    locale::flatten_paths(&mut value, paths, chain);
    Ok(to_string(&value))
}

/// `flattenBlocks(layout, paths, chain)`: layout is a JSON object with `pages` and/or
/// `screens`; paths is a JSON object of block type to the translatable paths of its props
/// (`{ "image@1": ["heading", "items.*.caption"] }`). Returns the layout with every such prop
/// flattened, in blocks and their `children`. Blocks of a type not in `paths` are untouched.
pub fn flatten_blocks(layout: &str, paths: &str, chain: &[String]) -> Result<String, Error> {
    let mut layout = parse(layout)?;
    let paths: BlockPaths =
        serde_json::from_str(paths).map_err(|e| Error::InvalidJson(format!("paths: {e}")))?;
    locale::flatten_blocks(&mut layout, &paths, chain);
    Ok(to_string(&layout))
}

/// `moment(event, now)`: event is a JSON object
/// `{ perpetual, timeZone, dayStartsAt?, startsOn?, endsOn? }` (a snapshot's `event`; other keys are
/// ignored), now is an RFC 3339 instant. Returns `{ moment, windowStart?, windowEnd?,
/// nextTransition? }` with `moment` one of `before`, `during`, `after` (a dated edition) or
/// `open` (a venue) and the instants in RFC 3339, UTC. A missing `perpetual`, an unknown `timeZone`,
/// an invalid `dayStartsAt` or an unparseable `now` is an error.
pub fn moment(event: &str, now: &str) -> Result<String, Error> {
    let event = MomentEvent::from_json(&parse(event)?)?;
    let now = time::parse_instant(now)
        .ok_or_else(|| Error::InvalidContext("`now` must be an RFC 3339 instant".into()))?;
    Ok(to_string(&moment::moment(&event, now)))
}

/// `festivalDay(atMs, timeZone, dayStartsAt)`: the festival day (`YYYY-MM-DD`) of an
/// instant in milliseconds since the epoch, for an edition in the IANA zone `time_zone` whose days
/// start at the local `HH:MM` `day_starts_at`. An unknown zone or an invalid `day_starts_at` is
/// an error.
pub fn festival_day(at_ms: i64, time_zone: &str, day_starts_at: &str) -> Result<String, Error> {
    let at = time::from_epoch_ms(at_ms)
        .ok_or_else(|| Error::InvalidInput("instant out of range".into()))?;
    let tz = time::time_zone(time_zone)
        .ok_or_else(|| Error::InvalidContext(format!("unknown time zone `{time_zone}`")))?;
    let start = time::parse_local_time(day_starts_at).ok_or_else(|| {
        Error::InvalidContext("`dayStartsAt` must be a local time `HH:MM`".into())
    })?;
    Ok(time::festival_day(at, &tz, start).to_string())
}

/// `drawPromos(items, slots, now, seed)`: which promo each slot of one page or screen shows (see
/// [`crate::promo`]). `items` is a JSON array of the `promos` feed's items; `slots` a JSON array
/// of requests in reading order, each `{ slot: "block", promoIds? }`,
/// `{ slot: "lineup" | "schedule" | "places" | "search" | "favorites", rows }` or
/// `{ ..., groups }`, `{ slot: "participant" | "session" | "place" | "activity", targetId }`, or
/// `{ slot: "more" }`; `now` an RFC 3339 instant; `seed`
/// the caller's. Returns `{ slots: [[{ before, promoId }]], nextChange? }`. A request that cannot
/// be read is an invalid input error, a `now` that is not an instant an invalid context error.
pub fn draw_promos(items: &str, slots: &str, now: &str, seed: u32) -> Result<String, Error> {
    let items = array(parse(items)?, "items")?;
    let requests = array(parse(slots)?, "slots")?
        .iter()
        .map(Request::from_json)
        .collect::<Result<Vec<_>, _>>()?;
    let now = time::parse_instant(now)
        .ok_or_else(|| Error::InvalidContext("`now` must be an RFC 3339 instant".into()))?;
    Ok(to_string(&promo::draw(&items, &requests, now, seed)))
}

/// `compileLayout(layout, capabilities, fallbacks)`: fallbacks is a JSON object of block type
/// to fallback type, `"unwrap"` or `null`. Returns `{ layout, report }`.
pub fn compile_layout(
    layout: &str,
    capabilities: &[String],
    fallbacks: &str,
) -> Result<String, Error> {
    let layout = parse(layout)?;
    let fallbacks: Fallbacks = serde_json::from_str(fallbacks)
        .map_err(|e| Error::InvalidJson(format!("fallbacks: {e}")))?;
    let caps: HashSet<String> = capabilities.iter().cloned().collect();
    let compiled = compile::compile_layout(&layout, &caps, &fallbacks);
    Ok(to_string(&compiled))
}

/// `presentCollectionItem(jsonSchema, item)`: the collection's JSON Schema (any JSON; one that
/// is not an object schema gives no fields) and a custom item as its feed serves it. Returns
/// `{ title, subtitle?, imageId?, text?, link?, fields }`.
pub fn present_collection_item(json_schema: &str, item: &str) -> Result<String, Error> {
    Ok(to_string(&collection::present_item(
        &parse(json_schema)?,
        &parse(item)?,
    )))
}

/// `presentActivityFields(jsonSchema, data)`: an activity type's JSON Schema (any JSON; none, or
/// one that is not an object schema, gives no fields) and an activity's `data` as its feed serves
/// it (any JSON; `null` when the activity has none). Returns the fields as a JSON array of
/// `{ name, label, value }`.
pub fn present_activity_fields(json_schema: &str, data: &str) -> Result<String, Error> {
    Ok(to_string(&collection::present_activity_fields(
        &parse(json_schema)?,
        &parse(data)?,
    )))
}

/// `mapFeatureCollection(input)`: input is
/// `{ map?, features?, places?, tags?, collections?, collectionSchemas? }` (feed items;
/// `collections` and the collections' JSON Schemas by feed name `collection:<key>`). Returns the
/// GeoJSON `FeatureCollection` of the style's `features` source, as `JSON.stringify` writes the
/// TypeScript's. A `color` that is not `#rrggbb`, or a polygon without a ring, is an error.
pub fn map_feature_collection(input: &str) -> Result<String, Error> {
    let input = parse(input)?;
    Ok(map::map_features(&map::MapInput::from_json(&input))?.collection)
}

/// `mapMediaIcons(collection)`: the media ids of the uploaded icons a collection draws, sorted.
pub fn map_media_icons(collection: &str) -> Result<Vec<String>, Error> {
    Ok(map::media_icons(&parse(collection)?))
}

/// `ringLabelPoint(ring)`: ring is a JSON array of `[longitude, latitude]`, closed. Returns
/// `[longitude, latitude]` rounded to 7 decimals. A ring of fewer than two points is an error.
pub fn ring_label_point(ring: &str) -> Result<String, Error> {
    let ring: Vec<map::Position> = match parse(ring)? {
        Value::Array(a) => a
            .iter()
            .map(|p| {
                let at = |i: usize| p.get(i).and_then(Value::as_f64).unwrap_or(f64::NAN);
                [at(0), at(1)]
            })
            .collect(),
        _ => return Err(Error::InvalidJson("ring must be a JSON array".into())),
    };
    let [x, y] = map::ring_label_point(&ring)
        .ok_or_else(|| Error::InvalidInput("a ring has at least two positions".into()))?;
    let mut s = String::from("[");
    map::js::number(x, &mut s);
    s.push(',');
    map::js::number(y, &mut s);
    s.push(']');
    Ok(s)
}

/// `mapSelectionFilters(selectedId)`: a JSON object of layer id to filter.
pub fn map_selection_filters(selected_id: Option<&str>) -> String {
    map::selection_filters_json(selected_id)
}

/// `mapMaxBounds(map)`: map is an `EventMapItem`. Returns `[[west, south], [east, north]]`, or
/// `null` without bounds.
pub fn map_max_bounds(map: &str) -> Result<String, Error> {
    Ok(match map::max_bounds(&parse(map)?) {
        Some(b) => {
            let mut s = String::new();
            let v = serde_json::json!([[b.west, b.south], [b.east, b.north]]);
            map::js::value(&v, &mut s);
            s
        }
        None => "null".into(),
    })
}

/// `mapOpeningView(map, collection)`: map is an `EventMapItem` (or `null`), collection the
/// `features` source drawn. Returns `{ bounds, padding, maxZoom, bearing, pitch }`, or `null`
/// to keep the style's camera.
pub fn map_opening_view(map: &str, collection: &str) -> Result<String, Error> {
    let map = parse(map)?;
    let features = map::feature_bounds(&parse(collection)?);
    let map = (!map.is_null()).then_some(&map);
    Ok(map::opening_view_json(
        map::opening_view(map, features).as_ref(),
    ))
}

/// `mapAppStyle(style, { assets, apiBase, files? })`: the `app` style with its `odeon://`
/// placeholders rewritten (CONTRACT.md, "The map"): online without `files`, from the offline
/// store's files with it.
pub fn map_app_style(
    style: &str,
    assets: &str,
    api_base: &str,
    files: Option<&str>,
) -> Result<String, Error> {
    let at = app_style::Locations {
        assets: assets.into(),
        api_base: api_base.into(),
        files: files.map(str::to_string),
    };
    Ok(to_string(&app_style::rewrite(&parse(style)?, &at)))
}

/// `mapAppStyleFiles(style, apiBase)`: the files the `app` style needs offline, as a JSON array
/// of `{ path, url }` sorted by path.
pub fn map_app_style_files(style: &str, api_base: &str) -> Result<String, Error> {
    let files: Vec<Value> = app_style::files(&parse(style)?, api_base)
        .into_iter()
        .map(|f| serde_json::json!({ "path": f.path, "url": f.url }))
        .collect();
    Ok(to_string(&files))
}

/// `encodeTicketSecret(privateKey, editionId, ticket)`: sign a ticket and write its secret
/// (see [`crate::ticket`]). `privateKey` is the edition key's 32-byte Ed25519 seed in unpadded
/// base64url (a JWK's `d`), `editionId` the edition's uuid, `ticket` a JSON object
/// `{ kid, test?, seed, typeShortId, scope }` with `seed` 12 bytes in base64url and `scope` one
/// of `{ kind: "edition", validFrom, validUntil }` (seconds since the epoch),
/// `{ kind: "days", editionDayOffset, dayMask }` or `{ kind: "session", sessionShortId }`.
pub fn encode_ticket_secret(
    private_key: &str,
    edition_id: &str,
    ticket_json: &str,
) -> Result<String, Error> {
    ticket::encode(private_key, edition_id, ticket_json)
}

/// `parseTicketSecret(secret)`: the signed fields of a secret, in `encodeTicketSecret`'s
/// `ticket` shape with `test` always present. A string that is not a secret is an invalid input
/// error. Says nothing about the signature.
pub fn parse_ticket_secret(secret: &str) -> Result<String, Error> {
    ticket::parse(secret)
}

/// `verifyTicketSecret(secret, editionId, keys)`: whether the key of `keys` (a JSON array of
/// `{ kid, publicKey }`) named by the secret's `kid` signed it for the edition. False for a
/// string that is not a secret.
pub fn verify_ticket_secret(secret: &str, edition_id: &str, keys: &str) -> Result<bool, Error> {
    ticket::verify(secret, edition_id, keys)
}

/// `ticketPublicKey(privateKey)`: the public key (base64url) of a private key.
pub fn ticket_public_key(private_key: &str) -> Result<String, Error> {
    ticket::public_key(private_key)
}

/// `decideCheckIn(input)`: what one scan answers (see [`crate::checkin`]). `input` is
/// `{ secret, now, edition: { id, timeZone, dayStartsAt?, startsOn? }, keys: [{ kid, publicKey }],
/// list: { admits, typeShortIds?, validFrom?, validUntil? }, ticket?: { state, typeShortId,
/// sessionShortId? }, scans?: [{ at, device }], revoked?: [seed], types: [{ shortId, kind }] }`
/// with `admits` one of `{ kind: "edition" }`, `{ kind: "day", day }`,
/// `{ kind: "session", sessionShortId }`, `state` one of `valid`, `cancelled`, `blocked`, and
/// `kind` `admission` or `addon`. Returns `{ outcome, seed?, typeShortId?, firstScan?,
/// scanCount? }`.
pub fn decide_check_in(input: &str) -> Result<String, Error> {
    ticket::decide(input)
}
