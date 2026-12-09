//! Node.js binding of the openodeon core. Structured data crosses as JSON strings, locale
//! tags and capability lists as native strings and arrays. Errors throw.

use napi::Result;
use napi_derive::napi;
use openodeon_core::json as core;
use openodeon_sync::collection::Collection as SyncCollection;
use openodeon_sync::json as sync;

fn js(e: openodeon_core::Error) -> napi::Error {
    napi::Error::from_reason(e.to_string())
}

/// Resolve a DataQuery. `items` is a JSON array, `context` is `{ now, timeZone, dayStartsAt? }`.
/// Returns the matching items as a JSON array.
#[napi]
pub fn resolve_query(query: String, items: String, context: String) -> Result<String> {
    core::resolve_query(&query, &items, &context).map_err(js)
}

/// The locale fallback chain for `requested`, ending with `defaultLocale`.
#[napi]
pub fn locale_chain(requested: String, default_locale: String) -> Vec<String> {
    core::locale_chain(&requested, &default_locale)
}

/// The first non-empty value of a `{locale: value}` JSON map along `chain`, or null.
#[napi]
pub fn pick(map: String, chain: Vec<String>) -> Result<Option<String>> {
    core::pick(&map, &chain).map_err(js)
}

/// Flatten the translatable `fields` of each item in a JSON array along `chain`.
#[napi]
pub fn flatten(items: String, fields: Vec<String>, chain: Vec<String>) -> Result<String> {
    core::flatten(&items, &fields, &chain).map_err(js)
}

/// Flatten the translatable values of a JSON value at `paths` (`title`, `link.label`,
/// `items.*.caption`, `*` being every element of a list) along `chain`.
#[napi]
pub fn flatten_paths(value: String, paths: Vec<String>, chain: Vec<String>) -> Result<String> {
    core::flatten_paths(&value, &paths, &chain).map_err(js)
}

/// Flatten the translatable props of every block in the `pages` and `screens` of a JSON layout
/// along `chain`. `paths` is a JSON object of block type to the paths of its props.
#[napi]
pub fn flatten_blocks(layout: String, paths: String, chain: Vec<String>) -> Result<String> {
    core::flatten_blocks(&layout, &paths, &chain).map_err(js)
}

/// The moment of an event at `now` (an RFC 3339 instant). `event` is a JSON object
/// `{ kind, timeZone, dayStartsAt?, startsOn?, endsOn? }`. Returns
/// `{ moment, windowStart?, windowEnd?, nextTransition? }` as JSON.
#[napi]
pub fn moment(event: String, now: String) -> Result<String> {
    core::moment(&event, &now).map_err(js)
}

/// Which promo each slot of one page shows. `items` is the `promos` feed's items (JSON array),
/// `slots` the page's requests in reading order (JSON array of `{ slot: "block", promoIds? }`,
/// `{ slot: "lineup" | "schedule" | "places" | "search" | "favorites", rows }` or
/// `{ ..., groups }`, `{ slot: "participant" | "session" | "place" | "activity", targetId }`, or
/// `{ slot: "more" }`), `now` an RFC 3339 instant, `seed` a fresh random whole number per render. Returns `{ slots: [[{ before, promoId }]],
/// nextChange? }` as JSON. The rules and the seed are documented in `openodeon_core::promo`.
#[napi]
pub fn draw_promos(items: String, slots: String, now: String, seed: u32) -> Result<String> {
    core::draw_promos(&items, &slots, &now, seed).map_err(js)
}

/// Sign a ticket and write its secret, for the server that issues tickets. `privateKey` is the
/// edition key's 32-byte Ed25519 private key in unpadded base64url (a JWK's `d`), `editionId`
/// the edition's uuid, `ticket` a JSON object `{ kid, test?, seed, typeShortId, scope }`, with
/// `seed` 12 random bytes in base64url and `scope` one of
/// `{ kind: "edition", validFrom, validUntil }` (seconds since the epoch),
/// `{ kind: "days", editionDayOffset, dayMask }` or `{ kind: "session", sessionShortId }`.
/// Returns the Base45 secret. See `openodeon_core::ticket`.
#[napi]
pub fn encode_ticket_secret(
    private_key: String,
    edition_id: String,
    ticket: String,
) -> Result<String> {
    core::encode_ticket_secret(&private_key, &edition_id, &ticket).map_err(js)
}

