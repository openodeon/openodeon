//! Swift and Kotlin binding (UniFFI) of the openodeon core. Structured data crosses as JSON
//! strings, locale tags and capability lists as native strings and lists. Errors
//! become a thrown `CoreError`; the offline store (`Store`, in `store.rs`) throws `StoreError`.
//! The map's functions and records are in `map.rs`, custom collection items and activity fields
//! in `collection.rs`, the apps' sync and live-channel policy in `policy.rs`, which promo each
//! slot shows in `promo.rs`, ticket secrets and the check-in decision in `ticket.rs`, and openodeon
//! Scan's check-in engine (`ScanEngine`, throwing `ScanError`) in `checkin.rs`, a day's timetable
//! in `timetable.rs`, visitor filters in `filters.rs`, and contrast and a palette's foregrounds
//! in `theme.rs`, where an address that opens the app leads in `app_link.rs`, and the logo of a link's site in
//! `link_logo.rs`.

use openodeon_core::json as core;
use openodeon_sync::json as sync;

mod app_link;
mod checkin;
mod collection;
mod filters;
mod link_logo;
mod map;
mod policy;
mod promo;
mod store;
mod theme;
mod ticket;
mod timetable;

uniffi::setup_scaffolding!();

/// Thrown for input that cannot be used. The message says what is wrong.
#[derive(Debug, uniffi::Error)]
#[uniffi(flat_error)]
pub enum CoreError {
    InvalidJson(String),
    InvalidContext(String),
    InvalidInput(String),
}

impl std::fmt::Display for CoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let (CoreError::InvalidJson(m) | CoreError::InvalidContext(m) | CoreError::InvalidInput(m)) =
            self;
        f.write_str(m)
    }
}

impl std::error::Error for CoreError {}

impl From<openodeon_core::Error> for CoreError {
    fn from(e: openodeon_core::Error) -> Self {
        use openodeon_core::Error as E;
        let message = e.to_string();
        match e {
            E::InvalidJson(_) => CoreError::InvalidJson(message),
            E::InvalidContext(_) => CoreError::InvalidContext(message),
            E::InvalidInput(_) => CoreError::InvalidInput(message),
        }
    }
}

type Result<T> = std::result::Result<T, CoreError>;

/// Resolve a DataQuery. `items` is a JSON array, `context` is `{ now, timeZone, dayStartsAt? }`.
/// Returns the matching items as a JSON array.
#[uniffi::export]
pub fn resolve_query(query: String, items: String, context: String) -> Result<String> {
    Ok(core::resolve_query(&query, &items, &context)?)
}

/// The locale fallback chain for `requested`, ending with `default_locale`.
#[uniffi::export]
pub fn locale_chain(requested: String, default_locale: String) -> Vec<String> {
    core::locale_chain(&requested, &default_locale)
}

/// The first non-empty value of a `{locale: value}` JSON map along `chain`, or nil.
#[uniffi::export]
pub fn pick(map: String, chain: Vec<String>) -> Result<Option<String>> {
    Ok(core::pick(&map, &chain)?)
}

/// Flatten the translatable `fields` of each item in a JSON array along `chain`.
#[uniffi::export]
pub fn flatten(items: String, fields: Vec<String>, chain: Vec<String>) -> Result<String> {
    Ok(core::flatten(&items, &fields, &chain)?)
}

/// Flatten the translatable values of a JSON value at `paths` (`title`, `link.label`,
/// `items.*.caption`, `*` being every element of a list) along `chain`.
#[uniffi::export]
pub fn flatten_paths(value: String, paths: Vec<String>, chain: Vec<String>) -> Result<String> {
    Ok(core::flatten_paths(&value, &paths, &chain)?)
}

/// Flatten the translatable props of every block in the `pages` and `screens` of a JSON layout
/// along `chain`. `paths` is a JSON object of block type to the paths of its props.
#[uniffi::export]
pub fn flatten_blocks(layout: String, paths: String, chain: Vec<String>) -> Result<String> {
    Ok(core::flatten_blocks(&layout, &paths, &chain)?)
}

/// The moment of an event at `now` (an RFC 3339 instant). `event` is a JSON object
/// `{ kind, timeZone, dayStartsAt?, startsOn?, endsOn? }`. Returns
/// `{ moment, windowStart?, windowEnd?, nextTransition? }` as JSON.
#[uniffi::export]
pub fn moment(event: String, now: String) -> Result<String> {
    Ok(core::moment(&event, &now)?)
}

/// The festival day (`YYYY-MM-DD`) of an instant in milliseconds since the epoch, for an
/// edition in the IANA zone `time_zone` whose days start at `day_starts_at` (local `HH:MM`).
#[uniffi::export]
pub fn festival_day(at_ms: i64, time_zone: String, day_starts_at: String) -> Result<String> {
    Ok(core::festival_day(at_ms, &time_zone, &day_starts_at)?)
}

/// Adapt a JSON layout to a capability set. Returns `{ layout, report }` as JSON.
#[uniffi::export]
pub fn compile_layout(
    layout: String,
    capabilities: Vec<String>,
    fallbacks: String,
) -> Result<String> {
    Ok(core::compile_layout(&layout, &capabilities, &fallbacks)?)
}

/// Apply a feed response to a sync state (empty string for a fresh state). Returns the new state.
#[uniffi::export]
pub fn apply_feed(state: String, response: String) -> Result<String> {
    Ok(sync::apply_feed(&state, &response)?)
}

/// Merge two JSON arrays of favorites, last writer wins.
#[uniffi::export]
pub fn merge_favorites(a: String, b: String) -> Result<String> {
    Ok(sync::merge_favorites(&a, &b)?)
}
