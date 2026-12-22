//! Pairing, the sync round, and what the server's answers change in the store.
//!
//! A round uploads before it downloads: [`CheckIn::next_sync_step`] answers an upload while the
//! queue holds anything, then the download (`GET /checkin/device/sync`) while the round has not
//! received an answer without `more`, then [`SyncStep::Done`]. The app runs the step's request
//! and hands the answer to [`CheckIn::apply_upload`] or [`CheckIn::apply_sync`]; on a call that
//! fails it stops the round and starts another later ([`CheckIn::begin_sync`]).

use rusqlite::{Connection, Statement};
use serde::Deserialize;
use serde_json::{Value, json};

use super::{
    CheckIn, CheckInError, Device, Method, Profile, Request, Response, Result, UPLOAD_MAX,
    UnpairReason, device, iso, lock, meta, ms, set_meta,
};

/// What a pairing QR code holds.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PairingCode {
    /// The API's base, `…/v1`, without a trailing slash.
    pub api: String,
    /// The single-use code, `odeon_cp_…`.
    pub token: String,
}

/// The next call of a sync round.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum SyncStep {
    /// Upload these queued items (`items` of them, at most 500), then [`CheckIn::apply_upload`].
    Upload { request: Request, items: u32 },
    /// Download the changes, then [`CheckIn::apply_sync`].
    Download { request: Request },
    /// The round is complete.
    Done,
}

/// What an upload's answer did.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct UploadApplied {
    /// Scans the server recorded, or had already (`recorded`, `repeat`).
    pub recorded: u32,
    /// Scans the server could not take (`unknown_ticket`, `unknown_list`): they stay admitted on
    /// this device only.
    pub refused: u32,
    /// Undos the server applied, or had (`undone`, `already_undone`).
    pub undone: u32,
    /// Undos the server did not apply (`not_found`, `too_late`): the scan stands.
    pub undo_refused: u32,
    /// Items still queued.
    pub remaining: u32,
}

/// What a sync answer changed.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct SyncApplied {
    /// The device dropped the tickets and scans it held first.
    pub reset: bool,
    /// Another page waits: the round downloads again.
    pub more: bool,
    pub tickets: u32,
    pub scans: u32,
    pub revoked: u32,
    pub unrevoked: u32,
}

/// The body of a refusal: `{ "error": { "code" } }`.
pub(crate) fn error_code(body: &str) -> Option<String> {
    let v: Value = serde_json::from_str(body).ok()?;
    v.get("error")?.get("code")?.as_str().map(str::to_string)
}

/// Percent-encode a query value.
pub(crate) fn query_value(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for b in s.bytes() {
        if b.is_ascii_alphanumeric() || b"-_.~".contains(&b) {
            out.push(char::from(b));
        } else {
            out.push_str(&format!("%{b:02X}"));
        }
    }
    out
}

pub(crate) fn invalid_answer(what: &str, e: impl std::fmt::Display) -> CheckInError {
    CheckInError::InvalidAnswer(format!("{what}: {e}"))
}

/// The path of an invite link after the server's address: `{server}/scan/pair/{token}`.
const INVITE_PATH: &str = "/scan/pair/";
/// What the app's own scheme carries an invite link in: `openodeon-scan://pair?link={link}`.
const APP_LINK: &str = "openodeon-scan://pair?link=";