/// The signed fields of a secret as JSON, in `encodeTicketSecret`'s `ticket` shape. Throws for a
/// string that is not a secret; says nothing about the signature.
#[napi]
pub fn parse_ticket_secret(secret: String) -> Result<String> {
    core::parse_ticket_secret(&secret).map_err(js)
}

/// Whether the edition's key named by the secret's `kid` signed it for `editionId`. `keys` is a
/// JSON array of `{ kid, publicKey }`. False for a string that is not a secret.
#[napi]
pub fn verify_ticket_secret(secret: String, edition_id: String, keys: String) -> Result<bool> {
    core::verify_ticket_secret(&secret, &edition_id, &keys).map_err(js)
}

/// The public key (base64url) of an edition's private key.
#[napi]
pub fn ticket_public_key(private_key: String) -> Result<String> {
    core::ticket_public_key(&private_key).map_err(js)
}

/// What one scan answers on one check-in list. `input` is the JSON object
/// `{ secret, now, edition, keys, list, ticket?, scans?, revoked?, types }` documented in
/// `openodeon_core::json::decide_check_in`. Returns `{ outcome, seed?, typeShortId?, firstScan?,
/// scanCount? }` as JSON.
#[napi]
pub fn decide_check_in(input: String) -> Result<String> {
    core::decide_check_in(&input).map_err(js)
}

/// Adapt a JSON layout to a capability set. Returns `{ layout, report }` as JSON.
#[napi]
pub fn compile_layout(
    layout: String,
    capabilities: Vec<String>,
    fallbacks: String,
) -> Result<String> {
    core::compile_layout(&layout, &capabilities, &fallbacks).map_err(js)
}

/// Apply a feed response to a sync state (empty string for a fresh state). Returns the new state.
#[napi]
pub fn apply_feed(state: String, response: String) -> Result<String> {
    sync::apply_feed(&state, &response).map_err(js)
}

/// Merge two JSON arrays of favorites, last writer wins.
#[napi]
pub fn merge_favorites(a: String, b: String) -> Result<String> {
    sync::merge_favorites(&a, &b).map_err(js)
}

/// `presentCollectionItem(jsonSchema, item)`: what renderers show of a custom item, as
/// JSON `{ title, subtitle?, imageId?, text?, link?, fields }`. `jsonSchema` is the collection's
/// schema, `item` the item as its feed serves it.
#[napi]
pub fn present_collection_item(json_schema: String, item: String) -> Result<String> {
    core::present_collection_item(&json_schema, &item).map_err(js)
}

/// `presentActivityFields(jsonSchema, data)`: the fields of an activity, as JSON
/// `[{ name, label, value }]`. `jsonSchema` is its type's schema (`null` without a type or a
/// schema, which gives none), `data` the activity's `data` as its feed serves it (`null` when
/// absent).
#[napi]
pub fn present_activity_fields(json_schema: String, data: String) -> Result<String> {
    core::present_activity_fields(&json_schema, &data).map_err(js)
}

/// `mapFeatureCollection(input)`: `input` is
/// `{ map?, features?, places?, tags?, collections?, collectionSchemas? }` (feed items, and the
/// collections' JSON Schemas by feed name). Returns the GeoJSON of a map style's `features` source, as `JSON.stringify`
/// writes `@openodeon/map-style`'s.
#[napi]
pub fn map_feature_collection(input: String) -> Result<String> {
    core::map_feature_collection(&input).map_err(js)
}

