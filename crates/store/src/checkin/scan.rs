//! A scan, online first or on the device (CONTRACT.md, "Check-in"; design H, "How a scan is
//! decided"), its undo, search and counts.
//!
//! [`CheckIn::begin_scan`] makes the scan's nonce first. Online, it answers the request to send
//! with the 800 ms timeout; the app hands the answer to [`CheckIn::finish_scan`], or reports no
//! answer with [`CheckIn::finish_scan_unanswered`], which decides on the device with the same
//! nonce and queues the admission, so a server that committed just after the timeout records one
//! scan. Local-first, offline or on a fast-mode list it decides on the device at once.
//!
//! On the device the decision reads the store: the edition, its keys and types, the list, the
//! revoked seeds, the synced ticket whose current seed is the secret's (`names` devices), and the
//! ticket's earlier scans on the list that stand, found through every seed the ticket had. A
//! ticket the device holds gets the full check; any other is checked by its signature and signed
//! fields. An `ok` records the admission and queues it for upload.

use std::collections::{BTreeMap, HashSet};

use openodeon_core::checkin::{self as core, Outcome, TicketState, TypeKind};
use openodeon_core::ticket::{self, PublicKey, Scope, base64url};
use openodeon_core::time;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Deserialize;
use serde_json::json;

use super::mode::{LocalReason, Recent, ScanPath, is_repeat};
use super::sync::{invalid_answer, query_value};
use super::{
    CheckIn, CheckInError, Method, Profile, Request, Response, Result, UNDO_MS, device, iso, lock,
    meta, ms,
};

/// An earlier scan: when, and by which device (`name (gate)`, or `admin`).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PriorScan {
    pub at_ms: i64,
    pub device: String,
}

/// Where a result was decided.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Decided {
    /// By the server.
    Online,
    /// On the device: why.
    Local(LocalReason),
}

/// Everything the result screen shows.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ScanResult {
    pub outcome: Outcome,
    pub decided: Decided,
    /// The scan's nonce: what [`CheckIn::begin_undo`] takes for an `ok`.
    pub nonce: String,
    /// An admission was recorded: by the server, or on the device and queued.
    pub recorded: bool,
    /// Waiting for upload.
    pub queued: bool,
    pub ticket_id: Option<String>,
    pub seed: Option<String>,
    pub type_short_id: Option<u16>,
    pub type_name: Option<String>,
    /// What staff check at the door ("check student card"): the result stays until dismissed.
    pub check_in_text: Option<String>,
    pub session_id: Option<String>,
    pub session_title: Option<String>,
    /// `names` devices only.
    pub holder_name: Option<String>,
    /// `names` devices only.
    pub order_code: Option<String>,
    /// On `already_used`: the earliest scan that stands.
    pub first_scan: Option<PriorScan>,
    /// On `already_used`: how many scans stand.
    pub scan_count: u32,
}

/// A scan waiting for the server's answer. Hand it back to [`CheckIn::finish_scan`].
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PendingScan {
    /// The QR code's text; none for a check-in by ticket (search).
    pub secret: Option<String>,
    pub ticket_id: Option<String>,
    pub list_id: String,
    pub nonce: String,
    pub at_ms: i64,
}

/// What [`CheckIn::begin_scan`] answers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ScanStart {
    /// The same secret within 2.5 s of its result: show nothing new.
    Ignored,
    /// Decided on the device.
    Decided(ScanResult),
    /// Send `request` (800 ms), then [`CheckIn::finish_scan`] or
    /// [`CheckIn::finish_scan_unanswered`] with `pending`.
    Ask {
        pending: PendingScan,
        request: Request,
    },
}

/// What an undo did.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum UndoResult {
    /// The server undid it.
    Undone,
    /// Undone on the device, the undo queued for upload.
    Queued,
    AlreadyUndone,
    /// Not one of this device's scans.
    NotFound,
    /// More than 15 minutes after the scan.
    TooLate,
}

/// What [`CheckIn::begin_undo`] answers.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum UndoStart {
    Done(UndoResult),
    /// Send `request`, then [`CheckIn::finish_undo`] or [`CheckIn::finish_undo_unanswered`].
    Ask {
        request: Request,
    },
}

/// One of this device's scans.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct OwnScan {
    pub nonce: String,
    pub list_id: String,
    pub at_ms: i64,
    /// Absent while the device cannot map its seed to a ticket.
    pub ticket_id: Option<String>,
}

/// A ticket found by name or order code.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TicketMatch {
    pub ticket_id: String,
    /// `valid`, `cancelled` or `blocked`.
    pub state: String,
    pub type_short_id: u16,
    pub type_name: Option<String>,
    pub check_in_text: Option<String>,
    pub session_id: Option<String>,
    pub session_title: Option<String>,
    pub holder_name: Option<String>,
    pub order_code: Option<String>,
    /// Its scans on the list that stand.
    pub scans: Vec<PriorScan>,
}

/// One type's counts on a list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TypeCount {
    pub type_short_id: u16,
    pub name: Option<String>,
    pub admitted: u32,
    /// The valid tickets of the type the list admits; none when unknown (a `gate` device's own
    /// count).
    pub expected: Option<u32>,
}

