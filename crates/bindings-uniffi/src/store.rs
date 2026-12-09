//! The offline store (`openodeon-store`) as a UniFFI object.
//!
//! Every method is synchronous and blocks the calling thread: writes for as long as one SQLite
//! transaction, queries for the resolve over the held handle. Call them off the main thread
//! (a Swift actor or `Task.detached`, Kotlin `Dispatchers.IO`). The object is safe to share
//! across threads: writes are serialized, queries and reads run concurrently with them.
//! Content (snapshots, feed pages) crosses as bytes, queries and items as JSON strings.

use std::sync::Arc;

use openodeon_store as store;

use crate::map::{MapFeatures, MapFile, MapLngLatBounds, MapOpeningView, MapStyleLocations};
use crate::promo::{self, PromoDraw, PromoRequest};

/// Thrown by the store. The message says what is wrong.
#[derive(Debug, uniffi::Error)]
#[uniffi(flat_error)]
pub enum StoreError {
    /// An argument cannot be used: bad JSON, a bad query context, no device id.
    InvalidInput(String),
    /// Well-formed input the store refuses, keeping what it holds: a snapshot whose bytes do
    /// not hash to its name, or for another locale.
    Rejected(String),
    /// A feed page in another protocol than this build's. Nothing was applied: report the feed
    /// as `FeedOutcome.OtherProtocol`, and the next round checks the pointer.
    Protocol(String),
    /// SQLite failed (disk full, I/O). Nothing was written.
    Storage(String),
    /// `Store.open` could not open the file for a reason that may pass: another connection
    /// holds a lock, an I/O error, a full disk, a file that cannot be opened. Nothing was
    /// deleted: open it again later rather than deleting the file.
    Unavailable(String),
}

impl std::fmt::Display for StoreError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let (StoreError::InvalidInput(m)
        | StoreError::Rejected(m)
        | StoreError::Protocol(m)
        | StoreError::Storage(m)
        | StoreError::Unavailable(m)) = self;
        f.write_str(m)
    }
}

impl std::error::Error for StoreError {}

impl From<store::Error> for StoreError {
    fn from(e: store::Error) -> Self {
        let message = e.to_string();
        match e {
            store::Error::InvalidInput(_) => StoreError::InvalidInput(message),
            store::Error::Rejected(_) => StoreError::Rejected(message),
            store::Error::Protocol(_) => StoreError::Protocol(message),
            store::Error::Storage(_) => StoreError::Storage(message),
            store::Error::Unavailable(_) => StoreError::Unavailable(message),
        }
    }
}

type Result<T> = std::result::Result<T, StoreError>;

/// What `apply_feed` did.
#[derive(uniffi::Record)]
pub struct FeedApplied {
    /// The name the page's feed is held under: its own (`sessions`, `collection:<key>`), or
    /// `<feed>@<edition>` for a page of another edition the snapshot lists.
    pub collection: String,
    /// The cursor to send as `since` next.
    pub since: Option<String>,
    /// Records in the page.
    pub records: u32,
    /// The feed's readable items changed: re-run its queries.
    pub changed: bool,
    /// The page was the last one (it did not say `more`): the feed is caught up.
    pub done: bool,
    /// A refill is in progress; the old items are still served.
    pub refilling: bool,
    /// The page was not applied: it was requested for an edition the stored snapshot does not
    /// read (neither `edition()` nor one of `editions()`), or answers an outdated request. Ask
    /// again from `since`, for an edition the snapshot still reads.
    pub ignored: bool,
}

impl From<store::FeedApplied> for FeedApplied {
    fn from(a: store::FeedApplied) -> Self {
        FeedApplied {
            collection: a.collection,
            since: a.since,
            records: a.records,
            changed: a.changed,
            done: a.done,
            refilling: a.refilling,
            ignored: a.ignored,
        }
    }
}

/// Another edition of the event that the stored snapshot lists (`event.editions`): one a block's
/// query names (`Store::editions`).
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct StoreEdition {
    pub id: String,
    /// Its name in the snapshot's locale, to tell the visitor which edition is shown.
    pub name: Option<String>,
    /// The IANA zone its days and local times are in.
    pub time_zone: String,
    /// Local time (`HH:MM`) at which its festival days start.
    pub day_starts_at: String,
    pub starts_on: Option<String>,
    pub ends_on: Option<String>,
}