/// Read a pairing code, in any of the forms it reaches a phone in:
///
/// - the QR code's text, `{"openodeonScan":1,"api":…,"token":…}`;
/// - an invite link, `{server}/scan/pair/{token}`, whose API is `{server}/v1`;
/// - the address the invite link's page opens the app with, `openodeon-scan://pair?link={link}`.
pub fn parse_pairing_code(text: &str) -> Result<PairingCode> {
    let bad = |m: &str| CheckInError::InvalidInput(format!("not a pairing code: {m}"));
    let text = text.trim();
    if let Some(link) = text.strip_prefix(APP_LINK) {
        let link = percent_decoded(link).ok_or_else(|| bad("`link` is not readable"))?;
        return invite_link(&link);
    }
    if text.starts_with("https://") || text.starts_with("http://") {
        return invite_link(text);
    }
    let v: Value = serde_json::from_str(text).map_err(|_| bad("not JSON"))?;
    if v.get("openodeonScan").and_then(Value::as_u64) != Some(1) {
        return Err(bad("`openodeonScan` is not 1"));
    }
    let api = v
        .get("api")
        .and_then(Value::as_str)
        .filter(|a| a.starts_with("https://") || a.starts_with("http://"))
        .ok_or_else(|| bad("`api` is not an http(s) address"))?;
    let token = v
        .get("token")
        .and_then(Value::as_str)
        .filter(|t| t.starts_with("odeon_cp_"))
        .ok_or_else(|| bad("`token` is not a pairing token"))?;
    Ok(PairingCode {
        api: api.trim_end_matches('/').to_string(),
        token: token.to_string(),
    })
}

/// An invite link as a pairing code: the token is its last segment, the API beside its page.
fn invite_link(link: &str) -> Result<PairingCode> {
    let bad = |m: &str| CheckInError::InvalidInput(format!("not a pairing code: {m}"));
    let address = link.split(['?', '#']).next().unwrap_or_default();
    let (server, token) = address
        .rsplit_once(INVITE_PATH)
        .ok_or_else(|| bad("not an invite link"))?;
    let host = server
        .strip_prefix("https://")
        .or_else(|| server.strip_prefix("http://"))
        .ok_or_else(|| bad("the link is not an http(s) address"))?;
    if host.is_empty() || host.starts_with('/') {
        return Err(bad("the link names no server"));
    }
    let token = token.trim_end_matches('/');
    let plain = |b: u8| b.is_ascii_alphanumeric() || b == b'-' || b == b'_';
    if !token.starts_with("odeon_cp_") || !token.bytes().all(plain) {
        return Err(bad("the link holds no pairing token"));
    }
    Ok(PairingCode {
        api: format!("{server}/v1"),
        token: token.to_string(),
    })
}

