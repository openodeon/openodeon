//! WebAssembly binding of the openodeon core. Structured data crosses as JSON strings, locale
//! tags and capability lists as native strings and arrays. Errors throw.
//!
//! The map functions of the core (`map_feature_collection` and the rest) are not exported here:
//! browsers run `@openodeon/map-style`, which they port, and exporting them costs about 38 KB of
//! the module's 300 KB gzipped budget (JavaScript number formatting pulls in float formatting).
//! `present_collection_item` and `present_activity_fields` are not exported either: browsers run
//! the TypeScript `presentCollectionItem` and `presentActivityFields`.

use openodeon_core::json as core;
use openodeon_sync::collection::Collection as SyncCollection;
use openodeon_sync::json as sync;
use wasm_bindgen::prelude::*;

fn js(e: openodeon_core::Error) -> JsError {
    JsError::new(&e.to_string())
}

/// Resolve a DataQuery. `items` is a JSON array, `context` is `{ now, timeZone, dayStartsAt? }`.
/// Returns the matching items as a JSON array.
#[wasm_bindgen(js_name = resolveQuery)]
pub fn resolve_query(query: &str, items: &str, context: &str) -> Result<String, JsError> {
    core::resolve_query(query, items, context).map_err(js)
}

/// The locale fallback chain for `requested`, ending with `defaultLocale`.
#[wasm_bindgen(js_name = localeChain)]
pub fn locale_chain(requested: &str, default_locale: &str) -> Vec<String> {
    core::locale_chain(requested, default_locale)
}

/// The first non-empty value of a `{locale: value}` JSON map along `chain`, or undefined.
#[wasm_bindgen]
pub fn pick(map: &str, chain: Vec<String>) -> Result<Option<String>, JsError> {
    core::pick(map, &chain).map_err(js)
}

/// Flatten the translatable `fields` of each item in a JSON array along `chain`.
#[wasm_bindgen]
pub fn flatten(items: &str, fields: Vec<String>, chain: Vec<String>) -> Result<String, JsError> {
    core::flatten(items, &fields, &chain).map_err(js)
}

/// Flatten the translatable values of a JSON value at `paths` (`title`, `link.label`,
/// `items.*.caption`, `*` being every element of a list) along `chain`.
#[wasm_bindgen(js_name = flattenPaths)]
pub fn flatten_paths(
    value: &str,
    paths: Vec<String>,
    chain: Vec<String>,
) -> Result<String, JsError> {
    core::flatten_paths(value, &paths, &chain).map_err(js)
}

/// Flatten the translatable props of every block in the `pages` and `screens` of a JSON layout
/// along `chain`. `paths` is a JSON object of block type to the paths of its props.
#[wasm_bindgen(js_name = flattenBlocks)]
pub fn flatten_blocks(layout: &str, paths: &str, chain: Vec<String>) -> Result<String, JsError> {
    core::flatten_blocks(layout, paths, &chain).map_err(js)
}

/// The moment of an event at `now` (an RFC 3339 instant). `event` is a JSON object
/// `{ kind, timeZone, dayStartsAt?, startsOn?, endsOn? }`. Returns
/// `{ moment, windowStart?, windowEnd?, nextTransition? }` as JSON.
#[wasm_bindgen]
pub fn moment(event: &str, now: &str) -> Result<String, JsError> {
    core::moment(event, now).map_err(js)
}

/// Which promo each slot of one page or screen shows. `items` is the `promos` feed's items (JSON
/// array), `slots` the requests in reading order (JSON array of `{ slot: "block", promoIds? }`,
/// `{ slot: "lineup" | "schedule" | "places" | "search" | "favorites", rows }` or
/// `{ ..., groups }`, `{ slot: "participant" | "session" | "place" | "activity", targetId }`, or
/// `{ slot: "more" }`), `now` an RFC 3339 instant, `seed`
/// a whole number from 0 to 2^32 - 1 the caller keeps for as long as the promos should stay.
/// Returns `{ slots: [[{ before, promoId }]], nextChange? }` as JSON. The rules and the seed are
/// documented in `openodeon_core::promo`.
#[wasm_bindgen(js_name = drawPromos)]
pub fn draw_promos(items: &str, slots: &str, now: &str, seed: u32) -> Result<String, JsError> {
    core::draw_promos(items, slots, now, seed).map_err(js)
}

