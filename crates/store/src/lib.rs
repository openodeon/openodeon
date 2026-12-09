//! The offline store of the native apps: one SQLite database per install and event.
//!
//! It holds the layout snapshot of each locale, each synced feed's records and cursor per
//! locale (those of the edition the snapshot is of, and of the other editions it lists), favorites with their pending uploads, small settings, and which map styles and files
//! the app keeps for offline use ([`maps`]), the insights counters ([`stats`]), and the
//! install's claimed tickets (`tickets.rs`). openodeon Scan's check-in store is a file of its own
//! ([`checkin`]). Feeds merge by the rules of
//! `openodeon-sync` and queries resolve through `openodeon-core`; the store adds durability,
//! atomic page application, refills, full-text search and favorites bookkeeping. It does no
//! networking: the app fetches and hands the bytes over.
//!
//! SQLite is the durable copy. A feed's items are also held parsed in a
//! [`Collection`] handle, loaded from SQLite the first time a locale's feed is
//! queried and updated in place by every write to it, so a query never reads SQLite or parses
//! JSON. Reading the items from SQLite on each query measured about ten times slower (16 ms
//! against at most 1.5 ms at 5,000 sessions on an M3 Pro, `examples/measure.rs`), and a schedule
//! screen runs several queries per render. The handle costs one load per feed per launch.
//!
//! Threading: a [`Store`] is `Send + Sync`. Writes are serialized on one connection; each runs
//! in one transaction and updates the held handle after it commits. Queries take a read lock on
//! a handle, so they run concurrently with each other and wait for a write only while its
//! handle is updated (microseconds). Search, snapshot and favorite reads use
//! separate read connections, which WAL lets run during a write.

pub mod checkin;
mod favorites;
mod feeds;
pub mod maps;
pub mod promos;
pub mod schema;
pub mod search;
mod snapshot;
pub mod stats;
mod tickets;

use std::collections::HashMap;
use std::fmt;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::{Arc, Mutex, MutexGuard, RwLock};

use openodeon_core::json::parse;
use openodeon_core::query::DataQuery;
use openodeon_sync::collection::Collection;
use openodeon_sync::editions::{edition_feed, split_edition_feed};
use rusqlite::{Connection, OptionalExtension, Transaction, TransactionBehavior, params};
use serde_json::Value;

pub use feeds::FeedApplied;
pub use maps::{MapData, MapFilesPlan, MapStyleJson};
pub use search::Hit;
pub use snapshot::{Edition, StoredSnapshot};
pub use stats::Measurement;
pub use tickets::ClaimedTicket;

/// Why a call failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// An argument cannot be used: bad JSON, a bad query context, a missing device id.
    InvalidInput(String),
    /// Well-formed input that the store refuses, leaving what it holds unchanged: a snapshot
    /// whose bytes do not match its name, or that is for another locale.
    Rejected(String),
    /// A feed page in another protocol than this build's: the server answers this build in one
    /// it does not speak. Nothing was applied; the pointer says which.
    Protocol(String),
    /// SQLite failed (disk full, I/O error). The transaction was rolled back.
    Storage(String),
    /// [`Store::open`] could not open the file for a reason that may pass: another connection
    /// holds a lock beyond the busy timeout, an I/O error, a full disk, a file that cannot be
    /// opened. Nothing was deleted; open it again later.
    Unavailable(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::InvalidInput(m) => write!(f, "invalid input: {m}"),
            Error::Rejected(m) => write!(f, "rejected: {m}"),
            Error::Protocol(m) => write!(f, "protocol: {m}"),
            Error::Storage(m) => write!(f, "storage: {m}"),
            Error::Unavailable(m) => write!(f, "unavailable: {m}"),
        }
    }
}

impl std::error::Error for Error {}

impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Error::Storage(e.to_string())
    }
}

impl From<openodeon_core::Error> for Error {
    fn from(e: openodeon_core::Error) -> Self {
        Error::InvalidInput(e.to_string())
    }
}

pub type Result<T> = std::result::Result<T, Error>;

/// Where [`Store::find_item`] found an item.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FoundItem {
    /// The other edition it is of ([`Store::editions`]); `None`: the one the snapshot is of.
    pub edition: Option<String>,
    /// The name its feed is held under there: what [`Store::items`] reads it from.
    pub collection: String,
    /// The item JSON.
    pub item: String,
}

/// A feed of one locale, by the name it is held under.
type Key = (String, String);
type Handle = Arc<RwLock<Collection>>;