/// Where `Store::find_item` found an item.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FoundItem {
    /// The other edition it is of (one of `Store::editions`); nil: the one the snapshot is of.
    pub edition: Option<String>,
    /// The name its feed is held under there: what `items` reads it from.
    pub collection: String,
    /// The item JSON.
    pub item: String,
}

/// One search result.
#[derive(uniffi::Record)]
pub struct SearchHit {
    pub collection: String,
    pub id: String,
    /// bm25: lower is better; hits come sorted by it.
    pub rank: f64,
    /// The item JSON.
    pub item: String,
}

/// A stored layout snapshot.
#[derive(uniffi::Record)]
pub struct StoredSnapshot {
    /// sha256 of `data`, hex.
    pub name: String,
    pub data: Vec<u8>,
    /// `bundle` or `remote`.
    pub source: String,
}

/// What a map screen draws (`Store::map_data`).
#[derive(uniffi::Record)]
pub struct MapData {
    /// The `maps` item drawn, as JSON; nil when there is none (no public map, or not the one
    /// asked for): the places alone, on the theme's background, framed to fit.
    pub map: Option<String>,
    pub map_id: Option<String>,
    /// The name of its `app` style (`styles.app`): pass it to `map_style_json`.
    pub style: Option<String>,
    /// The camera's limit (MapLibre's `maxBounds`); nil without bounds.
    pub max_bounds: Option<MapLngLatBounds>,
    /// Where the map opens when no feature is selected; nil: the style's camera.
    pub opening: Option<MapOpeningView>,
    /// The `features` source, its items and the uploaded icons it draws.
    pub features: MapFeatures,
}

/// What the app does next for the maps' files (`Store::map_files`).
#[derive(uniffi::Record)]
pub struct MapFilesPlan {
    /// Style names to fetch from `<API base>/v1/map-styles/<name>`, then `put_map_style`.
    pub styles: Vec<String>,
    /// Files to download to `<map files directory>/<path>` (write to a temporary name, then
    /// rename), then `record_map_file(path)`.
    pub download: Vec<MapFile>,
    /// Files to delete from `<map files directory>/<path>`, then `forget_map_files`. Empty while
    /// `styles` is not.
    pub stale: Vec<String>,
}

/// A style ready for MapLibre (`Store::map_style_json`).
#[derive(uniffi::Record)]
pub struct MapStyleJson {
    /// The style JSON with its `odeon://` URLs rewritten.
    pub json: String,
    /// True when it draws from the downloaded files, false when from the API.
    pub offline: bool,
}

/// What the app does about the insights counters (`Store::measurement`).
#[derive(uniffi::Record)]
pub struct MeasurementState {
    /// The snapshot's `app.measurement`: `choice`, `always`, `ask` or `off` (`off` before a
    /// snapshot is stored).
    pub setting: String,
    /// Counting calls count. Informational: they do nothing while this is false.
    pub counting: bool,
    /// Ask the person now whether to count, then pass the answer to `set_measurement_choice`.
    pub must_ask: bool,
    /// The settings screen shows the switch to turn counting off.
    pub switch_shown: bool,
    /// The switch's position.
    pub switch_on: bool,
    /// The store was marked as an openodeon Go preview's: nothing is counted or sent.
    pub preview: bool,
}

/// One of the install's claimed tickets (`Store::tickets`).
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ClaimedTicket {
    pub id: String,
    pub session_id: Option<String>,
    pub state: Option<String>,
    /// The server's JSON object for the ticket, as it came.
    pub data: String,
}

impl From<store::ClaimedTicket> for ClaimedTicket {
    fn from(t: store::ClaimedTicket) -> Self {
        ClaimedTicket {
            id: t.id,
            session_id: t.session_id,
            state: t.state,
            data: t.data,
        }
    }
}

/// The offline store of one event: one SQLite file. See `openodeon_store`.
#[derive(uniffi::Object)]
pub struct Store(store::Store);

