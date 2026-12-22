//! openodeon Scan's check-in engine (H5, H6): its own SQLite file, its pairing, its sync, how a
//! scan is decided online and offline, undo, search and counts. The apps do the camera, the
//! screens, the sounds, the HTTP calls and the device token's keeping (Keychain, Keystore); they
//! ask this module what to send and hand it what came back.
//!
//! The file is separate from the event apps' content store and marked as a check-in store
//! ([`crate::schema::CHECKIN_APPLICATION_ID`]); its single migration is
//! [`crate::schema::CHECKIN_MIGRATIONS`]. It is opened with `secure_delete`, so a wipe overwrites
//! what it deletes. The device token is never written to it: [`CheckIn::apply_pairing`] hands it
//! to the app once.
//!
//! Transport: every call is a [`Request`] this module builds (method, full URL, JSON body,
//! whether it carries `Authorization: Bearer <device token>`, and the timeout to use when it has
//! one) and a [`Response`] (status and body) the app hands back, or a call that got no answer.
//! A `401 device_revoked`, `device_expired` or `device_unauthorized` wipes the store and throws
//! [`CheckInError::Unpaired`].
//!
//! - [`mode`]: the online-first rule (800 ms, 3 timeouts → local-first for 30 s, the manual
//!   offline switch, fast-mode lists) and the 2.5 s repeat suppression, pure.
//! - [`sync`]: pairing, the sync round (upload before download), applying `CheckInSync`.
//! - [`scan`]: a scan, online first or local, its undo, search and counts.
//!
//! Threading: a [`CheckIn`] is `Send + Sync`; every call runs on one connection under a lock,
//! each write in one transaction. Call it off the main thread.

pub mod mode;
pub mod scan;
pub mod sync;

use std::fmt;
use std::path::Path;
use std::sync::{Mutex, MutexGuard};

use openodeon_core::time;
use rusqlite::{Connection, OptionalExtension, params};

use crate::schema;
pub use mode::{
    Connectivity, LOCAL_FIRST_MS, LocalReason, Mode, ONLINE_TIMEOUT_MS, PROBE_INTERVAL_MS,
    REPEAT_IGNORE_MS, Recent, ScanPath, TIMEOUTS_TO_LOCAL_FIRST,
};
pub use scan::{
    Decided, ListCounts, OwnScan, PendingScan, PriorScan, ScanResult, ScanStart, TicketMatch,
    TypeCount, UndoResult, UndoStart,
};
pub use sync::{PairingCode, SyncApplied, SyncStep, UploadApplied, parse_pairing_code};

/// How long a scan may be undone by its device.
pub const UNDO_MS: i64 = 15 * 60_000;
/// Days after its last sync that a device of an edition without dates wipes what it holds.
pub const DATELESS_EXPIRY_MS: i64 = 7 * 86_400_000;
/// The timeout of the counts request. No scan waits for it, so it is longer than a scan's
/// ([`ONLINE_TIMEOUT_MS`]) and a slow network still brings every device's counts; a request without
/// an answer gives way to the device's own counts after it.
pub const COUNTS_TIMEOUT_MS: u32 = 3_000;
/// The most items one upload holds.
pub const UPLOAD_MAX: u32 = 500;

/// Why the device was unpaired and its store wiped.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UnpairReason {
    /// Staff revoked it (`401 device_revoked`).
    Revoked,
    /// A week after its edition ended (`401 device_expired`).
    Expired,
    /// The server does not know its token (`401 device_unauthorized`).
    Unauthorized,
    /// Its own expiry passed ([`CheckIn::expires_at`]), connection or not.
    LocalExpiry,
}

/// Why a call failed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum CheckInError {
    /// An argument cannot be used: a QR code that is not a pairing code, an unknown list.
    InvalidInput(String),
    /// SQLite failed. The transaction was rolled back.
    Storage(String),
    /// [`CheckIn::open`] could not open the file for a reason that may pass. Nothing deleted.
    Unavailable(String),
    /// The device is not paired.
    NotPaired,
    /// The device was unpaired: everything it held is wiped. Delete the token, pair again.
    Unpaired(UnpairReason),
    /// The pairing code is unknown, used or lapsed (`401 pairing_invalid`).
    PairingInvalid,
    /// The organization is suspended (`503 organization_suspended`).
    Suspended,
    /// The server did not answer usefully: no answer (pass `None`), `429` or a `5xx`.
    Unreachable(Option<u16>),
    /// The server refused the call: `400`, `403 list_not_allowed`, `404 list_not_found`, ...
    Refused { status: u16, code: Option<String> },
    /// Search and check-in by ticket need the `names` profile.
    NamesOnly,
    /// A 2xx answer whose body is not what the contract says.
    InvalidAnswer(String),
}