/// Change counters, raised by every write that changes what a reader would see. The app reads
/// them after its own writes. There is no change callback: every write starts in the app, and a
/// callback would enter Swift and Kotlin from Rust threads, which Swift 6's strict concurrency
/// makes awkward.
#[derive(Default)]
struct Revisions {
    all: u64,
    by_key: HashMap<String, u64>,
}

fn feed_key(locale: &str, collection: &str) -> String {
    format!("feed\0{locale}\0{collection}")
}

fn snapshot_key(locale: &str) -> String {
    format!("snapshot\0{locale}")
}

const FAVORITES_KEY: &str = "favorites";

/// Recover the guard of a poisoned lock: the store does not panic while holding one, and if it
/// did, serving on is better than panicking across the FFI boundary.
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// The offline store. See the crate docs.
pub struct Store {
    path: PathBuf,
    writer: Mutex<Connection>,
    readers: Mutex<Vec<Connection>>,
    handles: RwLock<HashMap<Key, Handle>>,
    /// The editions each locale's stored snapshot reads (`snapshot.rs`).
    editions: RwLock<HashMap<String, Arc<snapshot::Editions>>>,
    revisions: Mutex<Revisions>,
    recovery: Option<String>,
    /// The app is in the foreground, as [`Store::app_foreground`] and [`Store::app_background`]
    /// last said in this process ([`stats`]).
    foreground: AtomicBool,
}

impl Store {
    /// Open the store at `path`, creating it if needed. A file that cannot be a store (not a
    /// database or corrupt, another application's, written by a newer build, failing a
    /// migration) is replaced by an empty store, and [`Store::recovery`] says why; the app then
    /// seeds it from its bundle. A failure that may pass (a lock, I/O, a full disk) is
    /// [`Error::Unavailable`] and deletes nothing.
    pub fn open(path: impl AsRef<Path>) -> Result<Store> {
        Store::open_with(path.as_ref(), schema::MIGRATIONS)
    }

    /// [`Store::open`] with another migration list, to test a failing migration.
    #[doc(hidden)]
    pub fn open_with(path: &Path, migrations: &[&str]) -> Result<Store> {
        let (conn, recovery) = schema::open(path, migrations).map_err(|e| match e {
            schema::OpenError::Unavailable(m) => Error::Unavailable(m),
            schema::OpenError::Unusable(m) => Error::Storage(m),
        })?;
        let indexed = |c: &Connection| meta(c, "searchFields");
        if indexed(&conn)?.as_deref() != Some(search::FIELDS_VERSION) {
            // Immediate, and checked again inside: another connection opening the file at the
            // same time may have reindexed it meanwhile.
            let tx = Transaction::new_unchecked(&conn, TransactionBehavior::Immediate)?;
            if indexed(&tx)?.as_deref() != Some(search::FIELDS_VERSION) {
                search::reindex(&tx)?;
                set_meta(&tx, "searchFields", Some(search::FIELDS_VERSION))?;
            }
            tx.commit()?;
        }
        Ok(Store {
            path: path.to_path_buf(),
            writer: Mutex::new(conn),
            readers: Mutex::new(Vec::new()),
            handles: RwLock::new(HashMap::new()),
            editions: RwLock::new(HashMap::new()),
            revisions: Mutex::new(Revisions::default()),
            recovery,
            foreground: AtomicBool::new(false),
        })
    }

    /// Why the file was rebuilt when it was opened, or `None`.
    pub fn recovery(&self) -> Option<&str> {
        self.recovery.as_deref()
    }

    /// The store file's schema version.
    pub fn schema_version(&self) -> Result<u32> {
        Ok(lock(&self.writer).query_row("PRAGMA user_version", [], |r| r.get(0))?)
    }