#[uniffi::export]
impl Store {
    /// Open or create the store at `path`. A file that cannot be a store (not a database or
    /// corrupt, another application's, from a newer build, failing a migration) is rebuilt
    /// empty and `recovery()` says why; seed it from the bundle afterwards. Throws `Unavailable`,
    /// deleting nothing, when opening fails for a reason that may pass (a lock, I/O, a full
    /// disk).
    #[uniffi::constructor]
    pub fn open(path: String) -> Result<Arc<Self>> {
        Ok(Arc::new(Store(store::Store::open(path)?)))
    }

    /// Why the file was rebuilt when opened, or nil.
    pub fn recovery(&self) -> Option<String> {
        self.0.recovery().map(str::to_string)
    }

    pub fn schema_version(&self) -> Result<u32> {
        Ok(self.0.schema_version()?)
    }

    /// Seed `locale` from the app bundle: the snapshot and complete feed responses. False when
    /// this `bundle_id` was already seeded for the locale. The feeds are left out when the
    /// stored snapshot is a downloaded one of another edition than the bundle's.
    pub fn seed(
        &self,
        locale: String,
        bundle_id: String,
        snapshot: Vec<u8>,
        feeds: Vec<Vec<u8>>,
    ) -> Result<bool> {
        Ok(self.0.seed(&locale, &bundle_id, &snapshot, &feeds)?)
    }

    pub fn seeded_bundle(&self, locale: String) -> Result<Option<String>> {
        Ok(self.0.seeded_bundle(&locale)?)
    }

    pub fn snapshot(&self, locale: String) -> Result<Option<StoredSnapshot>> {
        Ok(self.0.snapshot(&locale)?.map(|s| StoredSnapshot {
            name: s.name,
            data: s.data,
            source: s.source,
        }))
    }

    /// The stored snapshot's name, to compare with the pointer's.
    pub fn snapshot_name(&self, locale: String) -> Result<Option<String>> {
        Ok(self.0.snapshot_name(&locale)?)
    }

    /// Store a downloaded snapshot named `name` (its sha256). Throws `Rejected`, keeping the last
    /// good one, if the bytes do not match or do not decode as a layout snapshot: one the app
    /// cannot read never replaces one it can. True when its edition differs, which cleared the
    /// feeds held under their own names: sync them next. The feeds of another edition
    /// (`<feed>@<edition>`) are dropped when the new snapshot does not list it, and kept
    /// otherwise.
    pub fn put_snapshot(&self, locale: String, name: String, data: Vec<u8>) -> Result<bool> {
        check_snapshot(&data)?;
        Ok(self.0.put_snapshot(&locale, &name, &data)?)
    }

    /// The edition the stored snapshot of `locale` reads (`event.editionId`): send it as the
    /// feed requests' `edition` and pass it to `apply_feed`. Nil before a snapshot is stored or
    /// while it names no edition.
    pub fn edition(&self, locale: String) -> Result<Option<String>> {
        Ok(self.0.edition(&locale)?)
    }

    /// The other editions the stored snapshot of `locale` lists (`event.editions`), the latest
    /// first (by first day, one without dates last, then by id). A round also reads their feeds
    /// (`plan_edition_feeds`), each held under `<feed>@<id>`; a block whose query names one is
    /// shown in it. Empty before a snapshot is stored, and when no block names another edition.
    pub fn editions(&self, locale: String) -> Result<Vec<StoreEdition>> {
        Ok(self
            .0
            .editions(&locale)?
            .into_iter()
            .map(|e| StoreEdition {
                id: e.id,
                name: e.name,
                time_zone: e.time_zone,
                day_starts_at: e.day_starts_at,
                starts_on: e.starts_on,
                ends_on: e.ends_on,
            })
            .collect())
    }

    /// The cursor to send as `since` for a feed, by the name it is held under (`sessions`,
    /// `sessions@<edition>`); nil for a full sync.
    pub fn since(&self, locale: String, collection: String) -> Result<Option<String>> {
        Ok(self.0.since(&locale, &collection)?)
    }