impl fmt::Display for CheckInError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            CheckInError::InvalidInput(m) => write!(f, "invalid input: {m}"),
            CheckInError::Storage(m) => write!(f, "storage: {m}"),
            CheckInError::Unavailable(m) => write!(f, "unavailable: {m}"),
            CheckInError::NotPaired => f.write_str("not paired"),
            CheckInError::Unpaired(r) => write!(f, "unpaired: {r:?}"),
            CheckInError::PairingInvalid => f.write_str("pairing code unknown, used or lapsed"),
            CheckInError::Suspended => f.write_str("organization suspended"),
            CheckInError::Unreachable(s) => match s {
                Some(s) => write!(f, "server unreachable: {s}"),
                None => f.write_str("server unreachable"),
            },
            CheckInError::Refused { status, code } => {
                write!(f, "refused: {status} {}", code.as_deref().unwrap_or(""))
            }
            CheckInError::NamesOnly => f.write_str("needs the names profile"),
            CheckInError::InvalidAnswer(m) => write!(f, "invalid answer: {m}"),
        }
    }
}

impl std::error::Error for CheckInError {}

impl From<rusqlite::Error> for CheckInError {
    fn from(e: rusqlite::Error) -> Self {
        CheckInError::Storage(e.to_string())
    }
}

pub type Result<T> = std::result::Result<T, CheckInError>;

/// A device's profile: `gate` holds no buyer data, `names` holds holders' names and order codes.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Profile {
    Gate,
    Names,
}

impl Profile {
    pub fn as_str(self) -> &'static str {
        match self {
            Profile::Gate => "gate",
            Profile::Names => "names",
        }
    }

    fn parse(s: &str) -> Profile {
        if s == "names" {
            Profile::Names
        } else {
            Profile::Gate
        }
    }
}

/// The paired device (`CheckInDeviceSelf`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Device {
    pub id: String,
    pub event_id: String,
    pub edition_id: String,
    pub name: String,
    pub gate: Option<String>,
    pub profile: Profile,
    /// The lists staff chose; empty: the edition's active lists.
    pub list_ids: Vec<String>,
    /// The server's expiry; absent for an edition without dates (see [`CheckIn::expires_at`]).
    pub expires_at_ms: Option<i64>,
}

impl Device {
    /// How scans by this device are named: `name (gate)`, as the server names them.
    pub fn label(&self) -> String {
        match &self.gate {
            Some(g) => format!("{} ({g})", self.name),
            None => self.name.clone(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Method {
    Get,
    Post,
}

/// A call for the app to make.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Request {
    pub method: Method,
    pub url: String,
    /// JSON (`Content-Type: application/json`), for a `POST`.
    pub body: Option<String>,
    /// Send `Authorization: Bearer <device token>`.
    pub authorized: bool,
    /// Give up after this long and report no answer: the online scan's 800 ms, the probe's.
    pub timeout_ms: Option<u32>,
}

/// What the server answered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Response {
    pub status: u16,
    pub body: String,
}

/// What a list admits, as the decision reads it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Admits {
    Edition,
    Day(String),
    Session(u32),
}

/// A check-in list the device scans, with its session's view when it is a session's.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScanList {
    pub id: String,
    pub name: Option<String>,
    pub automatic: bool,
    pub admits: Admits,
    pub session_id: Option<String>,
    pub session_title: Option<String>,
    pub session_starts_at_ms: Option<i64>,
    pub session_ends_at_ms: Option<i64>,
    pub place_name: Option<String>,
    pub session_cancelled: bool,
    /// Only these types; absent: every `admission` type.
    pub type_short_ids: Option<Vec<u16>>,
    pub valid_from_ms: Option<i64>,
    pub valid_until_ms: Option<i64>,
    pub fast_mode: bool,
}

/// The edition the device is paired with, as the last sync gave it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScanEdition {
    pub id: String,
    pub event_id: String,
    pub time_zone: String,
    pub day_starts_at: Option<String>,
    pub starts_on: Option<String>,
    pub ends_on: Option<String>,
    pub ends_at_ms: Option<i64>,
}

/// What the header shows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Status {
    /// None: not paired.
    pub device: Option<Device>,
    pub connectivity: Connectivity,
    /// The last sync that completed a page; none before the first.
    pub last_sync_at_ms: Option<i64>,
    /// Scans and undos waiting for upload.
    pub queued: u32,
    /// When the device wipes what it holds ([`CheckIn::expires_at`]).
    pub expires_at_ms: Option<i64>,
}

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// The check-in store and engine. See the module docs.
pub struct CheckIn {
    conn: Mutex<Connection>,
    recovery: Option<String>,
    mode: Mutex<Mode>,
    recent: Mutex<Option<Recent>>,
    /// A sync round asked for a download that has not completed (`more`, or not started).
    download: Mutex<bool>,
}