    /// Run `f` on a read connection.
    fn read<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        let conn = match lock(&self.readers).pop() {
            Some(c) => c,
            None => schema::open_reader(&self.path)?,
        };
        let out = f(&conn);
        lock(&self.readers).push(conn);
        out
    }

    fn bump(&self, keys: &[String]) {
        let mut r = lock(&self.revisions);
        r.all += 1;
        let all = r.all;
        for k in keys {
            r.by_key.insert(k.clone(), all);
        }
    }

    fn revision_of(&self, key: &str) -> u64 {
        lock(&self.revisions).by_key.get(key).copied().unwrap_or(0)
    }

    /// Raised by every change. Revisions start at 0 when the store is opened.
    pub fn revision(&self) -> u64 {
        lock(&self.revisions).all
    }

    /// Raised when the items of a feed of a locale change.
    pub fn feed_revision(&self, locale: &str, collection: &str) -> u64 {
        self.revision_of(&feed_key(locale, collection))
    }

    /// Raised when the snapshot of a locale changes.
    pub fn snapshot_revision(&self, locale: &str) -> u64 {
        self.revision_of(&snapshot_key(locale))
    }

    /// Raised when favorites change.
    pub fn favorites_revision(&self) -> u64 {
        self.revision_of(FAVORITES_KEY)
    }

    /// The held handle of a feed, if loaded.
    fn cached(&self, locale: &str, collection: &str) -> Option<Handle> {
        self.handles
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .get(&(locale.to_string(), collection.to_string()))
            .cloned()
    }

    /// The handle of a feed, loaded from SQLite the first time. Loading holds the writer, so no
    /// write can commit between the read and the handle being registered.
    fn handle(&self, locale: &str, collection: &str) -> Result<Handle> {
        if let Some(h) = self.cached(locale, collection) {
            return Ok(h);
        }
        let conn = lock(&self.writer);
        if let Some(h) = self.cached(locale, collection) {
            return Ok(h);
        }
        let coll = feeds::load(&conn, locale, collection)?;
        let h = Arc::new(RwLock::new(coll));
        self.handles
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .insert((locale.to_string(), collection.to_string()), h.clone());
        Ok(h)
    }

    /// Forget held handles matching `keep == false`; they load again when next queried.
    fn evict(&self, keep: impl Fn(&Key) -> bool) {
        self.handles
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .retain(|k, _| keep(k));
    }

    /// Resolve a DataQuery over the stored items of `locale`: exactly what `resolveQuery` gives
    /// over the items of the query's feed in ascending id order (the handle's contract, ADR
    /// 011). `context` is `{ now, timeZone, dayStartsAt? }`. A query with no known source, or for
    /// a feed never synced, gives `[]`.
    ///
    /// The query's `edition` picks the edition whose feed is read. Absent, or the one the stored
    /// snapshot is of: that edition, in `context` as given. Another one the snapshot lists
    /// (`event.editions`): that edition's feed (`<feed>@<edition>`), with `context`'s `timeZone`
    /// and `dayStartsAt` replaced by that edition's and its `now` kept. Any other: `[]`.
    pub fn query(&self, locale: &str, query: &str, context: &str) -> Result<String> {
        let parsed = parse(query)?;
        let q = DataQuery::from_json(&parsed);
        let Some(source) = q.source else {
            return Ok(Collection::new().resolve(query, context)?);
        };
        let feed = source.feed_name();
        let Some(named) = parsed.get("edition").and_then(Value::as_str) else {
            return self.resolve_in(locale, &feed, query, context);
        };
        let reads = self.editions_of(locale)?;
        if reads.as_ref().and_then(|e| e.shown.as_deref()) == Some(named) {
            return self.resolve_in(locale, &feed, query, context);
        }
        let Some(edition) = reads.as_ref().and_then(|e| e.find(named)) else {
            // Still an error for a context that is none: an empty answer never hides one.
            return Ok(Collection::new().resolve(query, context)?);
        };
        let mut ctx = parse(context)?;
        if let Some(fields) = ctx.as_object_mut() {
            fields.insert("timeZone".into(), edition.time_zone.clone().into());
            fields.insert("dayStartsAt".into(), edition.day_starts_at.clone().into());
        }
        self.resolve_in(
            locale,
            &edition_feed(&feed, Some(named)),
            query,
            &openodeon_core::json::to_string(&ctx),
        )
    }

    /// `query` over the feed held under `collection`.
    fn resolve_in(
        &self,
        locale: &str,
        collection: &str,
        query: &str,
        context: &str,
    ) -> Result<String> {
        let h = self.handle(locale, collection)?;
        let coll = h.read().unwrap_or_else(|e| e.into_inner());
        Ok(coll.resolve(query, context)?)
    }

    /// Where an item is: the live item `id` of `feed` (its own name: `participants`,
    /// `activities`, `places`, `sessions`, `collection:<key>`) in the edition the stored snapshot
    /// is of, else in the other editions it lists, the latest first ([`Store::editions`]). `None`
    /// when no edition the snapshot reads holds it. An item of several editions is the
    /// snapshot's edition's, as on the website (`findInEditions`).
    pub fn find_item(&self, locale: &str, feed: &str, id: &str) -> Result<Option<FoundItem>> {
        let feed = split_edition_feed(feed).0;
        let listed = self.editions(locale)?;
        let editions = std::iter::once(None).chain(listed.iter().map(|e| Some(e.id.as_str())));
        for edition in editions {
            let collection = edition_feed(feed, edition);
            // A feed every edition shares has one name: looked at once.
            if edition.is_some() && collection == feed {
                break;
            }
            let h = self.handle(locale, &collection)?;
            let coll = h.read().unwrap_or_else(|e| e.into_inner());
            if let Some(item) = coll.state().items.get(id) {
                return Ok(Some(FoundItem {
                    edition: edition.map(str::to_string),
                    collection,
                    item: openodeon_core::json::to_string(item),
                }));
            }
        }
        Ok(None)
    }

    /// The live items of a feed with these ids, as a JSON array in the order of `ids`. Ids with
    /// no live item are left out. `collection` is the name the feed is held under: its own, or
    /// `<feed>@<edition>` for another edition the snapshot lists.
    pub fn items(&self, locale: &str, collection: &str, ids: &[String]) -> Result<String> {
        let h = self.handle(locale, collection)?;
        let coll = h.read().unwrap_or_else(|e| e.into_inner());
        let items: Vec<&Value> = ids
            .iter()
            .filter_map(|id| coll.state().items.get(id))
            .collect();
        Ok(openodeon_core::json::to_string(&items))
    }

    /// Every live item of a feed, as a JSON array in ascending id order, for a feed a block lists
    /// whole with no query (`ticket-types`). `collection` is the name the feed is held under.
    pub fn all_items(&self, locale: &str, collection: &str) -> Result<String> {
        let h = self.handle(locale, collection)?;
        let coll = h.read().unwrap_or_else(|e| e.into_inner());
        let items: Vec<&Value> = coll.state().items.values().collect();
        Ok(openodeon_core::json::to_string(&items))
    }

    /// Number of live items of a feed.
    pub fn count(&self, locale: &str, collection: &str) -> Result<u32> {
        let h = self.handle(locale, collection)?;
        let n = h.read().unwrap_or_else(|e| e.into_inner()).len();
        Ok(n as u32)
    }

    /// Full-text search of the live items of `locale` (see [`search`]).
    pub fn search(&self, locale: &str, text: &str, per_collection: u32) -> Result<Vec<Hit>> {
        self.read(|c| Ok(search::search(c, locale, text, per_collection)?))
    }

    /// A setting the app stored, or `None`.
    pub fn setting(&self, key: &str) -> Result<Option<String>> {
        self.read(|c| {
            Ok(
                c.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| {
                    r.get(0)
                })
                .optional()?,
            )
        })
    }

    /// Store a setting, or remove it with `None`.
    pub fn set_setting(&self, key: &str, value: Option<&str>) -> Result<()> {
        let conn = lock(&self.writer);
        match value {
            Some(v) => conn.execute(
                "INSERT INTO settings (key, value) VALUES (?1, ?2)
                 ON CONFLICT (key) DO UPDATE SET value = excluded.value",
                params![key, v],
            )?,
            None => conn.execute("DELETE FROM settings WHERE key = ?1", [key])?,
        };
        Ok(())
    }

    /// The chosen content locale, or `None` before one is set.
    pub fn locale(&self) -> Result<Option<String>> {
        self.read(|c| meta(c, "locale"))
    }

    /// Choose the content locale. Handles of other locales are released; the app then syncs
    /// the new locale (its bundled or last synced content is shown meanwhile).
    pub fn set_locale(&self, locale: &str) -> Result<()> {
        set_meta(&lock(&self.writer), "locale", Some(locale))?;
        self.evict(|(l, _)| l == locale);
        Ok(())
    }

    /// This install's device id, used to order concurrent favorite changes, or `None`.
    pub fn device_id(&self) -> Result<Option<String>> {
        self.read(|c| meta(c, "deviceId"))
    }

    /// Set the device id. Favorite changes made from now on carry it.
    pub fn set_device_id(&self, id: &str) -> Result<()> {
        set_meta(&lock(&self.writer), "deviceId", Some(id))
    }
}

fn meta(conn: &Connection, key: &str) -> Result<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0))
        .optional()?)
}

fn set_meta(conn: &Connection, key: &str, value: Option<&str>) -> Result<()> {
    match value {
        Some(v) => conn.execute(
            "INSERT INTO meta (key, value) VALUES (?1, ?2)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            params![key, v],
        )?,
        None => conn.execute("DELETE FROM meta WHERE key = ?1", [key])?,
    };
    Ok(())
}