    /// The feeds stored for `locale`, by the names they are held under.
    pub fn collections(&self, locale: String) -> Result<Vec<String>> {
        Ok(self.0.collections(&locale)?)
    }

    /// Apply a feed page fetched for `edition` (the `edition` the request sent) with `since`
    /// (what `since()` returned for the name the feed is held under). A page for
    /// `edition()` is held under the page's feed name; one for one of `editions()` under
    /// `<feed>@<edition>`, unless every edition shares the feed (`is_wide_feed`): that page is
    /// ignored, as is one for any other edition. Throws `InvalidInput` for a page that is not a
    /// feed response, `Protocol` for one in another protocol than this build's.
    pub fn apply_feed(
        &self,
        locale: String,
        edition: Option<String>,
        since: Option<String>,
        page: Vec<u8>,
    ) -> Result<FeedApplied> {
        Ok(self
            .0
            .apply_feed(&locale, edition.as_deref(), since.as_deref(), &page)?
            .into())
    }

    /// Refill a feed (by the name it is held under), or every feed of `locale` with nil, from a
    /// full sync.
    pub fn start_refill(&self, locale: String, collection: Option<String>) -> Result<()> {
        Ok(self.0.start_refill(&locale, collection.as_deref())?)
    }

    /// Resolve a DataQuery over the stored items: what `resolve_query` gives over the items of
    /// the query's feed in id order. `context` is `{ now, timeZone, dayStartsAt? }`.
    ///
    /// The query's `edition` picks the edition read. Absent, or `edition()`: that one, in
    /// `context` as given. One of `editions()`: that edition's feed, with `context`'s `timeZone`
    /// and `dayStartsAt` replaced by that edition's (`now` is kept). Any other: `[]`.
    pub fn query(&self, locale: String, query: String, context: String) -> Result<String> {
        Ok(self.0.query(&locale, &query, &context)?)
    }

    /// The live items with these ids, as a JSON array in the order of `ids`. `collection` is the
    /// name the feed is held under: `places`, or `places@<edition>` (`edition_feed`) for the
    /// items a block shown in another edition refers to.
    pub fn items(&self, locale: String, collection: String, ids: Vec<String>) -> Result<String> {
        Ok(self.0.items(&locale, &collection, &ids)?)
    }

    /// Every live item of a feed, as a JSON array in ascending id order, for a feed a block lists
    /// whole with no query (`ticket-types`). `collection` is the name the feed is held under.
    pub fn all_items(&self, locale: String, collection: String) -> Result<String> {
        Ok(self.0.all_items(&locale, &collection)?)
    }

    /// Where an item is: the live item `id` of `feed` (its own name: `participants`,
    /// `activities`, `places`, `sessions`, `collection:<key>`) in the edition the snapshot is of,
    /// else in the other editions it lists, the latest first (`editions()`). Nil when no edition
    /// the snapshot reads holds it. An item of several editions is the snapshot's edition's.
    pub fn find_item(&self, locale: String, feed: String, id: String) -> Result<Option<FoundItem>> {
        Ok(self.0.find_item(&locale, &feed, &id)?.map(|f| FoundItem {
            edition: f.edition,
            collection: f.collection,
            item: f.item,
        }))
    }

    /// Number of live items of a feed, by the name it is held under.
    pub fn count(&self, locale: String, collection: String) -> Result<u32> {
        Ok(self.0.count(&locale, &collection)?)
    }

    /// Full-text search: every word, the last as a prefix; at most `per_collection` per feed. It
    /// finds the items of the edition the snapshot is of, never those of another it lists.
    pub fn search(
        &self,
        locale: String,
        text: String,
        per_collection: u32,
    ) -> Result<Vec<SearchHit>> {
        Ok(self
            .0
            .search(&locale, &text, per_collection)?
            .into_iter()
            .map(|h| SearchHit {
                collection: h.collection,
                id: h.id,
                rank: h.rank,
                item: h.item,
            })
            .collect())
    }

    pub fn is_favorite(&self, item_id: String) -> Result<bool> {
        Ok(self.0.is_favorite(&item_id)?)
    }

