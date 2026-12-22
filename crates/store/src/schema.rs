//! The store file: its tables, its version and its forward migrations.
//!
//! `PRAGMA user_version` is the number of migrations applied, and `PRAGMA application_id` marks
//! the file as an openodeon store. Opening runs the missing migrations in one transaction. A
//! file that is not a database or is corrupt, is not a store, is newer than this build, or on
//! which a migration fails is deleted and created again (the caller seeds it from the app
//! bundle). Any other failure (a lock held past the busy timeout, I/O, a full disk) leaves the
//! file alone and is returned, so pending favorites and unsent counts are never lost to a
//! passing condition.

use std::path::Path;
use std::time::{Duration, Instant};

use rusqlite::{Connection, TransactionBehavior};

/// "ODEO": an event app's content store.
pub const APPLICATION_ID: i32 = 0x4f44_454f;
/// "ODSC": openodeon Scan's check-in store ([`crate::checkin`]), a file of its own.
pub const CHECKIN_APPLICATION_ID: i32 = 0x4f44_5343;

/// The migrations, in order. A shipped migration is never edited; a change appends one.
pub const MIGRATIONS: &[&str] = &[V1];

/// - `items`: each feed's records per locale; `data` is the item JSON, or NULL for a tombstone
///   whose time is `deleted_at`. The rowid is the item's row in `search`.
/// - `staged`: the records of a feed being refilled, swapped into `items` when complete.
/// - `feeds`: each feed's cursor and the epoch its page stated, and the refill in progress
///   (`refilling`, `staged_cursor`, `staged_epoch`).
/// - `search`: FTS5 over the searchable text of live items, contentless.
/// - `snapshots`: the layout snapshot per locale, its name (sha256) and edition.
/// - `favorites`: one entry per item, last writer wins, `pending` until the server has it.
/// - `settings`: the app's own keys; `meta`: the store's (device id, locale, seeded bundles).
/// - `map_styles`: the `app` styles the stored `maps` items name, by name (the sha256 of `data`)
///   (`src/maps.rs`).
/// - `map_files`: the tile files and overlay images the app wrote under its file directory, by
///   path below it.
/// - `stat_counts`: the insights counters (`src/stats.rs`), one row per UTC hour,
///   metric, kind and ref id (`''` for none). `n` is what was counted in the hour,
///   `pending` the part of it the server has not acknowledged; `daily_first` and `first` are 1
///   while the hour holds the install's first count of the day, or ever, not yet acknowledged.
/// - `stat_seen`: the day each metric, kind and ref id was last counted, local to the current
///   edition's time zone.
/// - `tickets`: the install's claimed tickets (`src/tickets.rs`), each the server's JSON as it
///   came (`data`), with its id, session and state read out of it, in the server's order
///   (`position`). Feed resets and refills leave it alone; a rebuilt file starts without it and
///   the app restores it from the server.
const V1: &str = "
CREATE TABLE items (
  rowid INTEGER PRIMARY KEY,
  locale TEXT NOT NULL,
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT,
  deleted_at TEXT,
  UNIQUE (locale, collection, id)
);
CREATE TABLE staged (
  locale TEXT NOT NULL,
  collection TEXT NOT NULL,
  id TEXT NOT NULL,
  data TEXT,
  deleted_at TEXT,
  PRIMARY KEY (locale, collection, id)
) WITHOUT ROWID;
CREATE TABLE feeds (
  locale TEXT NOT NULL,
  collection TEXT NOT NULL,
  cursor TEXT,
  epoch INTEGER,
  refilling INTEGER NOT NULL DEFAULT 0,
  staged_cursor TEXT,
  staged_epoch INTEGER,
  PRIMARY KEY (locale, collection)
) WITHOUT ROWID;
CREATE VIRTUAL TABLE search USING fts5(
  title, body,
  content = '', contentless_delete = 1,
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '2 3'
);
CREATE TABLE snapshots (
  locale TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  data BLOB NOT NULL,
  edition_id TEXT,
  source TEXT NOT NULL
);
CREATE TABLE favorites (
  item_id TEXT PRIMARY KEY,
  favorite INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  device_id TEXT NOT NULL,
  pending INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
CREATE TABLE map_styles (name TEXT PRIMARY KEY, data BLOB NOT NULL) WITHOUT ROWID;
CREATE TABLE map_files (path TEXT PRIMARY KEY) WITHOUT ROWID;
CREATE TABLE stat_counts (
  hour TEXT NOT NULL,
  metric TEXT NOT NULL,
  kind TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  n INTEGER NOT NULL,
  daily_first INTEGER NOT NULL,
  first INTEGER NOT NULL,
  pending INTEGER NOT NULL,
  PRIMARY KEY (hour, metric, kind, ref_id)
) WITHOUT ROWID;
CREATE TABLE stat_seen (
  metric TEXT NOT NULL,
  kind TEXT NOT NULL,
  ref_id TEXT NOT NULL,
  day TEXT NOT NULL,
  PRIMARY KEY (metric, kind, ref_id)
) WITHOUT ROWID;
CREATE TABLE tickets (
  id TEXT PRIMARY KEY,
  session_id TEXT,
  state TEXT,
  position INTEGER NOT NULL,
  data TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX tickets_session ON tickets (session_id);
";

/// The check-in store's migrations ([`crate::checkin`]): a file of its own, marked
/// [`CHECKIN_APPLICATION_ID`], so a content store is never opened as one or the other way round.
pub const CHECKIN_MIGRATIONS: &[&str] = &[CHECKIN_V1];

/// Every instant is epoch ms. Rows hold no secret the device was given: the device token is the
/// app's, in the Keychain or Keystore.
///
/// - `device`: the paired device (one row), the API address it was paired through and when.
/// - `edition`, `keys`, `types`, `sessions`, `lists`: the catalog, replaced by every sync answer.
/// - `revoked`: the seeds on the edition's revoked list.
/// - `tickets`: the tickets of its lists (`names` devices only): holder's name, order code, and
///   `name_key`, the name lowercased for search. A `gate` device never writes a row here.
/// - `seeds`: which ticket a seed names, every seed a synced or scanned ticket had (`current`
///   for its present one), so a scan of any of them finds the ticket's earlier scans.
/// - `scans`: admissions on the device's lists, its own and other devices'. `id` is the
///   server's (absent until the server has it), `nonce` the device's own, `ticket_id` absent for
///   an own scan of a ticket the device cannot map, `seed` the secret's for own scans, `type_short_id`
///   the type it was admitted as when known. `scans_unmapped` finds a seed's scans without a
///   ticket: every ticket and seed of a sync asks for them.
/// - `queue`: what waits for upload, in order: `scan` (with its secret, list and time) and
///   `undo` (naming the scan's nonce).
/// - `meta`: the sync cursor, the last sync's time and the content locale.
const CHECKIN_V1: &str = "
CREATE TABLE device (
  k INTEGER PRIMARY KEY CHECK (k = 1),
  id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  edition_id TEXT NOT NULL,
  name TEXT NOT NULL,
  gate TEXT,
  profile TEXT NOT NULL,
  list_ids TEXT NOT NULL,
  expires_at INTEGER,
  api TEXT NOT NULL,
  paired_at INTEGER NOT NULL
);
CREATE TABLE edition (
  k INTEGER PRIMARY KEY CHECK (k = 1),
  id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  time_zone TEXT NOT NULL,
  day_starts_at TEXT,
  starts_on TEXT,
  ends_on TEXT,
  ends_at INTEGER
);
CREATE TABLE keys (kid INTEGER PRIMARY KEY, public_key TEXT NOT NULL);
CREATE TABLE types (
  short_id INTEGER PRIMARY KEY,
  id TEXT NOT NULL,
  kind TEXT NOT NULL,
  scope TEXT NOT NULL,
  name TEXT NOT NULL,
  check_in_text TEXT
);
CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  short_id INTEGER NOT NULL,
  title TEXT,
  starts_at INTEGER,
  ends_at INTEGER,
  place_name TEXT,
  cancelled INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX sessions_short_id ON sessions (short_id);
CREATE TABLE lists (
  id TEXT PRIMARY KEY,
  position INTEGER NOT NULL,
  name TEXT,
  automatic INTEGER NOT NULL,
  admits TEXT NOT NULL,
  day TEXT,
  session_short_id INTEGER,
  session_id TEXT,
  type_short_ids TEXT,
  valid_from INTEGER,
  valid_until INTEGER,
  fast_mode INTEGER NOT NULL
) WITHOUT ROWID;
CREATE TABLE revoked (seed TEXT PRIMARY KEY) WITHOUT ROWID;
CREATE TABLE tickets (
  id TEXT PRIMARY KEY,
  seed TEXT NOT NULL,
  state TEXT NOT NULL,
  type_short_id INTEGER NOT NULL,
  session_short_id INTEGER,
  holder_name TEXT,
  name_key TEXT,
  order_code TEXT NOT NULL
) WITHOUT ROWID;
CREATE INDEX tickets_seed ON tickets (seed);
CREATE INDEX tickets_order_code ON tickets (order_code COLLATE NOCASE);
CREATE TABLE seeds (
  seed TEXT PRIMARY KEY,
  ticket_id TEXT NOT NULL,
  current INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX seeds_ticket ON seeds (ticket_id);
CREATE TABLE scans (
  rowid INTEGER PRIMARY KEY,
  id TEXT UNIQUE,
  nonce TEXT UNIQUE,
  ticket_id TEXT,
  seed TEXT,
  type_short_id INTEGER,
  list_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  device TEXT NOT NULL,
  own INTEGER NOT NULL,
  undone INTEGER NOT NULL
);
CREATE INDEX scans_ticket ON scans (list_id, ticket_id);
CREATE INDEX scans_seed ON scans (list_id, seed);
CREATE INDEX scans_unmapped ON scans (seed) WHERE ticket_id IS NULL;
CREATE TABLE queue (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,
  nonce TEXT NOT NULL,
  list_id TEXT,
  secret TEXT,
  at INTEGER NOT NULL
);
CREATE INDEX queue_nonce ON queue (nonce);
CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL) WITHOUT ROWID;
";

/// How long a connection waits for a lock another one holds.
const BUSY_TIMEOUT: Duration = Duration::from_secs(5);

/// Settings every connection gets. WAL lets readers run while the writer commits.
fn configure(conn: &Connection) -> rusqlite::Result<()> {
    conn.busy_timeout(BUSY_TIMEOUT)?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    Ok(())
}

/// Why the store file was not opened.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum OpenError {
    /// The file cannot be a store: it is not a database or is corrupt, belongs to another
    /// application, was written by a newer build, or a migration fails on it. [`open`] rebuilds
    /// it.
    Unusable(String),
    /// Opening failed for a reason that may pass: another connection holds a lock beyond the
    /// busy timeout, an I/O error, a full disk, a file that cannot be opened. The file is left
    /// as it is.
    Unavailable(String),
}

impl OpenError {
    pub fn message(&self) -> &str {
        let (OpenError::Unusable(m) | OpenError::Unavailable(m)) = self;
        m
    }
}

/// An error reading or configuring the file: unusable only when SQLite says the file is not a
/// database or is corrupt.
fn opening(e: rusqlite::Error) -> OpenError {
    use rusqlite::ErrorCode::{DatabaseCorrupt, NotADatabase};
    match e.sqlite_error_code() {
        Some(NotADatabase | DatabaseCorrupt) => OpenError::Unusable(e.to_string()),
        _ => OpenError::Unavailable(e.to_string()),
    }
}

/// An error running migration `n`: unavailable when it comes from the environment (a lock, I/O,
/// space, memory, permissions), else the migration fails on the file and it is unusable.
fn migrating(n: usize, e: rusqlite::Error) -> OpenError {
    use rusqlite::ErrorCode::*;
    match e.sqlite_error_code() {
        Some(
            DatabaseBusy
            | DatabaseLocked
            | DiskFull
            | SystemIoFailure
            | CannotOpen
            | OutOfMemory
            | ReadOnly
            | PermissionDenied
            | OperationInterrupted
            | FileLockingProtocolFailed,
        ) => OpenError::Unavailable(format!("migration {n}: {e}")),
        _ => OpenError::Unusable(format!("migration {n}: {e}")),
    }
}

/// Put the file in WAL mode; returns the journal mode it is in. Switching a fresh file takes an
/// exclusive lock, and SQLite answers busy at once, without waiting, while another connection
/// holds the file (several opening it at the same time): retried for up to the busy timeout.
fn wal(conn: &Connection) -> rusqlite::Result<String> {
    let deadline = Instant::now() + BUSY_TIMEOUT;
    loop {
        match conn.query_row("PRAGMA journal_mode = WAL", [], |r| r.get(0)) {
            Err(e)
                if e.sqlite_error_code() == Some(rusqlite::ErrorCode::DatabaseBusy)
                    && Instant::now() < deadline =>
            {
                std::thread::sleep(Duration::from_millis(5));
            }
            other => return other,
        }
    }
}

/// Open the store at `path`, creating or migrating it with `migrations`.
///
/// The busy timeout is set before anything reads the file, so a lock another connection holds
/// is waited for. The version is read and the migrations run inside one `BEGIN IMMEDIATE`
/// transaction: of several connections opening a fresh file at once, one creates the tables
/// and the others then find them at the current version.
pub fn open_migrated(path: &Path, migrations: &[&str]) -> Result<Connection, OpenError> {
    open_migrated_as(path, migrations, APPLICATION_ID)
}

/// [`open_migrated`] for a file marked `application_id`.
pub fn open_migrated_as(
    path: &Path,
    migrations: &[&str],
    application_id: i32,
) -> Result<Connection, OpenError> {
    let mut conn = Connection::open(path).map_err(opening)?;
    configure(&conn).map_err(opening)?;
    let mode = wal(&conn).map_err(opening)?;
    if !mode.eq_ignore_ascii_case("wal") {
        return Err(OpenError::Unavailable(format!(
            "journal mode is {mode}, not WAL"
        )));
    }
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(opening)?;
    let app: i32 = tx
        .query_row("PRAGMA application_id", [], |r| r.get(0))
        .map_err(opening)?;
    let version: i64 = tx
        .query_row("PRAGMA user_version", [], |r| r.get(0))
        .map_err(opening)?;
    let fresh = app == 0 && version == 0;
    if !fresh && app != application_id {
        return Err(OpenError::Unusable("not an openodeon store".into()));
    }
    let target = migrations.len() as i64;
    if version > target {
        return Err(OpenError::Unusable(format!(
            "store version {version} is newer than this build's {target}"
        )));
    }
    for (i, m) in migrations.iter().enumerate().skip(version as usize) {
        tx.execute_batch(m).map_err(|e| migrating(i + 1, e))?;
    }
    if version < target {
        tx.pragma_update(None, "application_id", application_id)
            .and_then(|_| tx.pragma_update(None, "user_version", target))
            .map_err(|e| migrating(target as usize, e))?;
    }
    tx.commit().map_err(|e| migrating(target as usize, e))?;
    Ok(conn)
}

/// Delete the store file and its WAL and shared-memory files.
fn remove(path: &Path) {
    let name = path.as_os_str().to_owned();
    for suffix in ["", "-wal", "-shm", "-journal"] {
        let mut p = name.clone();
        p.push(suffix);
        let _ = std::fs::remove_file(p);
    }
}

/// Open the store. A file that is [`OpenError::Unusable`] is deleted and created again empty;
/// then the connection comes with why. An [`OpenError::Unavailable`] file is left as it is and
/// the error returned.
pub fn open(path: &Path, migrations: &[&str]) -> Result<(Connection, Option<String>), OpenError> {
    open_as(path, migrations, APPLICATION_ID)
}

/// [`open`] for a file marked `application_id`.
pub fn open_as(
    path: &Path,
    migrations: &[&str],
    application_id: i32,
) -> Result<(Connection, Option<String>), OpenError> {
    match open_migrated_as(path, migrations, application_id) {
        Ok(conn) => Ok((conn, None)),
        Err(OpenError::Unusable(reason)) => {
            remove(path);
            let conn = open_migrated_as(path, migrations, application_id)?;
            Ok((conn, Some(reason)))
        }
        Err(e) => Err(e),
    }
}

/// A further connection to an open store, for reads.
pub fn open_reader(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    configure(&conn)?;
    conn.pragma_update(None, "query_only", true)?;
    Ok(conn)
}