pub(crate) fn meta(conn: &Connection, key: &str) -> Result<Option<String>> {
    Ok(conn
        .query_row("SELECT value FROM meta WHERE key = ?1", [key], |r| r.get(0))
        .optional()?)
}

pub(crate) fn set_meta(conn: &Connection, key: &str, value: Option<&str>) -> Result<()> {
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

pub(crate) fn device(conn: &Connection) -> Result<Option<(Device, String, i64)>> {
    Ok(conn
        .query_row(
            "SELECT id, event_id, edition_id, name, gate, profile, list_ids, expires_at, api,
               paired_at FROM device",
            [],
            |r| {
                let list_ids: String = r.get(6)?;
                Ok((
                    Device {
                        id: r.get(0)?,
                        event_id: r.get(1)?,
                        edition_id: r.get(2)?,
                        name: r.get(3)?,
                        gate: r.get(4)?,
                        profile: Profile::parse(&r.get::<_, String>(5)?),
                        list_ids: serde_json::from_str(&list_ids).unwrap_or_default(),
                        expires_at_ms: r.get(7)?,
                    },
                    r.get::<_, String>(8)?,
                    r.get::<_, i64>(9)?,
                ))
            },
        )
        .optional()?)
}

/// An instant of the contract as epoch ms.
pub(crate) fn ms(s: &str) -> Option<i64> {
    time::parse_instant(s).map(|t| t.as_millisecond())
}

/// Epoch ms as the contract's instant, `…Z`.
pub(crate) fn iso(ms: i64) -> String {
    time::from_epoch_ms(ms).map_or_else(|| "1970-01-01T00:00:00Z".into(), |t| t.to_string())
}

const TABLES: &[&str] = &[
    "device", "edition", "keys", "types", "sessions", "lists", "revoked", "tickets", "seeds",
    "scans", "queue", "meta",
];

impl CheckIn {
    /// Open or create the check-in store at `path`. A file that cannot be one (corrupt, another
    /// application's, newer, failing the migration) is rebuilt empty, which unpairs the device,
    /// and [`CheckIn::recovery`] says why. [`CheckInError::Unavailable`], deleting nothing, for a
    /// reason that may pass.
    pub fn open(path: impl AsRef<Path>) -> Result<CheckIn> {
        let (conn, recovery) = schema::open_as(
            path.as_ref(),
            schema::CHECKIN_MIGRATIONS,
            schema::CHECKIN_APPLICATION_ID,
        )
        .map_err(|e| match e {
            schema::OpenError::Unavailable(m) => CheckInError::Unavailable(m),
            schema::OpenError::Unusable(m) => CheckInError::Storage(m),
        })?;
        conn.pragma_update(None, "secure_delete", true)?;
        Ok(CheckIn {
            conn: Mutex::new(conn),
            recovery,
            mode: Mutex::new(Mode::default()),
            recent: Mutex::new(None),
            download: Mutex::new(false),
        })
    }

    /// Why the file was rebuilt when opened, or `None`.
    pub fn recovery(&self) -> Option<&str> {
        self.recovery.as_deref()
    }

    /// The paired device, or `None`.
    pub fn device(&self) -> Result<Option<Device>> {
        Ok(device(&lock(&self.conn))?.map(|d| d.0))
    }

    /// The API address (`…/v1`) the device was paired through.
    pub fn api(&self) -> Result<Option<String>> {
        Ok(device(&lock(&self.conn))?.map(|d| d.1))
    }

    /// Wipe everything: the device, the catalog, tickets, scans, the queue. The app deletes the
    /// device token. Staff unpairing it on the device, and every [`CheckInError::Unpaired`],
    /// come here.
    pub fn wipe(&self) -> Result<()> {
        let mut conn = lock(&self.conn);
        let tx = conn.transaction()?;
        for t in TABLES {
            tx.execute(&format!("DELETE FROM {t}"), [])?;
        }
        tx.commit()?;
        // The WAL holds the deleted pages' earlier content until a checkpoint.
        let _ = conn.query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |_| Ok(()));
        drop(conn);
        *lock(&self.mode) = Mode::default();
        *lock(&self.recent) = None;
        *lock(&self.download) = false;
        Ok(())
    }

    /// When the device wipes what it holds, connection or not: the server's `expiresAt`, else 7
    /// days after its last sync (or its pairing). `None` when not paired.
    pub fn expires_at(&self) -> Result<Option<i64>> {
        let conn = lock(&self.conn);
        expires_at(&conn)
    }

    /// Wipe the store if its expiry passed. True when it did (or nothing was paired: false).
    pub fn check_expiry(&self, now_ms: i64) -> Result<bool> {
        let expired = self.expires_at()?.is_some_and(|e| now_ms >= e);
        if expired {
            self.wipe()?;
        }
        Ok(expired)
    }

    /// The device, or why there is none to scan with: not paired, or expired (wiped now).
    pub(crate) fn paired(&self, now_ms: i64) -> Result<Device> {
        if self.check_expiry(now_ms)? {
            return Err(CheckInError::Unpaired(UnpairReason::LocalExpiry));
        }
        self.device()?.ok_or(CheckInError::NotPaired)
    }

    /// What the header shows.
    pub fn status(&self, now_ms: i64) -> Result<Status> {
        let conn = lock(&self.conn);
        let device = device(&conn)?.map(|d| d.0);
        let queued: u32 = conn.query_row("SELECT count(*) FROM queue", [], |r| r.get(0))?;
        let last_sync_at_ms = meta(&conn, "lastSyncAt")?.and_then(|s| s.parse().ok());
        let expires_at_ms = expires_at(&conn)?;
        drop(conn);
        Ok(Status {
            device,
            connectivity: lock(&self.mode).connectivity(now_ms),
            last_sync_at_ms,
            queued,
            expires_at_ms,
        })
    }

    /// The content locale sent with sync and scans (`?locale=`); none: the event's default.
    pub fn set_locale(&self, locale: Option<&str>) -> Result<()> {
        set_meta(&lock(&self.conn), "locale", locale)
    }

    /// The edition, once a sync stored it.
    pub fn edition(&self) -> Result<Option<ScanEdition>> {
        Ok(lock(&self.conn)
            .query_row(
                "SELECT id, event_id, time_zone, day_starts_at, starts_on, ends_on, ends_at
                 FROM edition",
                [],
                |r| {
                    Ok(ScanEdition {
                        id: r.get(0)?,
                        event_id: r.get(1)?,
                        time_zone: r.get(2)?,
                        day_starts_at: r.get(3)?,
                        starts_on: r.get(4)?,
                        ends_on: r.get(5)?,
                        ends_at_ms: r.get(6)?,
                    })
                },
            )
            .optional()?)
    }

    /// The lists the device scans, in the server's order.
    pub fn lists(&self) -> Result<Vec<ScanList>> {
        let conn = lock(&self.conn);
        let mut stmt = conn.prepare(
            "SELECT l.id, l.name, l.automatic, l.admits, l.day, l.session_short_id, l.session_id,
               s.title, s.starts_at, s.ends_at, s.place_name, coalesce(s.cancelled, 0),
               l.type_short_ids, l.valid_from, l.valid_until, l.fast_mode
             FROM lists l LEFT JOIN sessions s ON s.id = l.session_id
             ORDER BY l.position",
        )?;
        let out = stmt
            .query_map([], |r| {
                let admits = match r.get::<_, String>(3)?.as_str() {
                    "day" => Admits::Day(r.get::<_, Option<String>>(4)?.unwrap_or_default()),
                    "session" => Admits::Session(r.get::<_, Option<u32>>(5)?.unwrap_or(0)),
                    _ => Admits::Edition,
                };
                let types: Option<String> = r.get(12)?;
                Ok(ScanList {
                    id: r.get(0)?,
                    name: r.get(1)?,
                    automatic: r.get(2)?,
                    admits,
                    session_id: r.get(6)?,
                    session_title: r.get(7)?,
                    session_starts_at_ms: r.get(8)?,
                    session_ends_at_ms: r.get(9)?,
                    place_name: r.get(10)?,
                    session_cancelled: r.get(11)?,
                    type_short_ids: types.and_then(|t| serde_json::from_str(&t).ok()),
                    valid_from_ms: r.get(13)?,
                    valid_until_ms: r.get(14)?,
                    fast_mode: r.get(15)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(out)
    }

    /// Turn the manual offline switch on or off: on, every scan is decided on the device and
    /// queued.
    pub fn set_offline(&self, offline: bool) {
        lock(&self.mode).set_offline(offline);
    }
}

fn expires_at(conn: &Connection) -> Result<Option<i64>> {
    let Some((d, _, paired_at)) = device(conn)? else {
        return Ok(None);
    };
    if let Some(e) = d.expires_at_ms {
        return Ok(Some(e));
    }
    let last: Option<i64> = meta(conn, "lastSyncAt")?.and_then(|s| s.parse().ok());
    Ok(Some(
        last.unwrap_or(paired_at).max(paired_at) + DATELESS_EXPIRY_MS,
    ))
}