    pub fn favorite_ids(&self) -> Result<Vec<String>> {
        Ok(self.0.favorite_ids()?)
    }

    /// Every favorite entry as JSON `[{ itemId, favorite, updatedAt, deviceId }]`.
    pub fn favorites(&self) -> Result<String> {
        Ok(self.0.favorites()?)
    }

    /// Needs `set_device_id` first. `now_ms` is the device clock in epoch ms.
    pub fn set_favorite(&self, item_id: String, favorite: bool, now_ms: i64) -> Result<()> {
        Ok(self.0.set_favorite(&item_id, favorite, now_ms)?)
    }

    /// Returns the new state.
    pub fn toggle_favorite(&self, item_id: String, now_ms: i64) -> Result<bool> {
        Ok(self.0.toggle_favorite(&item_id, now_ms)?)
    }

    /// Pending changes to upload, oldest first, as JSON.
    pub fn pending_favorites(&self, limit: u32) -> Result<String> {
        Ok(self.0.pending_favorites(limit)?)
    }

    /// Confirm an upload of what `pending_favorites` returned.
    pub fn ack_favorites(&self, sent: String) -> Result<()> {
        Ok(self.0.ack_favorites(&sent)?)
    }

    /// Merge the server's favorites, last writer wins. True when an item's state changed.
    pub fn merge_favorites(&self, remote: String) -> Result<bool> {
        Ok(self.0.merge_favorites(&remote)?)
    }

    pub fn setting(&self, key: String) -> Result<Option<String>> {
        Ok(self.0.setting(&key)?)
    }

    /// Nil removes the setting.
    pub fn set_setting(&self, key: String, value: Option<String>) -> Result<()> {
        Ok(self.0.set_setting(&key, value.as_deref())?)
    }

    pub fn locale(&self) -> Result<Option<String>> {
        Ok(self.0.locale()?)
    }

    /// Choose the content locale and release other locales' handles; sync it next.
    pub fn set_locale(&self, locale: String) -> Result<()> {
        Ok(self.0.set_locale(&locale)?)
    }

    pub fn device_id(&self) -> Result<Option<String>> {
        Ok(self.0.device_id()?)
    }

    pub fn set_device_id(&self, id: String) -> Result<()> {
        Ok(self.0.set_device_id(&id)?)
    }

    /// Raised by every change since the store was opened.
    pub fn revision(&self) -> u64 {
        self.0.revision()
    }

    /// Raised when a feed's items change.
    pub fn feed_revision(&self, locale: String, collection: String) -> u64 {
        self.0.feed_revision(&locale, &collection)
    }

    pub fn snapshot_revision(&self, locale: String) -> u64 {
        self.0.snapshot_revision(&locale)
    }

    pub fn favorites_revision(&self) -> u64 {
        self.0.favorites_revision()
    }

    /// What a map screen draws, from the stored feeds of `locale` (`maps`, `map-features`,
    /// `places`, `tags` and the custom collections features target): the map `map_id`, or nil
    /// for the edition's map (the first by position). `places` is a JSON array of the places to
    /// draw (a `places@1` block's query results), nil for every stored place.
    pub fn map_data(
        &self,
        locale: String,
        map_id: Option<String>,
        places: Option<String>,
    ) -> Result<MapData> {
        let d = self
            .0
            .map_data(&locale, map_id.as_deref(), places.as_deref())?;
        Ok(MapData {
            map: d.map,
            map_id: d.map_id,
            style: d.style,
            max_bounds: d.max_bounds.map(Into::into),
            opening: d.opening.map(Into::into),
            features: d.features.into(),
        })
    }

    /// Which promo each slot of one screen shows, from the stored `promos` feed of `locale` (the
    /// edition the snapshot is of): `slots` are the screen's slots in reading order, `now_ms` the
    /// clock in epoch ms, `seed` a random `UInt32` drawn when the screen appeared and kept while
    /// it stays (see `promo.rs`).
    pub fn draw_promos(
        &self,
        locale: String,
        slots: Vec<PromoRequest>,
        now_ms: i64,
        seed: u32,
    ) -> Result<PromoDraw> {
        let now = promo::instant(now_ms).map_err(|e| StoreError::InvalidInput(e.to_string()))?;
        Ok(self
            .0
            .draw_promos(&locale, &promo::requests(slots), now, seed)?
            .into())
    }