/// `mapMediaIcons(collection)`: the media ids of the uploaded icons a collection draws, sorted.
#[napi]
pub fn map_media_icons(collection: String) -> Result<Vec<String>> {
    core::map_media_icons(&collection).map_err(js)
}

/// `ringLabelPoint(ring)`: `ring` is a JSON array of `[longitude, latitude]`, closed. Returns the
/// area's label point as JSON `[longitude, latitude]`.
#[napi]
pub fn ring_label_point(ring: String) -> Result<String> {
    core::ring_label_point(&ring).map_err(js)
}

/// `mapSelectionFilters(selectedId)`: a JSON object of layer id to filter.
#[napi]
pub fn map_selection_filters(selected_id: Option<String>) -> String {
    core::map_selection_filters(selected_id.as_deref())
}

/// `mapMaxBounds(map)`: `[[west, south], [east, north]]` as JSON, or `null`.
#[napi]
pub fn map_max_bounds(map: String) -> Result<String> {
    core::map_max_bounds(&map).map_err(js)
}

/// `mapOpeningView(map, collection)`: `{ bounds, padding, maxZoom, bearing, pitch }` as JSON,
/// or `null`.
#[napi]
pub fn map_opening_view(map: String, collection: String) -> Result<String> {
    core::map_opening_view(&map, &collection).map_err(js)
}

/// `mapAppStyle(style, locations)`: the `app` style with its `odeon://` URLs rewritten, online
/// without `files`, offline with it.
#[napi]
pub fn map_app_style(
    style: String,
    assets: String,
    api_base: String,
    files: Option<String>,
) -> Result<String> {
    core::map_app_style(&style, &assets, &api_base, files.as_deref()).map_err(js)
}

/// `mapAppStyleFiles(style, apiBase)`: the files the `app` style needs offline, as JSON
/// `[{ path, url }]`.
#[napi]
pub fn map_app_style_files(style: String, api_base: String) -> Result<String> {
    core::map_app_style_files(&style, &api_base).map_err(js)
}

/// One synced collection held parsed in Rust, for resolving many queries over the same items
/// without sending them on every call. Same results as `applyFeed` and `resolveQuery`; items
/// are in ascending id order (see `openodeon_sync::collection`).
#[napi]
pub struct Collection {
    inner: SyncCollection,
}

#[napi]
impl Collection {
    /// An empty collection, as on a fresh install.
    #[napi(constructor)]
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        Collection {
            inner: Default::default(),
        }
    }

    /// Load a state returned by `applyFeed` or `stateJson` (empty string for a fresh state).
    #[napi(factory)]
    pub fn from_state(json: String) -> Result<Self> {
        let inner = SyncCollection::from_state_json(&json).map_err(js)?;
        Ok(Collection { inner })
    }

    /// Merge a feed response, as `applyFeed` does. Returns the cursor after the merge.
    #[napi]
    pub fn apply_feed(&mut self, response: String) -> Result<String> {
        self.inner.apply_feed(&response).map_err(js)
    }

    /// `resolveQuery` over the live items, when the query's source is this handle's feed; an
    /// empty array otherwise. `context` is `{ now, timeZone, dayStartsAt? }`.
    #[napi]
    pub fn resolve(&self, query: String, context: String) -> Result<String> {
        self.inner.resolve(&query, &context).map_err(js)
    }

    /// The state in `applyFeed`'s format, to persist.
    #[napi]
    pub fn state_json(&self) -> String {
        self.inner.state_json()
    }

    /// Number of live items.
    #[napi(getter)]
    pub fn length(&self) -> u32 {
        self.inner.len() as u32
    }

    /// The feed this handle holds (`sessions`, `collection:<key>`), or null before the first
    /// response.
    #[napi(getter)]
    pub fn name(&self) -> Option<String> {
        self.inner.name().map(str::to_string)
    }

    /// The cursor to send as `since`, or null before the first response.
    #[napi(getter)]
    pub fn cursor(&self) -> Option<String> {
        self.inner.cursor().map(str::to_string)
    }
}