/// A percent-encoded query value, decoded; `None` when it is not one or not UTF-8.
fn percent_decoded(s: &str) -> Option<String> {
    let bytes = s.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DeviceJson {
    id: String,
    event_id: String,
    edition_id: String,
    name: String,
    gate: Option<String>,
    profile: String,
    #[serde(default)]
    list_ids: Vec<String>,
    expires_at: Option<String>,
}

impl DeviceJson {
    fn device(self) -> Device {
        Device {
            id: self.id,
            event_id: self.event_id,
            edition_id: self.edition_id,
            name: self.name,
            gate: self.gate,
            profile: Profile::parse(&self.profile),
            list_ids: self.list_ids,
            expires_at_ms: self.expires_at.as_deref().and_then(ms),
        }
    }
}

#[derive(Deserialize)]
struct PairedJson {
    token: String,
    device: DeviceJson,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EditionJson {
    id: String,
    event_id: String,
    time_zone: String,
    day_starts_at: Option<String>,
    starts_on: Option<String>,
    ends_on: Option<String>,
    ends_at: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct KeyJson {
    kid: u8,
    public_key: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TypeJson {
    id: String,
    short_id: u16,
    kind: String,
    scope: String,
    name: String,
    check_in_text: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionJson {
    id: String,
    short_id: u32,
    title: Option<String>,
    starts_at: Option<String>,
    ends_at: Option<String>,
    place_name: Option<String>,
    #[serde(default)]
    cancelled: bool,
}

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
enum AdmitsJson {
    Edition,
    Day {
        day: String,
    },
    #[serde(rename_all = "camelCase")]
    Session {
        session_short_id: u32,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListJson {
    id: String,
    name: Option<String>,
    #[serde(default)]
    automatic: bool,
    admits: AdmitsJson,
    session_id: Option<String>,
    type_short_ids: Option<Vec<u16>>,
    valid_from: Option<String>,
    valid_until: Option<String>,
    #[serde(default)]
    fast_mode: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TicketJson {
    id: String,
    seed: String,
    #[serde(default)]
    previous_seeds: Vec<String>,
    state: String,
    type_short_id: u16,
    session_short_id: Option<u32>,
    holder_name: Option<String>,
    order_code: String,
}

#[derive(Deserialize)]
struct ScannedJson {
    id: String,
    seeds: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScanJson {
    id: String,
    ticket_id: String,
    list_id: String,
    at: String,
    device: String,
    #[serde(default)]
    own: bool,
    nonce: Option<String>,
    #[serde(default)]
    undone: bool,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SyncJson {
    reset: bool,
    cursor: String,
    more: bool,
    device: DeviceJson,
    edition: EditionJson,
    keys: Vec<KeyJson>,
    types: Vec<TypeJson>,
    sessions: Vec<SessionJson>,
    lists: Vec<ListJson>,
    #[serde(default)]
    revoked: Vec<String>,
    #[serde(default)]
    unrevoked: Vec<String>,
    tickets: Option<Vec<TicketJson>>,
    #[serde(default)]
    scanned_tickets: Vec<ScannedJson>,
    #[serde(default)]
    scans: Vec<ScanJson>,
}

#[derive(Deserialize)]
struct UploadResultJson {
    kind: String,
    nonce: String,
    result: String,
    #[serde(rename = "scanId")]
    scan_id: Option<String>,
}

#[derive(Deserialize)]
struct UploadJson {
    results: Vec<UploadResultJson>,
}

fn store_device(
    tx: &rusqlite::Connection,
    d: &Device,
    api: &str,
    paired_at: i64,
) -> rusqlite::Result<()> {
    tx.execute(
        "INSERT INTO device (k, id, event_id, edition_id, name, gate, profile, list_ids,
           expires_at, api, paired_at)
         VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
         ON CONFLICT (k) DO UPDATE SET id = excluded.id, event_id = excluded.event_id,
           edition_id = excluded.edition_id, name = excluded.name, gate = excluded.gate,
           profile = excluded.profile, list_ids = excluded.list_ids,
           expires_at = excluded.expires_at",
        rusqlite::params![
            d.id,
            d.event_id,
            d.edition_id,
            d.name,
            d.gate,
            d.profile.as_str(),
            serde_json::to_string(&d.list_ids).unwrap_or_else(|_| "[]".into()),
            d.expires_at_ms,
            api,
            paired_at,
        ],
    )?;
    Ok(())
}

/// An own scan made before its ticket was known counts for the ticket from then on.
const MAP_SCANS: &str = "UPDATE scans SET ticket_id = ?2 WHERE seed = ?1 AND ticket_id IS NULL";

/// Maps seeds to their tickets, with its statements prepared once for all of them.
pub(crate) struct SeedMapper<'c> {
    seed: Statement<'c>,
    scans: Statement<'c>,
}

impl<'c> SeedMapper<'c> {
    pub(crate) fn new(conn: &'c Connection) -> Result<Self> {
        Ok(Self {
            seed: conn.prepare(
                "INSERT INTO seeds (seed, ticket_id, current) VALUES (?1, ?2, ?3)
                 ON CONFLICT (seed) DO UPDATE SET ticket_id = excluded.ticket_id,
                   current = excluded.current",
            )?,
            scans: conn.prepare(MAP_SCANS)?,
        })
    }

    pub(crate) fn map(&mut self, seed: &str, ticket: &str, current: bool) -> Result<()> {
        self.seed
            .execute(rusqlite::params![seed, ticket, current])?;
        self.scans.execute([seed, ticket])?;
        Ok(())
    }
}

impl CheckIn {
    /// The call that trades a pairing code for a device token: `POST {api}/checkin/pair`.
    /// `platform` is e.g. `ios 18.2`.
    pub fn pair_request(
        code: &PairingCode,
        platform: Option<&str>,
        app_version: Option<&str>,
    ) -> Request {
        let mut body = json!({ "token": code.token });
        if let Some(p) = platform {
            body["platform"] = p.into();
        }
        if let Some(v) = app_version {
            body["appVersion"] = v.into();
        }
        Request {
            method: Method::Post,
            url: format!("{}/checkin/pair", code.api),
            body: Some(body.to_string()),
            authorized: false,
            timeout_ms: None,
        }
    }

    /// Apply the answer to [`CheckIn::pair_request`]: what this store held before is wiped, the
    /// device stored. Returns the device token, which the store does not keep: put it in the
    /// Keychain or Keystore. Throws [`CheckInError::PairingInvalid`] for `401`.
    pub fn apply_pairing(
        &self,
        code: &PairingCode,
        response: &Response,
        now_ms: i64,
    ) -> Result<(String, Device)> {
        if response.status == 401 {
            return Err(CheckInError::PairingInvalid);
        }
        self.answer(response)?;
        let p: PairedJson =
            serde_json::from_str(&response.body).map_err(|e| invalid_answer("pairing", e))?;
        let device = p.device.device();
        self.wipe()?;
        let conn = lock(&self.conn);
        store_device(&conn, &device, &code.api, now_ms)?;
        Ok((p.token, device))
    }

    /// Start a sync round: the next steps upload what is queued, then download.
    pub fn begin_sync(&self) {
        *lock(&self.download) = true;
    }

    /// The next call of the round (see the module docs). Throws [`CheckInError::NotPaired`], or
    /// [`CheckInError::Unpaired`] when the device's own expiry passed (the store is wiped).
    pub fn next_sync_step(&self, now_ms: i64) -> Result<SyncStep> {
        self.paired(now_ms)?;
        if let Some((request, items)) = self.upload_request()? {
            return Ok(SyncStep::Upload { request, items });
        }
        if !*lock(&self.download) {
            return Ok(SyncStep::Done);
        }
        let conn = lock(&self.conn);
        let api = device(&conn)?.ok_or(CheckInError::NotPaired)?.1;
        let mut url = format!("{api}/checkin/device/sync");
        let mut sep = '?';
        for (k, v) in [
            ("cursor", meta(&conn, "cursor")?),
            ("locale", meta(&conn, "locale")?),
        ] {
            if let Some(v) = v {
                url.push_str(&format!("{sep}{k}={}", query_value(&v)));
                sep = '&';
            }
        }
        Ok(SyncStep::Download {
            request: Request {
                method: Method::Get,
                url,
                body: None,
                authorized: true,
                timeout_ms: None,
            },
        })
    }

    /// The upload of the oldest queued items, at most 500, in order, or `None` when nothing is
    /// queued.
    pub fn upload_request(&self) -> Result<Option<(Request, u32)>> {
        let conn = lock(&self.conn);
        let Some((_, api, _)) = device(&conn)? else {
            return Err(CheckInError::NotPaired);
        };
        let total: u32 = conn.query_row("SELECT count(*) FROM queue", [], |r| r.get(0))?;
        if total == 0 {
            return Ok(None);
        }
        let mut stmt = conn
            .prepare("SELECT kind, nonce, list_id, secret, at FROM queue ORDER BY seq LIMIT ?1")?;
        let items: Vec<Value> = stmt
            .query_map([UPLOAD_MAX], |r| {
                let kind: String = r.get(0)?;
                let nonce: String = r.get(1)?;
                let at: i64 = r.get(4)?;
                Ok(if kind == "scan" {
                    json!({ "kind": "scan", "nonce": nonce, "listId": r.get::<_, String>(2)?,
                            "secret": r.get::<_, String>(3)?, "at": iso(at) })
                } else {
                    json!({ "kind": "undo", "nonce": nonce, "at": iso(at) })
                })
            })?
            .collect::<rusqlite::Result<_>>()?;
        let n = items.len() as u32;
        let body = json!({ "items": items, "queued": total - n });
        Ok(Some((
            Request {
                method: Method::Post,
                url: format!("{api}/checkin/device/uploads"),
                body: Some(body.to_string()),
                authorized: true,
                timeout_ms: None,
            },
            n,
        )))
    }

    /// Apply the answer to an upload: each result removes its item from the queue. Every scan
    /// the server took is matched to its id.
    pub fn apply_upload(&self, response: &Response) -> Result<UploadApplied> {
        self.answer(response)?;
        let up: UploadJson =
            serde_json::from_str(&response.body).map_err(|e| invalid_answer("upload", e))?;
        let mut out = UploadApplied::default();
        let mut conn = lock(&self.conn);
        let tx = conn.transaction()?;
        for r in &up.results {
            let removed = tx.execute(
                "DELETE FROM queue WHERE seq = (SELECT min(seq) FROM queue
                   WHERE kind = ?1 AND nonce = ?2)",
                [&r.kind, &r.nonce],
            )?;
            if removed == 0 {
                continue;
            }
            match (r.kind.as_str(), r.result.as_str()) {
                ("scan", "recorded" | "repeat") => {
                    out.recorded += 1;
                    if let Some(id) = &r.scan_id {
                        // A sync may have brought the server's row already: it wins.
                        let taken: bool = tx.query_row(
                            "SELECT EXISTS (SELECT 1 FROM scans WHERE id = ?1)",
                            [id],
                            |x| x.get(0),
                        )?;
                        if !taken {
                            tx.execute(
                                "UPDATE scans SET id = ?2 WHERE nonce = ?1 AND id IS NULL",
                                [&r.nonce, id],
                            )?;
                        }
                    }
                }
                ("scan", _) => out.refused += 1,
                ("undo", "undone" | "already_undone") => out.undone += 1,
                ("undo", _) => {
                    out.undo_refused += 1;
                    tx.execute("UPDATE scans SET undone = 0 WHERE nonce = ?1", [&r.nonce])?;
                }
                _ => {}
            }
        }
        out.remaining = tx.query_row("SELECT count(*) FROM queue", [], |r| r.get(0))?;
        tx.commit()?;
        Ok(out)
    }

    /// Apply a sync answer (`CheckInSync`). The device, edition, keys, types, sessions and
    /// lists are replaced; with `reset` the tickets, seeds, revoked seeds and scans are dropped
    /// first (the device's own scans still queued are kept); then revocations are added and
    /// lifted, and tickets (`names` devices only: a `gate` device stores none whatever comes),
    /// seeds and scans upserted. An own scan comes back by its nonce and is matched to the one
    /// held. The cursor and the sync's time are stored.
    pub fn apply_sync(&self, response: &Response, now_ms: i64) -> Result<SyncApplied> {
        self.answer(response)?;
        let s: SyncJson =
            serde_json::from_str(&response.body).map_err(|e| invalid_answer("sync", e))?;
        let mut conn = lock(&self.conn);
        let (_, api, paired_at) = device(&conn)?.ok_or(CheckInError::NotPaired)?;
        let tx = conn.transaction()?;
        let device = s.device.device();
        store_device(&tx, &device, &api, paired_at)?;

        if s.reset {
            for t in ["tickets", "seeds", "revoked"] {
                tx.execute(&format!("DELETE FROM {t}"), [])?;
            }
            tx.execute(
                "DELETE FROM scans WHERE nonce IS NULL OR nonce NOT IN
                   (SELECT nonce FROM queue WHERE kind = 'scan')",
                [],
            )?;
        }

        let e = &s.edition;
        tx.execute("DELETE FROM edition", [])?;
        tx.execute(
            "INSERT INTO edition (k, id, event_id, time_zone, day_starts_at, starts_on, ends_on,
               ends_at) VALUES (1, ?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            rusqlite::params![
                e.id,
                e.event_id,
                e.time_zone,
                e.day_starts_at,
                e.starts_on,
                e.ends_on,
                e.ends_at.as_deref().and_then(ms)
            ],
        )?;
        tx.execute("DELETE FROM keys", [])?;
        for k in &s.keys {
            tx.execute(
                "INSERT OR REPLACE INTO keys (kid, public_key) VALUES (?1, ?2)",
                rusqlite::params![k.kid, k.public_key],
            )?;
        }
        tx.execute("DELETE FROM types", [])?;
        for t in &s.types {
            tx.execute(
                "INSERT OR REPLACE INTO types (short_id, id, kind, scope, name, check_in_text)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                rusqlite::params![t.short_id, t.id, t.kind, t.scope, t.name, t.check_in_text],
            )?;
        }
        tx.execute("DELETE FROM sessions", [])?;
        for x in &s.sessions {
            tx.execute(
                "INSERT OR REPLACE INTO sessions (id, short_id, title, starts_at, ends_at,
                   place_name, cancelled) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                rusqlite::params![
                    x.id,
                    x.short_id,
                    x.title,
                    x.starts_at.as_deref().and_then(ms),
                    x.ends_at.as_deref().and_then(ms),
                    x.place_name,
                    x.cancelled
                ],
            )?;
        }
        tx.execute("DELETE FROM lists", [])?;
        for (i, l) in s.lists.iter().enumerate() {
            let (admits, day, short) = match &l.admits {
                AdmitsJson::Edition => ("edition", None, None),
                AdmitsJson::Day { day } => ("day", Some(day.as_str()), None),
                AdmitsJson::Session { session_short_id } => {
                    ("session", None, Some(*session_short_id))
                }
            };
            tx.execute(
                "INSERT OR REPLACE INTO lists (id, position, name, automatic, admits, day,
                   session_short_id, session_id, type_short_ids, valid_from, valid_until,
                   fast_mode) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
                rusqlite::params![
                    l.id,
                    i as i64,
                    l.name,
                    l.automatic,
                    admits,
                    day,
                    short,
                    l.session_id,
                    l.type_short_ids
                        .as_ref()
                        .map(|t| serde_json::to_string(t).unwrap_or_default()),
                    l.valid_from.as_deref().and_then(ms),
                    l.valid_until.as_deref().and_then(ms),
                    l.fast_mode
                ],
            )?;
        }

        for seed in &s.revoked {
            tx.execute("INSERT OR IGNORE INTO revoked (seed) VALUES (?1)", [seed])?;
        }
        for seed in &s.unrevoked {
            tx.execute("DELETE FROM revoked WHERE seed = ?1", [seed])?;
        }

        let mut tickets = 0;
        let mut seeds = SeedMapper::new(&tx)?;
        if device.profile == Profile::Names {
            let mut ticket = tx.prepare(
                "INSERT INTO tickets (id, seed, state, type_short_id, session_short_id,
                   holder_name, name_key, order_code) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                 ON CONFLICT (id) DO UPDATE SET seed = excluded.seed, state = excluded.state,
                   type_short_id = excluded.type_short_id,
                   session_short_id = excluded.session_short_id,
                   holder_name = excluded.holder_name, name_key = excluded.name_key,
                   order_code = excluded.order_code",
            )?;
            let mut stale_seeds =
                tx.prepare("UPDATE seeds SET current = 0 WHERE ticket_id = ?1")?;
            for t in s.tickets.iter().flatten() {
                ticket.execute(rusqlite::params![
                    t.id,
                    t.seed,
                    t.state,
                    t.type_short_id,
                    t.session_short_id,
                    t.holder_name,
                    t.holder_name.as_deref().map(str::to_lowercase),
                    t.order_code
                ])?;
                stale_seeds.execute([&t.id])?;
                seeds.map(&t.seed, &t.id, true)?;
                for p in &t.previous_seeds {
                    seeds.map(p, &t.id, false)?;
                }
                tickets += 1;
            }
        }
        for t in &s.scanned_tickets {
            for (i, seed) in t.seeds.iter().enumerate() {
                seeds.map(seed, &t.id, i == 0)?;
            }
        }
        drop(seeds);

        for x in &s.scans {
            let at = ms(&x.at).ok_or_else(|| invalid_answer("sync", "a scan's `at`"))?;
            let matched = match x.nonce.as_deref().filter(|_| x.own) {
                Some(nonce) => {
                    // An undo still queued keeps it undone here until the server has it.
                    tx.execute(
                        "UPDATE scans SET id = ?2, ticket_id = ?3, list_id = ?4, at = ?5,
                           device = ?6, own = 1,
                           undone = CASE WHEN EXISTS (SELECT 1 FROM queue
                             WHERE kind = 'undo' AND nonce = ?1) THEN 1 ELSE ?7 END
                         WHERE nonce = ?1",
                        rusqlite::params![
                            nonce,
                            x.id,
                            x.ticket_id,
                            x.list_id,
                            at,
                            x.device,
                            x.undone
                        ],
                    )?
                }
                None => 0,
            };
            if matched == 0 {
                tx.execute(
                    "INSERT INTO scans (id, nonce, ticket_id, list_id, at, device, own, undone)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
                     ON CONFLICT (id) DO UPDATE SET ticket_id = excluded.ticket_id,
                       list_id = excluded.list_id, at = excluded.at, device = excluded.device,
                       own = excluded.own, undone = excluded.undone",
                    rusqlite::params![
                        x.id,
                        x.nonce.as_deref().filter(|_| x.own),
                        x.ticket_id,
                        x.list_id,
                        at,
                        x.device,
                        x.own,
                        x.undone
                    ],
                )?;
            }
        }

        set_meta(&tx, "cursor", Some(&s.cursor))?;
        set_meta(&tx, "lastSyncAt", Some(&now_ms.to_string()))?;
        tx.commit()?;
        drop(conn);
        *lock(&self.download) = s.more;
        lock(&self.mode).answered();
        Ok(SyncApplied {
            reset: s.reset,
            more: s.more,
            tickets,
            scans: s.scans.len() as u32,
            revoked: s.revoked.len() as u32,
            unrevoked: s.unrevoked.len() as u32,
        })
    }

    /// A cheap authorized call (`GET /checkin/device`) to probe the server while local-first, with
    /// the online timeout. Hand its answer to [`CheckIn::apply_probe`], `None` without one.
    pub fn probe_request(&self) -> Result<Request> {
        let api = self.api()?.ok_or(CheckInError::NotPaired)?;
        Ok(Request {
            method: Method::Get,
            url: format!("{api}/checkin/device"),
            body: None,
            authorized: true,
            timeout_ms: Some(super::ONLINE_TIMEOUT_MS),
        })
    }

    /// Apply a probe's answer: an answer ends local-first and refreshes the device; none (or
    /// `429`, `5xx`) extends it. A `401` wipes.
    pub fn apply_probe(&self, response: Option<&Response>, now_ms: i64) -> Result<()> {
        let Some(response) = response else {
            lock(&self.mode).missed(now_ms);
            return Ok(());
        };
        if let Err(e) = self.answer(response) {
            if let CheckInError::Unreachable(_) = e {
                lock(&self.mode).missed(now_ms);
            }
            return Err(e);
        }
        lock(&self.mode).answered();
        let d: DeviceJson =
            serde_json::from_str(&response.body).map_err(|e| invalid_answer("device", e))?;
        let conn = lock(&self.conn);
        if let Some((_, api, paired_at)) = device(&conn)? {
            store_device(&conn, &d.device(), &api, paired_at)?;
        }
        Ok(())
    }

    /// Check an answer's status: `Ok` for a 2xx. A `401` about the device wipes the store and
    /// throws [`CheckInError::Unpaired`]; `503 organization_suspended` is
    /// [`CheckInError::Suspended`]; `429` and other `5xx` [`CheckInError::Unreachable`]; any other
    /// [`CheckInError::Refused`].
    pub fn answer(&self, response: &Response) -> Result<()> {
        let status = response.status;
        if (200..300).contains(&status) {
            return Ok(());
        }
        let code = error_code(&response.body);
        let reason = match (status, code.as_deref()) {
            (401, Some("device_revoked")) => Some(UnpairReason::Revoked),
            (401, Some("device_expired")) => Some(UnpairReason::Expired),
            (401, Some("pairing_invalid")) => return Err(CheckInError::PairingInvalid),
            (401, _) => Some(UnpairReason::Unauthorized),
            _ => None,
        };
        if let Some(reason) = reason {
            self.wipe()?;
            return Err(CheckInError::Unpaired(reason));
        }
        Err(match (status, code) {
            (503, Some(c)) if c == "organization_suspended" => CheckInError::Suspended,
            (429, _) | (500.., _) => CheckInError::Unreachable(Some(status)),
            (status, code) => CheckInError::Refused { status, code },
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A sync runs it once per ticket and seed: it must not read every scan.
    #[test]
    fn mapping_a_seed_finds_its_scans_by_index() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(crate::schema::CHECKIN_MIGRATIONS[0])
            .unwrap();
        let plan: String = conn
            .query_row(&format!("EXPLAIN QUERY PLAN {MAP_SCANS}"), ["", ""], |r| {
                r.get(3)
            })
            .unwrap();
        assert!(
            plan.contains("USING INDEX scans_unmapped (seed=?)"),
            "{plan}"
        );
    }

    #[test]
    fn pairing_codes() {
        let c = parse_pairing_code(
            r#"{"openodeonScan":1,"api":"https://x.test/v1/","token":"odeon_cp_abc"}"#,
        )
        .unwrap();
        assert_eq!(c.api, "https://x.test/v1");
        assert_eq!(c.token, "odeon_cp_abc");
        for bad in [
            "hello",
            r#"{"openodeonScan":2,"api":"https://x/v1","token":"odeon_cp_a"}"#,
            r#"{"openodeonScan":1,"api":"ftp://x/v1","token":"odeon_cp_a"}"#,
            r#"{"openodeonScan":1,"api":"https://x/v1","token":"odeon_cd_a"}"#,
            "https://x.test/scan/pair/odeon_cd_abc",
            "https://x.test/scan/odeon_cp_abc",
            "https:///scan/pair/odeon_cp_abc",
            "ftp://x.test/scan/pair/odeon_cp_abc",
            "https://x.test/scan/pair/odeon_cp_a/b",
            "openodeon-scan://pair?link=https%3A%2F%2Fx.test%2Fscan%2Fpair%2Fodeon_cp_%ZZ",
            "openodeon-scan://pair?link=odeon_cp_abc",
        ] {
            assert!(matches!(
                parse_pairing_code(bad),
                Err(CheckInError::InvalidInput(_))
            ));
        }
    }

    #[test]
    fn invite_links() {
        // The link itself, pasted, and as the page hands it to the app.
        for (text, api) in [
            (
                "https://x.test/scan/pair/odeon_cp_a-b_C1",
                "https://x.test/v1",
            ),
            (
                " https://x.test/scan/pair/odeon_cp_a-b_C1/ \n",
                "https://x.test/v1",
            ),
            (
                "https://x.test/scan/pair/odeon_cp_a-b_C1?utm=1#top",
                "https://x.test/v1",
            ),
            (
                "http://localhost:3000/scan/pair/odeon_cp_a-b_C1",
                "http://localhost:3000/v1",
            ),
            (
                "https://x.test/odeon/scan/pair/odeon_cp_a-b_C1",
                "https://x.test/odeon/v1",
            ),
            (
                "openodeon-scan://pair?link=https%3A%2F%2Fx.test%2Fscan%2Fpair%2Fodeon_cp_a-b_C1",
                "https://x.test/v1",
            ),
            (
                "openodeon-scan://pair?link=https://x.test/scan/pair/odeon_cp_a-b_C1",
                "https://x.test/v1",
            ),
        ] {
            let c = parse_pairing_code(text).unwrap();
            assert_eq!(c.api, api, "{text}");
            assert_eq!(c.token, "odeon_cp_a-b_C1", "{text}");
        }
    }
}