    /// The custom collection feeds (`collection:<key>`) the stored `map-features` of `locale`
    /// target: sync them with `maps` and `map-features`, or their features are not drawn.
    pub fn map_target_feeds(&self, locale: String) -> Result<Vec<String>> {
        Ok(self.0.map_target_feeds(&locale)?)
    }

    /// The style `name`, rewritten for MapLibre: from the downloaded files under `at.files` once
    /// every file it names is recorded, else from the API. Nil when the style is not stored yet:
    /// draw `<API base>/v1/map-styles/<name>` through `map_app_style(style, at)` with `files` nil
    /// meanwhile.
    pub fn map_style_json(
        &self,
        name: String,
        at: MapStyleLocations,
    ) -> Result<Option<MapStyleJson>> {
        Ok(self
            .0
            .map_style_json(&name, &at.into())?
            .map(|s| MapStyleJson {
                json: s.json,
                offline: s.offline,
            }))
    }

    /// The stored style `name` as served (its `odeon://` URLs as they are), or nil.
    pub fn map_style(&self, name: String) -> Result<Option<String>> {
        Ok(self.0.map_style(&name)?)
    }

    /// Store a downloaded `app` style. Throws `Rejected` when the bytes do not hash to `name`.
    /// Styles no stored map names any more are dropped. Call after the `maps` feed is applied
    /// (when seeding: after the bundle's feeds).
    pub fn put_map_style(&self, name: String, data: Vec<u8>) -> Result<()> {
        Ok(self.0.put_map_style(&name, &data)?)
    }

    /// What to fetch and delete so the stored maps, in every locale, draw offline. Run it after
    /// a sync that changed `maps`, then again after fetching styles (they name the files).
    /// `api_base` makes the download URLs.
    pub fn map_files(&self, api_base: String) -> Result<MapFilesPlan> {
        let p = self.0.map_files(&api_base)?;
        Ok(MapFilesPlan {
            styles: p.styles,
            download: p.download.into_iter().map(Into::into).collect(),
            stale: p.stale,
        })
    }

    /// Record that the app wrote the file at `path` (a `MapFilesPlan.download` path) completely.
    pub fn record_map_file(&self, path: String) -> Result<()> {
        Ok(self.0.record_map_file(&path)?)
    }

    /// Forget files the app deleted (or found missing), and drop styles no map names.
    pub fn forget_map_files(&self, paths: Vec<String>) -> Result<()> {
        Ok(self.0.forget_map_files(&paths)?)
    }

    /// Whether the insights counters count, whether to ask, and the settings switch, from the
    /// stored snapshot's `measurement` and the person's choice. Read it again after
    /// `put_snapshot` or `seed`.
    pub fn measurement(&self) -> Result<MeasurementState> {
        let m = self.0.measurement()?;
        Ok(MeasurementState {
            setting: m.setting,
            counting: m.counting,
            must_ask: m.must_ask,
            switch_shown: m.switch_shown,
            switch_on: m.switch_on,
            preview: m.preview,
        })
    }

    /// The person's answer to the question, or the switch's new position. Off deletes the
    /// counters not sent yet. On while in the foreground begins a session at `now_ms`.
    pub fn set_measurement_choice(&self, on: bool, now_ms: i64) -> Result<()> {
        Ok(self.0.set_measurement_choice(on, now_ms)?)
    }

    /// Mark this store as openodeon Go's (a preview): it never counts or sends. Call right
    /// after opening a Go store.
    pub fn mark_preview(&self) -> Result<()> {
        Ok(self.0.mark_preview()?)
    }