/// A list's counts: the server's (`GET …/counts`), or the device's own.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ListCounts {
    pub list_id: String,
    pub admitted: u32,
    pub expected: Option<u32>,
    pub types: Vec<TypeCount>,
}

/// A new nonce: 16 random bytes, 22 base64url characters.
pub fn new_nonce() -> Result<String> {
    let mut b = [0u8; 16];
    getrandom::fill(&mut b).map_err(|e| CheckInError::Storage(format!("no randomness: {e}")))?;
    Ok(base64url::encode(&b))
}

fn outcome(s: &str) -> Outcome {
    match s {
        "ok" => Outcome::Ok,
        "already_used" => Outcome::AlreadyUsed,
        "cancelled" => Outcome::Cancelled,
        "blocked" => Outcome::Blocked,
        "revoked" => Outcome::Revoked,
        "wrong_list" => Outcome::WrongList,
        "not_yet_valid" => Outcome::NotYetValid,
        "expired" => Outcome::Expired,
        "test" => Outcome::Test,
        _ => Outcome::Unknown,
    }
}

/// A list as the decision reads it, with what search and counts need.
struct ListRow {
    admits: core::Admits,
    type_short_ids: Option<Vec<u16>>,
    valid_from: Option<i64>,
    valid_until: Option<i64>,
    fast_mode: bool,
}

fn list_row(conn: &Connection, list_id: &str) -> Result<ListRow> {
    let row = conn
        .query_row(
            "SELECT admits, day, session_short_id, type_short_ids, valid_from, valid_until,
               fast_mode FROM lists WHERE id = ?1",
            [list_id],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, Option<String>>(1)?,
                    r.get::<_, Option<u32>>(2)?,
                    r.get::<_, Option<String>>(3)?,
                    r.get::<_, Option<i64>>(4)?,
                    r.get::<_, Option<i64>>(5)?,
                    r.get::<_, bool>(6)?,
                ))
            },
        )
        .optional()?
        .ok_or_else(|| CheckInError::InvalidInput(format!("`{list_id}` is not a synced list")))?;
    let admits = match row.0.as_str() {
        "day" => core::Admits::Day(
            row.1
                .as_deref()
                .and_then(time::parse_date)
                .ok_or_else(|| CheckInError::InvalidInput("a list's day".into()))?,
        ),
        "session" => core::Admits::Session(row.2.unwrap_or(0)),
        _ => core::Admits::Edition,
    };
    Ok(ListRow {
        admits,
        type_short_ids: row.3.and_then(|t| serde_json::from_str(&t).ok()),
        valid_from: row.4,
        valid_until: row.5,
        fast_mode: row.6,
    })
}

struct TypeRow {
    kind: TypeKind,
    scope: String,
    name: String,
    check_in_text: Option<String>,
}

fn types(conn: &Connection) -> Result<BTreeMap<u16, TypeRow>> {
    let mut stmt = conn.prepare("SELECT short_id, kind, scope, name, check_in_text FROM types")?;
    let out = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, u16>(0)?,
                TypeRow {
                    kind: if r.get::<_, String>(1)? == "addon" {
                        TypeKind::Addon
                    } else {
                        TypeKind::Admission
                    },
                    scope: r.get(2)?,
                    name: r.get(3)?,
                    check_in_text: r.get(4)?,
                },
            ))
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(out)
}

/// Whether a list takes a ticket of this type and session, as far as the device can tell without
/// its secret (search and expected counts): the decision's checks 5 and 6.
fn list_takes(list: &ListRow, ty: Option<&TypeRow>, short: u16, session: Option<u32>) -> bool {
    let Some(ty) = ty else { return false };
    let typed = match &list.type_short_ids {
        Some(ids) => ids.contains(&short),
        None => ty.kind == TypeKind::Admission,
    };
    let scoped = match list.admits {
        core::Admits::Session(id) => ty.scope == "session" && session == Some(id),
        _ => ty.scope != "session",
    };
    typed && scoped
}

/// The session a short id names: its id and title.
fn session_by_short(conn: &Connection, short: u32) -> Result<Option<(String, Option<String>)>> {
    Ok(conn
        .query_row(
            "SELECT id, title FROM sessions WHERE short_id = ?1",
            [short],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()?)
}

/// The scans that stand on list ?1 of the ticket ?2, of the seed ?3 or of any seed the ticket
/// had. One select each, as an `OR` of them reads every scan of the list; the rowid keeps two
/// scans apart and makes one that several selects find one row.
const PRIOR_SCANS: &str = "SELECT at, device FROM (
       SELECT rowid, at, device FROM scans WHERE list_id = ?1 AND undone = 0 AND ticket_id = ?2
       UNION
       SELECT rowid, at, device FROM scans WHERE list_id = ?1 AND undone = 0 AND seed = ?3
       UNION
       SELECT rowid, at, device FROM scans WHERE list_id = ?1 AND undone = 0
         AND seed IN (SELECT seed FROM seeds WHERE ticket_id = ?2))
     ORDER BY at";