/// Adapt a JSON layout to a capability set. Returns `{ layout, report }` as JSON.
#[wasm_bindgen(js_name = compileLayout)]
pub fn compile_layout(
    layout: &str,
    capabilities: Vec<String>,
    fallbacks: &str,
) -> Result<String, JsError> {
    core::compile_layout(layout, &capabilities, fallbacks).map_err(js)
}

/// Apply a feed response to a sync state (empty string for a fresh state). Returns the new state.
#[wasm_bindgen(js_name = applyFeed)]
pub fn apply_feed(state: &str, response: &str) -> Result<String, JsError> {
    sync::apply_feed(state, response).map_err(js)
}

/// Merge two JSON arrays of favorites, last writer wins.
#[wasm_bindgen(js_name = mergeFavorites)]
pub fn merge_favorites(a: &str, b: &str) -> Result<String, JsError> {
    sync::merge_favorites(a, b).map_err(js)
}

/// One synced collection held parsed in Rust, for resolving many queries over the same items
/// without sending them on every call. Same results as `applyFeed` and `resolveQuery`; items
/// are in ascending id order (see `openodeon_sync::collection`).
///
/// The collection lives in wasm memory. Call `free()` (or declare it with `using`) when done
/// with it. One garbage-collected without that is released later by the glue's
/// `FinalizationRegistry`, which wasm-bindgen emits by default, with no timing guarantee.
#[wasm_bindgen]
pub struct Collection {
    inner: SyncCollection,
}

#[wasm_bindgen]
impl Collection {
    /// An empty collection, as on a fresh install.
    #[wasm_bindgen(constructor)]
    #[allow(clippy::new_without_default)]
    pub fn new() -> Collection {
        Collection {
            inner: SyncCollection::new(),
        }
    }

    /// Load a state returned by `applyFeed` or `stateJson` (empty string for a fresh state).
    #[wasm_bindgen(js_name = fromState)]
    pub fn from_state(json: &str) -> Result<Collection, JsError> {
        let inner = SyncCollection::from_state_json(json).map_err(js)?;
        Ok(Collection { inner })
    }

    /// Merge a feed response, as `applyFeed` does. Returns the cursor after the merge.
    #[wasm_bindgen(js_name = applyFeed)]
    pub fn apply_feed(&mut self, response: &str) -> Result<String, JsError> {
        self.inner.apply_feed(response).map_err(js)
    }

    /// `resolveQuery` over the live items, when the query's source is this handle's feed; an
    /// empty array otherwise. `context` is `{ now, timeZone, dayStartsAt? }`.
    pub fn resolve(&self, query: &str, context: &str) -> Result<String, JsError> {
        self.inner.resolve(query, context).map_err(js)
    }

    /// The state in `applyFeed`'s format, to persist.
    #[wasm_bindgen(js_name = stateJson)]
    pub fn state_json(&self) -> String {
        self.inner.state_json()
    }

    /// Number of live items.
    #[wasm_bindgen(getter)]
    pub fn length(&self) -> u32 {
        self.inner.len() as u32
    }

    /// The feed this handle holds (`sessions`, `collection:<key>`), or undefined before the
    /// first response.
    #[wasm_bindgen(getter)]
    pub fn name(&self) -> Option<String> {
        self.inner.name().map(str::to_string)
    }

    /// The cursor to send as `since`, or undefined before the first response.
    #[wasm_bindgen(getter)]
    pub fn cursor(&self) -> Option<String> {
        self.inner.cursor().map(str::to_string)
    }
}