    /// Count one occurrence of `metric` at `now_ms` (epoch ms, phone clock): `screen_view`
    /// (`screen`), `view` (`session`, `activity`, `participant`, `place`, `article`, `partner`),
    /// `impression` and `click` (`partner`), `push_open` (`push`) with the kind and the ref id;
    /// `ticket_click` and `map_open` with neither. False while counting is off. Throws
    /// `InvalidInput` for anything else (sessions come from `app_foreground`/`app_background`).
    pub fn count_stat(
        &self,
        metric: String,
        kind: Option<String>,
        ref_id: Option<String>,
        now_ms: i64,
    ) -> Result<bool> {
        Ok(self
            .0
            .count_stat(&metric, kind.as_deref(), ref_id.as_deref(), now_ms)?)
    }

    /// The app came to the foreground. True when a session began (more than 30 s since it left).
    pub fn app_foreground(&self, now_ms: i64) -> Result<bool> {
        Ok(self.0.app_foreground(now_ms)?)
    }

    /// The app went to the background: the session's foreground time is counted.
    pub fn app_background(&self, now_ms: i64) -> Result<()> {
        Ok(self.0.app_background(now_ms)?)
    }

    /// The JSON body of `POST /v1/devices/{id}/stats` with the pending counts (at most 200 and
    /// 16 KB), or nil when there is nothing to send. One send at a time; on 204 pass the body
    /// to `ack_stats`, on anything else drop it (the counts stay pending).
    pub fn drain_stats(&self, now_ms: i64) -> Result<Option<String>> {
        Ok(self.0.drain_stats(now_ms)?)
    }

    /// The server answered 204 to `sent` (what `drain_stats` returned).
    pub fn ack_stats(&self, sent: String) -> Result<()> {
        Ok(self.0.ack_stats(&sent)?)
    }

    /// Replace the claimed tickets with the server's answer (`GET /v1/devices/{id}/tickets`: a
    /// JSON array, or an object holding it as `tickets` or `items`), each a JSON object with a
    /// string `id`, kept as it came. Returns how many are held. Throws `InvalidInput`, keeping
    /// what is held, for anything else. Call it after `recovery()` says the file was rebuilt.
    pub fn replace_tickets(&self, answer: String) -> Result<u32> {
        Ok(self.0.replace_tickets(&answer)?)
    }

    /// Add or replace one ticket (a claim's or a booking's answer). One held with a later
    /// `updatedAt` is kept. True when anything changed.
    pub fn upsert_ticket(&self, ticket: String) -> Result<bool> {
        Ok(self.0.upsert_ticket(&ticket)?)
    }

    /// Every claimed ticket, in the server's order.
    pub fn tickets(&self) -> Result<Vec<ClaimedTicket>> {
        Ok(self.0.tickets()?.into_iter().map(Into::into).collect())
    }

    /// The claimed tickets of one session (by `sessionId`, or `session.id`).
    pub fn session_tickets(&self, session_id: String) -> Result<Vec<ClaimedTicket>> {
        Ok(self
            .0
            .session_tickets(&session_id)?
            .into_iter()
            .map(Into::into)
            .collect())
    }

    pub fn clear_tickets(&self) -> Result<()> {
        Ok(self.0.clear_tickets()?)
    }

    /// Raised when the claimed tickets change.
    pub fn tickets_revision(&self) -> u64 {
        self.0.tickets_revision()
    }
}

/// A downloaded snapshot decodes with the decoder generated from the schema, as the apps' own
/// generated decoders do: the same required fields, unknown ones ignored.
fn check_snapshot(data: &[u8]) -> Result<()> {
    serde_json::from_slice::<openodeon_core::generated::snapshot::LayoutSnapshot>(data)
        .map(|_| ())
        .map_err(|e| StoreError::Rejected(format!("snapshot does not decode: {e}")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_snapshot_that_does_not_decode_is_rejected() {
        let missing = br#"{"proto":1,"schemaVersion":1,"locale":"en"}"#;
        match check_snapshot(missing) {
            Err(StoreError::Rejected(m)) => assert!(m.contains("does not decode"), "{m}"),
            other => panic!("expected Rejected, got {other:?}"),
        }
    }

    #[test]
    fn a_served_snapshot_decodes() {
        let served = include_bytes!("../../../packages/codegen/verify/server/proto1/snapshot.json");
        check_snapshot(served).unwrap();
    }
}