/// The earlier scans that stand on `list` of the ticket `ticket` (when mapped) or the seed.
fn prior_scans(
    conn: &Connection,
    list: &str,
    ticket: Option<&str>,
    seed: Option<&str>,
) -> Result<Vec<PriorScan>> {
    let mut stmt = conn.prepare(PRIOR_SCANS)?;
    let out = stmt
        .query_map(params![list, ticket, seed], |r| {
            Ok(PriorScan {
                at_ms: r.get(0)?,
                device: r.get(1)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    Ok(out)
}

struct Held {
    id: String,
    state: String,
    type_short_id: u16,
    session_short_id: Option<u32>,
    holder_name: Option<String>,
    order_code: String,
}

fn held_ticket(conn: &Connection, by: &str, value: &str) -> Result<Option<Held>> {
    Ok(conn
        .query_row(
            &format!(
                "SELECT id, state, type_short_id, session_short_id, holder_name, order_code
                 FROM tickets WHERE {by} = ?1"
            ),
            [value],
            |r| {
                Ok(Held {
                    id: r.get(0)?,
                    state: r.get(1)?,
                    type_short_id: r.get(2)?,
                    session_short_id: r.get(3)?,
                    holder_name: r.get(4)?,
                    order_code: r.get(5)?,
                })
            },
        )
        .optional()?)
}

/// Record an own admission, and queue it when the server does not have it. False when a scan
/// with this nonce is held already.
#[allow(clippy::too_many_arguments)]
fn record(
    conn: &Connection,
    nonce: &str,
    id: Option<&str>,
    ticket: Option<&str>,
    seed: Option<&str>,
    type_short_id: Option<u16>,
    list: &str,
    at: i64,
    device: &str,
    queue: Option<&str>,
) -> Result<bool> {
    let added = conn.execute(
        "INSERT OR IGNORE INTO scans (id, nonce, ticket_id, seed, type_short_id, list_id, at,
           device, own, undone) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, 1, 0)",
        params![id, nonce, ticket, seed, type_short_id, list, at, device],
    )? == 1;
    if added && let Some(secret) = queue {
        conn.execute(
            "INSERT INTO queue (kind, nonce, list_id, secret, at) VALUES ('scan', ?1, ?2, ?3, ?4)",
            params![nonce, list, secret, at],
        )?;
    }
    Ok(added)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScanTicketJson {
    id: String,
    type_short_id: u16,
    type_name: Option<String>,
    check_in_text: Option<String>,
    session_id: Option<String>,
    session_title: Option<String>,
    holder_name: Option<String>,
    order_code: Option<String>,
}

#[derive(Deserialize)]
struct PriorJson {
    at: String,
    device: String,
}

impl PriorJson {
    fn prior(&self) -> PriorScan {
        PriorScan {
            at_ms: ms(&self.at).unwrap_or(0),
            device: self.device.clone(),
        }
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScanResultJson {
    outcome: String,
    #[serde(default)]
    recorded: bool,
    scan_id: Option<String>,
    seed: Option<String>,
    ticket: Option<ScanTicketJson>,
    first_scan: Option<PriorJson>,
    scan_count: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SearchItemJson {
    #[serde(flatten)]
    ticket: ScanTicketJson,
    state: String,
    #[serde(default)]
    scans: Vec<PriorJson>,
}

#[derive(Deserialize)]
struct SearchJson {
    items: Vec<SearchItemJson>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TypeCountJson {
    type_short_id: u16,
    admitted: u32,
    expected: u32,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct CountsJson {
    list_id: String,
    admitted: u32,
    expected: u32,
    types: Vec<TypeCountJson>,
}

#[derive(Deserialize)]
struct UndoJson {
    result: String,
}

fn locale_query(conn: &Connection) -> Result<String> {
    Ok(meta(conn, "locale")?
        .map(|l| format!("?locale={}", query_value(&l)))
        .unwrap_or_default())
}

impl CheckIn {
    /// A scanned QR code on list `list_id` at `now`. Throws [`CheckInError::NotPaired`],
    /// [`CheckInError::Unpaired`] when the device's expiry passed (wiped now), and
    /// [`CheckInError::InvalidInput`] for a list the device did not sync.
    pub fn begin_scan(&self, secret: &str, list_id: &str, now_ms: i64) -> Result<ScanStart> {
        self.paired(now_ms)?;
        {
            let mut recent = lock(&self.recent);
            if is_repeat(recent.as_ref(), secret, now_ms) {
                return Ok(ScanStart::Ignored);
            }
            *recent = Some(Recent {
                secret: secret.to_string(),
                at_ms: now_ms,
            });
        }
        let fast = list_row(&lock(&self.conn), list_id)?.fast_mode;
        let nonce = new_nonce()?;
        let path = lock(&self.mode).path(now_ms, fast);
        match path {
            ScanPath::Local(reason) => Ok(ScanStart::Decided(
                self.decide_local(secret, list_id, &nonce, now_ms, reason)?,
            )),
            ScanPath::Online => {
                let pending = PendingScan {
                    secret: Some(secret.to_string()),
                    ticket_id: None,
                    list_id: list_id.to_string(),
                    nonce,
                    at_ms: now_ms,
                };
                let request = self.scan_request(&pending)?;
                Ok(ScanStart::Ask { pending, request })
            }
        }
    }

    /// Check in a ticket found by search (`names` devices), online only: the device holds no
    /// secret to decide on. Send the request, then [`CheckIn::finish_scan`].
    pub fn begin_ticket_check_in(
        &self,
        ticket_id: &str,
        list_id: &str,
        now_ms: i64,
    ) -> Result<(PendingScan, Request)> {
        let device = self.paired(now_ms)?;
        if device.profile != Profile::Names {
            return Err(CheckInError::NamesOnly);
        }
        list_row(&lock(&self.conn), list_id)?;
        let pending = PendingScan {
            secret: None,
            ticket_id: Some(ticket_id.to_string()),
            list_id: list_id.to_string(),
            nonce: new_nonce()?,
            at_ms: now_ms,
        };
        let request = self.scan_request(&pending)?;
        Ok((pending, request))
    }

    fn scan_request(&self, p: &PendingScan) -> Result<Request> {
        let conn = lock(&self.conn);
        let api = device(&conn)?.ok_or(CheckInError::NotPaired)?.1;
        let mut body = json!({ "listId": p.list_id, "nonce": p.nonce, "at": iso(p.at_ms) });
        match (&p.secret, &p.ticket_id) {
            (Some(s), _) => body["secret"] = s.as_str().into(),
            (None, Some(t)) => body["ticketId"] = t.as_str().into(),
            (None, None) => return Err(CheckInError::InvalidInput("nothing to scan".into())),
        }
        Ok(Request {
            method: Method::Post,
            url: format!("{}/checkin/device/scans{}", api, locale_query(&conn)?),
            body: Some(body.to_string()),
            authorized: true,
            timeout_ms: Some(super::ONLINE_TIMEOUT_MS),
        })
    }

    /// The server's answer to a scan. A `429` or `5xx` counts as no answer: the scan is decided
    /// on the device with its nonce. A `401` about the device wipes and throws
    /// [`CheckInError::Unpaired`]; another refusal throws.
    pub fn finish_scan(
        &self,
        pending: &PendingScan,
        response: &Response,
        now_ms: i64,
    ) -> Result<ScanResult> {
        match self.answer(response) {
            Ok(()) => {}
            Err(CheckInError::Unreachable(_)) => {
                return self.finish_scan_unanswered(pending, now_ms);
            }
            Err(e) => {
                lock(&self.mode).answered();
                return Err(e);
            }
        }
        lock(&self.mode).answered();
        self.touch_recent(pending, now_ms);
        let r: ScanResultJson =
            serde_json::from_str(&response.body).map_err(|e| invalid_answer("scan", e))?;
        let o = outcome(&r.outcome);
        let conn = lock(&self.conn);
        let (dev, _, _) = device(&conn)?.ok_or(CheckInError::NotPaired)?;
        let t = r.ticket.as_ref();
        let type_short_id = t.map(|t| t.type_short_id);
        if r.recorded && o == Outcome::Ok {
            let tx = conn.unchecked_transaction()?;
            if let (Some(seed), Some(t)) = (&r.seed, t) {
                super::sync::SeedMapper::new(&tx)?.map(seed, &t.id, true)?;
            }
            let added = record(
                &tx,
                &pending.nonce,
                r.scan_id.as_deref(),
                t.map(|t| t.id.as_str()),
                r.seed.as_deref(),
                type_short_id,
                &pending.list_id,
                pending.at_ms,
                &dev.label(),
                None,
            )?;
            if !added && let Some(id) = &r.scan_id {
                tx.execute(
                    "UPDATE scans SET id = ?2 WHERE nonce = ?1 AND id IS NULL
                       AND NOT EXISTS (SELECT 1 FROM scans WHERE id = ?2)",
                    [&pending.nonce, id],
                )?;
            }
            tx.commit()?;
        }
        let types = types(&conn)?;
        let local = type_short_id.and_then(|s| types.get(&s));
        Ok(ScanResult {
            outcome: o,
            decided: Decided::Online,
            nonce: pending.nonce.clone(),
            recorded: r.recorded,
            queued: false,
            ticket_id: t.map(|t| t.id.clone()),
            seed: r.seed.clone(),
            type_short_id,
            type_name: t
                .and_then(|t| t.type_name.clone())
                .or_else(|| local.map(|l| l.name.clone())),
            check_in_text: t
                .and_then(|t| t.check_in_text.clone())
                .or_else(|| local.and_then(|l| l.check_in_text.clone())),
            session_id: t.and_then(|t| t.session_id.clone()),
            session_title: t.and_then(|t| t.session_title.clone()),
            holder_name: t.and_then(|t| t.holder_name.clone()),
            order_code: t.and_then(|t| t.order_code.clone()),
            first_scan: r.first_scan.as_ref().map(PriorJson::prior),
            scan_count: r.scan_count.unwrap_or(0),
        })
    }

    /// The scan got no answer in time (or none at all): decided on the device with the same
    /// nonce, its admission queued. A check-in by ticket cannot be: it throws
    /// [`CheckInError::Unreachable`].
    pub fn finish_scan_unanswered(&self, pending: &PendingScan, now_ms: i64) -> Result<ScanResult> {
        lock(&self.mode).missed(now_ms);
        let Some(secret) = &pending.secret else {
            return Err(CheckInError::Unreachable(None));
        };
        self.touch_recent(pending, now_ms);
        self.decide_local(
            secret,
            &pending.list_id,
            &pending.nonce,
            pending.at_ms,
            LocalReason::NoAnswer,
        )
    }

    fn touch_recent(&self, pending: &PendingScan, now_ms: i64) {
        if let Some(secret) = &pending.secret {
            *lock(&self.recent) = Some(Recent {
                secret: secret.clone(),
                at_ms: now_ms,
            });
        }
    }

    /// Decide a scan on the device from the store, and record and queue an `ok`.
    pub fn decide_local(
        &self,
        secret: &str,
        list_id: &str,
        nonce: &str,
        now_ms: i64,
        reason: LocalReason,
    ) -> Result<ScanResult> {
        let mut conn = lock(&self.conn);
        let (dev, _, _) = device(&conn)?.ok_or(CheckInError::NotPaired)?;
        let tx = conn.transaction()?;
        let edition = tx
            .query_row(
                "SELECT id, time_zone, day_starts_at, starts_on FROM edition",
                [],
                |r| {
                    Ok((
                        r.get::<_, String>(0)?,
                        r.get::<_, String>(1)?,
                        r.get::<_, Option<String>>(2)?,
                        r.get::<_, Option<String>>(3)?,
                    ))
                },
            )
            .optional()?
            .ok_or_else(|| CheckInError::InvalidInput("no sync yet: sync first".into()))?;
        let edition = core::Edition {
            id: ticket::parse_uuid(&edition.0)
                .ok_or_else(|| CheckInError::InvalidInput("the edition id".into()))?,
            time_zone: time::time_zone(&edition.1)
                .ok_or_else(|| CheckInError::InvalidInput("the edition's time zone".into()))?,
            day_starts_at: match edition.2.as_deref() {
                Some(s) => time::parse_local_time(s)
                    .ok_or_else(|| CheckInError::InvalidInput("`dayStartsAt`".into()))?,
                None => time::Time::midnight(),
            },
            starts_on: edition.3.as_deref().and_then(time::parse_date),
        };
        let list = list_row(&tx, list_id)?;
        let keys: Vec<PublicKey> = {
            let mut stmt = tx.prepare("SELECT kid, public_key FROM keys")?;
            stmt.query_map([], |r| Ok((r.get::<_, u8>(0)?, r.get::<_, String>(1)?)))?
                .filter_map(|k| {
                    let (kid, key) = k.ok()?;
                    Some(PublicKey {
                        kid,
                        key: base64url::decode_array(&key)?,
                    })
                })
                .collect()
        };
        let types = types(&tx)?;
        let core_types: Vec<core::TicketType> = types
            .iter()
            .map(|(&short_id, t)| core::TicketType {
                short_id,
                kind: t.kind,
            })
            .collect();

        let parsed = ticket::parse(secret).ok();
        let seed = parsed.as_ref().map(|p| base64url::encode(&p.ticket.seed));
        let held = match &seed {
            Some(s) => held_ticket(&tx, "seed", s)?,
            None => None,
        };
        let ticket_id: Option<String> = match &seed {
            Some(s) => tx
                .query_row("SELECT ticket_id FROM seeds WHERE seed = ?1", [s], |r| {
                    r.get(0)
                })
                .optional()?,
            None => None,
        }
        .or_else(|| held.as_ref().map(|h| h.id.clone()));
        let scans = prior_scans(&tx, list_id, ticket_id.as_deref(), seed.as_deref())?;
        let mut revoked = HashSet::new();
        if let (Some(p), Some(s)) = (&parsed, &seed) {
            let is: bool = tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM revoked WHERE seed = ?1)",
                [s],
                |r| r.get(0),
            )?;
            if is {
                revoked.insert(p.ticket.seed);
            }
        }
        let record_in = held.as_ref().map(|h| core::Record {
            state: match h.state.as_str() {
                "cancelled" => TicketState::Cancelled,
                "blocked" => TicketState::Blocked,
                _ => TicketState::Valid,
            },
            type_short_id: h.type_short_id,
            session_short_id: h.session_short_id,
        });
        let core_scans: Vec<core::Scan> = scans
            .iter()
            .filter_map(|s| {
                Some(core::Scan {
                    at: time::from_epoch_ms(s.at_ms)?,
                    device: s.device.clone(),
                })
            })
            .collect();
        let core_list = core::List {
            admits: list.admits,
            type_short_ids: list.type_short_ids.clone(),
            valid_from: list.valid_from.and_then(time::from_epoch_ms),
            valid_until: list.valid_until.and_then(time::from_epoch_ms),
        };
        let now = time::from_epoch_ms(now_ms)
            .ok_or_else(|| CheckInError::InvalidInput("`now` out of range".into()))?;
        let d = core::decide(&core::Input {
            secret,
            now,
            edition: &edition,
            keys: &keys,
            list: &core_list,
            record: record_in.as_ref(),
            scans: &core_scans,
            revoked: &revoked,
            types: &core_types,
        })
        // A `days` ticket for an edition without dates: nothing a door can admit.
        .unwrap_or(core::Decision {
            outcome: Outcome::Unknown,
            seed: None,
            type_short_id: None,
            first_scan: None,
            scan_count: 0,
        });

        let mut recorded = false;
        if d.outcome == Outcome::Ok {
            recorded = record(
                &tx,
                nonce,
                None,
                ticket_id.as_deref(),
                seed.as_deref(),
                d.type_short_id,
                list_id,
                now_ms,
                &dev.label(),
                Some(secret),
            )?;
        }
        let session_short = held.as_ref().and_then(|h| h.session_short_id).or(
            match parsed.as_ref().map(|p| p.ticket.scope) {
                Some(Scope::Session { session_short_id }) => Some(session_short_id),
                _ => None,
            },
        );
        let session = match session_short.filter(|_| d.seed.is_some()) {
            Some(s) => session_by_short(&tx, s)?,
            None => None,
        };
        let ty = d.type_short_id.and_then(|s| types.get(&s));
        let names = dev.profile == Profile::Names;
        let queued: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM queue WHERE kind = 'scan' AND nonce = ?1)",
            [nonce],
            |r| r.get(0),
        )?;
        tx.commit()?;
        let verified = d.seed.is_some();
        Ok(ScanResult {
            outcome: d.outcome,
            decided: Decided::Local(reason),
            nonce: nonce.to_string(),
            recorded: recorded || (d.outcome == Outcome::Ok && queued),
            queued,
            ticket_id: ticket_id.filter(|_| verified),
            seed: d.seed.map(|s| base64url::encode(&s)),
            type_short_id: d.type_short_id,
            type_name: ty.map(|t| t.name.clone()),
            check_in_text: ty.and_then(|t| t.check_in_text.clone()),
            session_id: session.as_ref().map(|s| s.0.clone()),
            session_title: session.and_then(|s| s.1),
            holder_name: held
                .as_ref()
                .filter(|_| names && verified)
                .and_then(|h| h.holder_name.clone()),
            order_code: held
                .as_ref()
                .filter(|_| names && verified)
                .map(|h| h.order_code.clone()),
            first_scan: d.first_scan.map(|s| PriorScan {
                at_ms: s.at.as_millisecond(),
                device: s.device,
            }),
            scan_count: d.scan_count,
        })
    }

    /// Undo one of this device's scans by its nonce, within 15 minutes of it. Offline,
    /// local-first, or while the scan itself waits for upload, it is undone on the device and
    /// the undo queued.
    pub fn begin_undo(&self, nonce: &str, now_ms: i64) -> Result<UndoStart> {
        self.paired(now_ms)?;
        let conn = lock(&self.conn);
        let scan: Option<(i64, bool)> = conn
            .query_row(
                "SELECT at, undone FROM scans WHERE nonce = ?1 AND own = 1",
                [nonce],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let Some((at, undone)) = scan else {
            return Ok(UndoStart::Done(UndoResult::NotFound));
        };
        if undone {
            return Ok(UndoStart::Done(UndoResult::AlreadyUndone));
        }
        if now_ms - at > UNDO_MS {
            return Ok(UndoStart::Done(UndoResult::TooLate));
        }
        let waiting: bool = conn.query_row(
            "SELECT EXISTS (SELECT 1 FROM queue WHERE kind = 'scan' AND nonce = ?1)",
            [nonce],
            |r| r.get(0),
        )?;
        let path = lock(&self.mode).path(now_ms, false);
        if waiting || path != ScanPath::Online {
            queue_undo(&conn, nonce, now_ms)?;
            return Ok(UndoStart::Done(UndoResult::Queued));
        }
        let api = device(&conn)?.ok_or(CheckInError::NotPaired)?.1;
        Ok(UndoStart::Ask {
            request: Request {
                method: Method::Post,
                url: format!("{api}/checkin/device/undo"),
                body: Some(json!({ "nonce": nonce }).to_string()),
                authorized: true,
                timeout_ms: Some(super::ONLINE_TIMEOUT_MS),
            },
        })
    }

    /// The server's answer to an undo. A `429` or `5xx` counts as no answer: the undo is queued.
    pub fn finish_undo(&self, nonce: &str, response: &Response, now_ms: i64) -> Result<UndoResult> {
        match self.answer(response) {
            Ok(()) => {}
            Err(CheckInError::Unreachable(_)) => {
                return self.finish_undo_unanswered(nonce, now_ms);
            }
            Err(e) => return Err(e),
        }
        lock(&self.mode).answered();
        let r: UndoJson =
            serde_json::from_str(&response.body).map_err(|e| invalid_answer("undo", e))?;
        let result = match r.result.as_str() {
            "undone" => UndoResult::Undone,
            "already_undone" => UndoResult::AlreadyUndone,
            "too_late" => UndoResult::TooLate,
            _ => UndoResult::NotFound,
        };
        if matches!(result, UndoResult::Undone | UndoResult::AlreadyUndone) {
            lock(&self.conn).execute("UPDATE scans SET undone = 1 WHERE nonce = ?1", [nonce])?;
        }
        Ok(result)
    }

    /// The undo got no answer: undone on the device and queued.
    pub fn finish_undo_unanswered(&self, nonce: &str, now_ms: i64) -> Result<UndoResult> {
        lock(&self.mode).missed(now_ms);
        queue_undo(&lock(&self.conn), nonce, now_ms)?;
        Ok(UndoResult::Queued)
    }

    /// This device's scans that may still be undone (within 15 minutes, standing), newest first.
    pub fn undoable(&self, now_ms: i64) -> Result<Vec<OwnScan>> {
        let conn = lock(&self.conn);
        let mut stmt = conn.prepare(
            "SELECT nonce, list_id, at, ticket_id FROM scans
             WHERE own = 1 AND undone = 0 AND nonce IS NOT NULL AND at >= ?1
             ORDER BY at DESC",
        )?;
        let out = stmt
            .query_map([now_ms - UNDO_MS], |r| {
                Ok(OwnScan {
                    nonce: r.get(0)?,
                    list_id: r.get(1)?,
                    at_ms: r.get(2)?,
                    ticket_id: r.get(3)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        Ok(out)
    }

    /// Tickets by holder's name (any case, 2 characters at least) or order code, at most `limit`,
    /// from what the device synced (`names` devices only), with their scans on `list_id`. With a
    /// list, only the tickets it takes by type and session.
    pub fn search(&self, list_id: &str, query: &str, limit: u32) -> Result<Vec<TicketMatch>> {
        let conn = lock(&self.conn);
        let (dev, _, _) = device(&conn)?.ok_or(CheckInError::NotPaired)?;
        if dev.profile != Profile::Names {
            return Err(CheckInError::NamesOnly);
        }
        let q = query.trim();
        if q.chars().count() < 2 {
            return Ok(vec![]);
        }
        let list = list_row(&conn, list_id)?;
        let types = types(&conn)?;
        let mut stmt = conn.prepare(
            "SELECT id, state, type_short_id, session_short_id, holder_name, order_code
             FROM tickets WHERE instr(name_key, ?1) > 0 OR order_code = ?2 COLLATE NOCASE
             ORDER BY holder_name COLLATE NOCASE, id",
        )?;
        let rows: Vec<Held> = stmt
            .query_map(params![q.to_lowercase(), q], |r| {
                Ok(Held {
                    id: r.get(0)?,
                    state: r.get(1)?,
                    type_short_id: r.get(2)?,
                    session_short_id: r.get(3)?,
                    holder_name: r.get(4)?,
                    order_code: r.get(5)?,
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        let mut out = Vec::new();
        for h in rows {
            if out.len() >= limit as usize {
                break;
            }
            let ty = types.get(&h.type_short_id);
            if !list_takes(&list, ty, h.type_short_id, h.session_short_id) {
                continue;
            }
            let session = match h.session_short_id {
                Some(s) => session_by_short(&conn, s)?,
                None => None,
            };
            out.push(TicketMatch {
                scans: prior_scans(&conn, list_id, Some(&h.id), None)?,
                ticket_id: h.id,
                state: h.state,
                type_short_id: h.type_short_id,
                type_name: ty.map(|t| t.name.clone()),
                check_in_text: ty.and_then(|t| t.check_in_text.clone()),
                session_id: session.as_ref().map(|s| s.0.clone()),
                session_title: session.and_then(|s| s.1),
                holder_name: h.holder_name,
                order_code: Some(h.order_code),
            });
        }
        Ok(out)
    }

    /// The server's search (`GET …/device/search`): fresher than [`CheckIn::search`].
    pub fn search_request(&self, list_id: &str, query: &str) -> Result<Request> {
        let conn = lock(&self.conn);
        let (dev, api, _) = device(&conn)?.ok_or(CheckInError::NotPaired)?;
        if dev.profile != Profile::Names {
            return Err(CheckInError::NamesOnly);
        }
        let mut url = format!(
            "{api}/checkin/device/search?list={}&q={}",
            query_value(list_id),
            query_value(query.trim())
        );
        if let Some(l) = meta(&conn, "locale")? {
            url.push_str(&format!("&locale={}", query_value(&l)));
        }
        Ok(Request {
            method: Method::Get,
            url,
            body: None,
            authorized: true,
            timeout_ms: None,
        })
    }

    /// Read the server's search answer.
    pub fn apply_search(&self, response: &Response) -> Result<Vec<TicketMatch>> {
        self.answer(response)?;
        let s: SearchJson =
            serde_json::from_str(&response.body).map_err(|e| invalid_answer("search", e))?;
        Ok(s.items
            .into_iter()
            .map(|i| TicketMatch {
                ticket_id: i.ticket.id,
                state: i.state,
                type_short_id: i.ticket.type_short_id,
                type_name: i.ticket.type_name,
                check_in_text: i.ticket.check_in_text,
                session_id: i.ticket.session_id,
                session_title: i.ticket.session_title,
                holder_name: i.ticket.holder_name,
                order_code: i.ticket.order_code,
                scans: i.scans.iter().map(PriorJson::prior).collect(),
            })
            .collect())
    }

    /// A list's counts from what the device holds: the tickets admitted (scans that stand),
    /// per type when the device knows the type; the expected ones only on a `names` device.
    pub fn counts(&self, list_id: &str) -> Result<ListCounts> {
        let conn = lock(&self.conn);
        let (dev, _, _) = device(&conn)?.ok_or(CheckInError::NotPaired)?;
        let list = list_row(&conn, list_id)?;
        let types = types(&conn)?;
        let names = dev.profile == Profile::Names;
        let mut per_type: BTreeMap<u16, (u32, u32)> = types
            .iter()
            .filter(|(s, t)| {
                list.type_short_ids
                    .as_ref()
                    .map_or(t.kind == TypeKind::Admission, |ids| ids.contains(s))
                    && match list.admits {
                        core::Admits::Session(_) => t.scope == "session",
                        _ => t.scope != "session",
                    }
            })
            .map(|(s, _)| (*s, (0, 0)))
            .collect();
        let mut stmt = conn.prepare(
            "SELECT coalesce(t.type_short_id, min(s.type_short_id))
             FROM scans s LEFT JOIN tickets t ON t.id = s.ticket_id
             WHERE s.list_id = ?1 AND s.undone = 0
             GROUP BY coalesce(s.ticket_id, 'seed:' || s.seed)",
        )?;
        let admitted: Vec<Option<u16>> = stmt
            .query_map([list_id], |r| r.get(0))?
            .collect::<rusqlite::Result<_>>()?;
        for t in admitted.iter().flatten() {
            per_type.entry(*t).or_default().0 += 1;
        }
        let mut expected = None;
        if names {
            let mut n = 0;
            let mut stmt = conn.prepare(
                "SELECT type_short_id, session_short_id FROM tickets WHERE state = 'valid'",
            )?;
            let rows: Vec<(u16, Option<u32>)> = stmt
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
                .collect::<rusqlite::Result<_>>()?;
            for (t, s) in rows {
                if list_takes(&list, types.get(&t), t, s) {
                    per_type.entry(t).or_default().1 += 1;
                    n += 1;
                }
            }
            expected = Some(n);
        }
        Ok(ListCounts {
            list_id: list_id.to_string(),
            admitted: admitted.len() as u32,
            expected,
            types: per_type
                .into_iter()
                .map(|(s, (a, e))| TypeCount {
                    type_short_id: s,
                    name: types.get(&s).map(|t| t.name.clone()),
                    admitted: a,
                    expected: names.then_some(e),
                })
                .collect(),
        })
    }

    /// The server's counts of a list (`GET …/device/lists/{id}/counts`), every device's.
    /// Its timeout is [`COUNTS_TIMEOUT_MS`](super::COUNTS_TIMEOUT_MS).
    pub fn counts_request(&self, list_id: &str) -> Result<Request> {
        let api = self.api()?.ok_or(CheckInError::NotPaired)?;
        Ok(Request {
            method: Method::Get,
            url: format!("{api}/checkin/device/lists/{}/counts", query_value(list_id)),
            body: None,
            authorized: true,
            timeout_ms: Some(super::COUNTS_TIMEOUT_MS),
        })
    }

    /// Read the server's counts, with the types' names from the store.
    pub fn apply_counts(&self, response: &Response) -> Result<ListCounts> {
        self.answer(response)?;
        let c: CountsJson =
            serde_json::from_str(&response.body).map_err(|e| invalid_answer("counts", e))?;
        let types = types(&lock(&self.conn))?;
        Ok(ListCounts {
            list_id: c.list_id,
            admitted: c.admitted,
            expected: Some(c.expected),
            types: c
                .types
                .into_iter()
                .map(|t| TypeCount {
                    type_short_id: t.type_short_id,
                    name: types.get(&t.type_short_id).map(|x| x.name.clone()),
                    admitted: t.admitted,
                    expected: Some(t.expected),
                })
                .collect(),
        })
    }
}

fn queue_undo(conn: &Connection, nonce: &str, now_ms: i64) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    tx.execute("UPDATE scans SET undone = 1 WHERE nonce = ?1", [nonce])?;
    tx.execute(
        "INSERT INTO queue (kind, nonce, at) VALUES ('undo', ?1, ?2)",
        params![nonce, now_ms],
    )?;
    tx.commit()?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn store() -> Connection {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(crate::schema::CHECKIN_MIGRATIONS[0])
            .unwrap();
        conn
    }

    #[test]
    fn prior_scans_are_each_found_once() {
        let conn = store();
        conn.execute_batch(
            "INSERT INTO seeds VALUES ('new', 't', 1), ('old', 't', 0);
             INSERT INTO scans (ticket_id, seed, list_id, at, device, own, undone) VALUES
               ('t', 'new', 'l', 20, 'A', 1, 0), ('t', NULL, 'l', 20, 'A', 0, 0),
               (NULL, 'old', 'l', 10, 'B', 1, 0), ('t', 'new', 'l', 5, 'C', 1, 1),
               ('t', 'new', 'other', 6, 'C', 1, 0), ('u', 'x', 'l', 7, 'C', 1, 0);",
        )
        .unwrap();
        let found = |ticket, seed| -> Vec<(i64, String)> {
            prior_scans(&conn, "l", ticket, seed)
                .unwrap()
                .into_iter()
                .map(|s| (s.at_ms, s.device))
                .collect()
        };
        let all = [(10, "B".into()), (20, "A".into()), (20, "A".into())];
        assert_eq!(found(Some("t"), Some("new")), all);
        assert_eq!(found(Some("t"), None), all);
        assert_eq!(found(None, Some("old")), [(10, "B".into())]);
    }

    #[test]
    fn prior_scans_read_no_other_scans() {
        let conn = store();
        let plan: Vec<String> = conn
            .prepare(&format!("EXPLAIN QUERY PLAN {PRIOR_SCANS}"))
            .unwrap()
            .query_map(["", "", ""], |r| r.get(3))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        let scans: Vec<&String> = plan.iter().filter(|p| p.contains(" scans ")).collect();
        assert_eq!(scans.len(), 3, "{plan:?}");
        for p in scans {
            assert!(
                p.contains("(list_id=? AND ticket_id=?)") || p.contains("(list_id=? AND seed=?)"),
                "{plan:?}"
            );
        }
    }
}
