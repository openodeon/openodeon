//! openodeon Scan's check-in engine for Swift and Kotlin (`openodeon_store::checkin`): its own
//! store, pairing, sync, scans online first or on the device, undo, search and counts. The app
//! makes the HTTP calls this engine describes ([`ScanRequest`]) and hands back the answers
//! ([`ScanResponse`]); it keeps the device token in the Keychain or Keystore and adds
//! `Authorization: Bearer <token>` to every request whose `authorized` is true.
//!
//! Every method is synchronous and blocks for at most one SQLite transaction: call it off the
//! main thread. Instants are epoch ms; pass the device clock as `now_ms`.

use std::sync::Arc;

use openodeon_core::checkin::Outcome;
use openodeon_store::checkin as c;

use crate::ticket::{CheckInAdmits, CheckInOutcome, PriorScan, TicketRecordState};

/// Why the device was unpaired and everything it held wiped.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ScanUnpairReason {
    /// Staff revoked it.
    Revoked,
    /// A week after its edition ended, said the server.
    Expired,
    /// The server does not know its token.
    Unauthorized,
    /// Its own expiry passed (`ScanStatus.expires_at_ms`), connection or not.
    LocalExpiry,
}

/// Thrown by the engine.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Error)]
pub enum ScanError {
    /// An argument cannot be used: not a pairing code, a list the device did not sync, no sync
    /// yet.
    InvalidInput { detail: String },
    /// SQLite failed; nothing was written.
    Storage { detail: String },
    /// `ScanEngine.open` failed for a reason that may pass; nothing was deleted.
    Unavailable { detail: String },
    /// The device is not paired: show pairing.
    NotPaired,
    /// The device was unpaired and its store wiped: delete the token, show pairing.
    Unpaired { reason: ScanUnpairReason },
    /// The pairing code is unknown, used or lapsed: ask staff for a new one.
    PairingInvalid,
    /// The organization is suspended.
    Suspended,
    /// No useful answer: none (`status` nil), `429` or a `5xx`. Try again later.
    Unreachable { status: Option<u16> },
    /// The server refused: `403 list_not_allowed`, `404 list_not_found`, `400`, … Sync, then
    /// try again.
    Refused { status: u16, code: Option<String> },
    /// Search and check-in by ticket need the `names` profile.
    NamesOnly,
    /// A 2xx answer that is not what the contract says.
    InvalidAnswer { detail: String },
}

impl std::fmt::Display for ScanError {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{self:?}")
    }
}

impl std::error::Error for ScanError {}

impl From<c::CheckInError> for ScanError {
    fn from(e: c::CheckInError) -> Self {
        use c::CheckInError as E;
        match e {
            E::InvalidInput(detail) => ScanError::InvalidInput { detail },
            E::Storage(detail) => ScanError::Storage { detail },
            E::Unavailable(detail) => ScanError::Unavailable { detail },
            E::NotPaired => ScanError::NotPaired,
            E::Unpaired(r) => ScanError::Unpaired {
                reason: match r {
                    c::UnpairReason::Revoked => ScanUnpairReason::Revoked,
                    c::UnpairReason::Expired => ScanUnpairReason::Expired,
                    c::UnpairReason::Unauthorized => ScanUnpairReason::Unauthorized,
                    c::UnpairReason::LocalExpiry => ScanUnpairReason::LocalExpiry,
                },
            },
            E::PairingInvalid => ScanError::PairingInvalid,
            E::Suspended => ScanError::Suspended,
            E::Unreachable(status) => ScanError::Unreachable { status },
            E::Refused { status, code } => ScanError::Refused { status, code },
            E::NamesOnly => ScanError::NamesOnly,
            E::InvalidAnswer(detail) => ScanError::InvalidAnswer { detail },
        }
    }
}

type Result<T> = std::result::Result<T, ScanError>;

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ScanProfile {
    /// No buyer data: seeds, the catalog, the revoked list, scans.
    Gate,
    /// Also holders' names and order codes, and search.
    Names,
}

/// The paired device.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanDevice {
    pub id: String,
    pub event_id: String,
    pub edition_id: String,
    pub name: String,
    pub gate: Option<String>,
    pub profile: ScanProfile,
    /// The lists staff chose; empty: the edition's active lists.
    pub list_ids: Vec<String>,
    /// The server's expiry; nil for an edition without dates.
    pub expires_at_ms: Option<i64>,
}

impl From<c::Device> for ScanDevice {
    fn from(d: c::Device) -> Self {
        ScanDevice {
            id: d.id,
            event_id: d.event_id,
            edition_id: d.edition_id,
            name: d.name,
            gate: d.gate,
            profile: match d.profile {
                c::Profile::Gate => ScanProfile::Gate,
                c::Profile::Names => ScanProfile::Names,
            },
            list_ids: d.list_ids,
            expires_at_ms: d.expires_at_ms,
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ScanHttpMethod {
    Get,
    Post,
}

/// A call for the app to make.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanRequest {
    pub method: ScanHttpMethod,
    /// The full URL.
    pub url: String,
    /// JSON, sent with `Content-Type: application/json`.
    pub body: Option<String>,
    /// Add `Authorization: Bearer <device token>`.
    pub authorized: bool,
    /// Give up after this long and report no answer (the scan's and the probe's 800 ms).
    pub timeout_ms: Option<u32>,
}

impl From<c::Request> for ScanRequest {
    fn from(r: c::Request) -> Self {
        ScanRequest {
            method: match r.method {
                c::Method::Get => ScanHttpMethod::Get,
                c::Method::Post => ScanHttpMethod::Post,
            },
            url: r.url,
            body: r.body,
            authorized: r.authorized,
            timeout_ms: r.timeout_ms,
        }
    }
}

/// The server's answer: its status and body.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanResponse {
    pub status: u16,
    pub body: String,
}

impl From<ScanResponse> for c::Response {
    fn from(r: ScanResponse) -> Self {
        c::Response {
            status: r.status,
            body: r.body,
        }
    }
}

/// What a pairing QR code holds.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanPairingCode {
    /// The API's base, `…/v1`.
    pub api: String,
    pub token: String,
}

impl From<ScanPairingCode> for c::PairingCode {
    fn from(p: ScanPairingCode) -> Self {
        c::PairingCode {
            api: p.api,
            token: p.token,
        }
    }
}

/// A completed pairing.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanPairing {
    /// The device token (`odeon_cd_…`), given once and kept nowhere by the engine: store it in
    /// the Keychain or Keystore.
    pub token: String,
    pub device: ScanDevice,
}

/// The next call of a sync round.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum ScanSyncStep {
    /// Send it, then `apply_upload`.
    Upload {
        request: ScanRequest,
        items: u32,
    },
    /// Send it, then `apply_sync`.
    Download {
        request: ScanRequest,
    },
    Done,
}

/// What an upload's answer did.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanUploadApplied {
    pub recorded: u32,
    /// Scans the server could not take (`unknown_ticket`, `unknown_list`).
    pub refused: u32,
    pub undone: u32,
    /// Undos the server did not apply (`not_found`, `too_late`): the scan stands.
    pub undo_refused: u32,
    /// Still queued.
    pub remaining: u32,
}

/// What a sync answer changed.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanSyncApplied {
    pub reset: bool,
    pub more: bool,
    pub tickets: u32,
    pub scans: u32,
    pub revoked: u32,
    pub unrevoked: u32,
}

/// Why a scan was decided on the device.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ScanLocalReason {
    /// The manual offline switch.
    Offline,
    /// Local-first after 3 calls without an answer.
    LocalFirst,
    /// The list is in fast mode.
    FastMode,
    /// The server did not answer in time.
    NoAnswer,
}

impl From<c::LocalReason> for ScanLocalReason {
    fn from(r: c::LocalReason) -> Self {
        match r {
            c::LocalReason::Offline => ScanLocalReason::Offline,
            c::LocalReason::LocalFirst => ScanLocalReason::LocalFirst,
            c::LocalReason::FastMode => ScanLocalReason::FastMode,
            c::LocalReason::NoAnswer => ScanLocalReason::NoAnswer,
        }
    }
}

/// Where a result was decided.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ScanDecidedBy {
    Server,
    Device { reason: ScanLocalReason },
}

/// Everything the result screen shows.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanResult {
    pub outcome: CheckInOutcome,
    pub decided_by: ScanDecidedBy,
    /// The scan's nonce: what `begin_undo` takes after an `Ok`.
    pub nonce: String,
    /// An admission was recorded (by the server, or here and queued).
    pub recorded: bool,
    /// Waiting for upload.
    pub queued: bool,
    pub ticket_id: Option<String>,
    pub seed: Option<String>,
    pub type_short_id: Option<u16>,
    pub type_name: Option<String>,
    /// Keep the result on screen until dismissed, with its own sound and haptic.
    pub check_in_text: Option<String>,
    pub session_id: Option<String>,
    pub session_title: Option<String>,
    /// `names` devices only.
    pub holder_name: Option<String>,
    /// `names` devices only.
    pub order_code: Option<String>,
    /// On `AlreadyUsed`: the earliest scan that stands, with its device (`name (gate)`, or
    /// `admin`).
    pub first_scan: Option<PriorScan>,
    pub scan_count: u32,
    /// Tickets admitted on the list as this device knows it.
    pub admitted: u32,
}

fn outcome(o: Outcome) -> CheckInOutcome {
    match o {
        Outcome::Ok => CheckInOutcome::Ok,
        Outcome::AlreadyUsed => CheckInOutcome::AlreadyUsed,
        Outcome::Cancelled => CheckInOutcome::Cancelled,
        Outcome::Blocked => CheckInOutcome::Blocked,
        Outcome::Revoked => CheckInOutcome::Revoked,
        Outcome::WrongList => CheckInOutcome::WrongList,
        Outcome::NotYetValid => CheckInOutcome::NotYetValid,
        Outcome::Expired => CheckInOutcome::Expired,
        Outcome::Test => CheckInOutcome::Test,
        Outcome::Unknown => CheckInOutcome::Unknown,
    }
}

fn prior(p: c::PriorScan) -> PriorScan {
    PriorScan {
        at_ms: p.at_ms,
        device: p.device,
    }
}

impl From<c::ScanResult> for ScanResult {
    fn from(r: c::ScanResult) -> Self {
        ScanResult {
            outcome: outcome(r.outcome),
            decided_by: match r.decided {
                c::Decided::Online => ScanDecidedBy::Server,
                c::Decided::Local(reason) => ScanDecidedBy::Device {
                    reason: reason.into(),
                },
            },
            nonce: r.nonce,
            recorded: r.recorded,
            queued: r.queued,
            ticket_id: r.ticket_id,
            seed: r.seed,
            type_short_id: r.type_short_id,
            type_name: r.type_name,
            check_in_text: r.check_in_text,
            session_id: r.session_id,
            session_title: r.session_title,
            holder_name: r.holder_name,
            order_code: r.order_code,
            first_scan: r.first_scan.map(prior),
            scan_count: r.scan_count,
            admitted: r.admitted,
        }
    }
}

/// A scan waiting for the server: pass it back as it is.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanPending {
    pub secret: Option<String>,
    pub ticket_id: Option<String>,
    pub list_id: String,
    pub nonce: String,
    pub at_ms: i64,
}

impl From<c::PendingScan> for ScanPending {
    fn from(p: c::PendingScan) -> Self {
        ScanPending {
            secret: p.secret,
            ticket_id: p.ticket_id,
            list_id: p.list_id,
            nonce: p.nonce,
            at_ms: p.at_ms,
        }
    }
}

impl From<ScanPending> for c::PendingScan {
    fn from(p: ScanPending) -> Self {
        c::PendingScan {
            secret: p.secret,
            ticket_id: p.ticket_id,
            list_id: p.list_id,
            nonce: p.nonce,
            at_ms: p.at_ms,
        }
    }
}

/// What `begin_scan` answers.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum ScanStart {
    /// The same code within 2.5 s of its result: show nothing new.
    Ignored,
    /// Decided on the device: show it.
    Decided { result: ScanResult },
    /// Send `request` (its 800 ms timeout), then `finish_scan` with the answer, or
    /// `finish_scan_unanswered` on a timeout or no connection.
    Ask {
        pending: ScanPending,
        request: ScanRequest,
    },
}

/// What an undo did.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ScanUndoResult {
    Undone,
    /// Undone here, the undo queued for upload.
    Queued,
    AlreadyUndone,
    NotFound,
    /// More than 15 minutes after the scan.
    TooLate,
}

impl From<c::UndoResult> for ScanUndoResult {
    fn from(r: c::UndoResult) -> Self {
        match r {
            c::UndoResult::Undone => ScanUndoResult::Undone,
            c::UndoResult::Queued => ScanUndoResult::Queued,
            c::UndoResult::AlreadyUndone => ScanUndoResult::AlreadyUndone,
            c::UndoResult::NotFound => ScanUndoResult::NotFound,
            c::UndoResult::TooLate => ScanUndoResult::TooLate,
        }
    }
}

/// What `begin_undo` answers.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum ScanUndoStart {
    Done {
        result: ScanUndoResult,
    },
    /// Send it, then `finish_undo`, or `finish_undo_unanswered`.
    Ask {
        request: ScanRequest,
    },
}

/// One of this device's scans that may still be undone.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanOwnScan {
    pub nonce: String,
    pub list_id: String,
    pub at_ms: i64,
    pub ticket_id: Option<String>,
}

/// A ticket found by name or order code.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanTicketMatch {
    pub ticket_id: String,
    pub state: TicketRecordState,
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

impl From<c::TicketMatch> for ScanTicketMatch {
    fn from(m: c::TicketMatch) -> Self {
        ScanTicketMatch {
            ticket_id: m.ticket_id,
            state: match m.state.as_str() {
                "cancelled" => TicketRecordState::Cancelled,
                "blocked" => TicketRecordState::Blocked,
                _ => TicketRecordState::Valid,
            },
            type_short_id: m.type_short_id,
            type_name: m.type_name,
            check_in_text: m.check_in_text,
            session_id: m.session_id,
            session_title: m.session_title,
            holder_name: m.holder_name,
            order_code: m.order_code,
            scans: m.scans.into_iter().map(prior).collect(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanTypeCount {
    pub type_short_id: u16,
    pub name: Option<String>,
    pub admitted: u32,
    /// Nil when unknown (a `gate` device's own count).
    pub expected: Option<u32>,
}

/// A list's counts: the server's, or the device's own.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanCounts {
    pub list_id: String,
    pub admitted: u32,
    pub expected: Option<u32>,
    pub types: Vec<ScanTypeCount>,
}

impl From<c::ListCounts> for ScanCounts {
    fn from(l: c::ListCounts) -> Self {
        ScanCounts {
            list_id: l.list_id,
            admitted: l.admitted,
            expected: l.expected,
            types: l
                .types
                .into_iter()
                .map(|t| ScanTypeCount {
                    type_short_id: t.type_short_id,
                    name: t.name,
                    admitted: t.admitted,
                    expected: t.expected,
                })
                .collect(),
        }
    }
}

/// What the header shows about the connection.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum ScanConnectivity {
    Online,
    /// Deciding on the device until `until_ms`: run `probe_request` every
    /// `scan_probe_interval_ms()` meanwhile.
    LocalFirst {
        until_ms: i64,
    },
    /// The manual switch is on.
    Offline,
}

/// What the header shows: "Offline, synced Xm ago".
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanStatus {
    /// Nil: not paired.
    pub device: Option<ScanDevice>,
    pub connectivity: ScanConnectivity,
    pub last_sync_at_ms: Option<i64>,
    /// Scans and undos waiting for upload.
    pub queued: u32,
    /// When the device wipes what it holds, connection or not.
    pub expires_at_ms: Option<i64>,
}

/// A list the device scans.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanList {
    pub id: String,
    pub name: Option<String>,
    pub automatic: bool,
    pub admits: CheckInAdmits,
    pub session_id: Option<String>,
    pub session_title: Option<String>,
    pub session_starts_at_ms: Option<i64>,
    pub session_ends_at_ms: Option<i64>,
    pub place_name: Option<String>,
    pub session_cancelled: bool,
    pub type_short_ids: Option<Vec<u16>>,
    pub valid_from_ms: Option<i64>,
    pub valid_until_ms: Option<i64>,
    pub fast_mode: bool,
}

/// The edition, as the last sync gave it.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct ScanEdition {
    pub id: String,
    pub event_id: String,
    pub time_zone: String,
    pub day_starts_at: Option<String>,
    pub starts_on: Option<String>,
    pub ends_on: Option<String>,
    pub ends_at_ms: Option<i64>,
}

/// Read a pairing code: the QR code's text, an invite link, or the address the link's page
/// opens the app with (`openodeon-scan://pair?link=…`). Throws `InvalidInput` for anything else.
#[uniffi::export]
pub fn parse_scan_pairing_code(text: String) -> Result<ScanPairingCode> {
    let p = c::parse_pairing_code(&text)?;
    Ok(ScanPairingCode {
        api: p.api,
        token: p.token,
    })
}

/// The call that trades a pairing code for a device token. `platform` is e.g. `ios 18.2`.
#[uniffi::export]
pub fn scan_pair_request(
    code: ScanPairingCode,
    platform: Option<String>,
    app_version: Option<String>,
) -> ScanRequest {
    c::CheckIn::pair_request(&code.into(), platform.as_deref(), app_version.as_deref()).into()
}

/// How often to probe while local-first.
#[uniffi::export]
pub fn scan_probe_interval_ms() -> i64 {
    c::PROBE_INTERVAL_MS
}

/// openodeon Scan's engine over its own store file. See the module docs and CONTRACT.md,
/// "Check-in", "openodeon Scan".
#[derive(uniffi::Object)]
pub struct ScanEngine(c::CheckIn);

#[uniffi::export]
impl ScanEngine {
    /// Open or create the check-in store at `path` (a file of its own, not the event apps'
    /// store). A file that cannot be one is rebuilt empty, unpaired, and `recovery()` says why.
    #[uniffi::constructor]
    pub fn open(path: String) -> Result<Arc<Self>> {
        Ok(Arc::new(ScanEngine(c::CheckIn::open(path)?)))
    }

    pub fn recovery(&self) -> Option<String> {
        self.0.recovery().map(str::to_string)
    }

    /// Apply the answer to `scan_pair_request`: whatever was held before is wiped, the device
    /// stored. Throws `PairingInvalid` for `401`.
    pub fn apply_pairing(
        &self,
        code: ScanPairingCode,
        response: ScanResponse,
        now_ms: i64,
    ) -> Result<ScanPairing> {
        let (token, device) = self
            .0
            .apply_pairing(&code.into(), &response.into(), now_ms)?;
        Ok(ScanPairing {
            token,
            device: device.into(),
        })
    }

    pub fn device(&self) -> Result<Option<ScanDevice>> {
        Ok(self.0.device()?.map(Into::into))
    }

    pub fn status(&self, now_ms: i64) -> Result<ScanStatus> {
        let s = self.0.status(now_ms)?;
        Ok(ScanStatus {
            device: s.device.map(Into::into),
            connectivity: match s.connectivity {
                c::Connectivity::Online => ScanConnectivity::Online,
                c::Connectivity::LocalFirst { until_ms } => {
                    ScanConnectivity::LocalFirst { until_ms }
                }
                c::Connectivity::Offline => ScanConnectivity::Offline,
            },
            last_sync_at_ms: s.last_sync_at_ms,
            queued: s.queued,
            expires_at_ms: s.expires_at_ms,
        })
    }

    /// Wipe if the device's own expiry passed: on launch and foreground. True when it did.
    pub fn check_expiry(&self, now_ms: i64) -> Result<bool> {
        Ok(self.0.check_expiry(now_ms)?)
    }

    /// Unpair on the device: wipe everything. Delete the token too.
    pub fn wipe(&self) -> Result<()> {
        Ok(self.0.wipe()?)
    }

    /// The content locale for names (`?locale=`); nil: the event's default.
    pub fn set_locale(&self, locale: Option<String>) -> Result<()> {
        Ok(self.0.set_locale(locale.as_deref())?)
    }

    /// The manual offline switch.
    pub fn set_offline(&self, offline: bool) {
        self.0.set_offline(offline);
    }

    pub fn edition(&self) -> Result<Option<ScanEdition>> {
        Ok(self.0.edition()?.map(|e| ScanEdition {
            id: e.id,
            event_id: e.event_id,
            time_zone: e.time_zone,
            day_starts_at: e.day_starts_at,
            starts_on: e.starts_on,
            ends_on: e.ends_on,
            ends_at_ms: e.ends_at_ms,
        }))
    }

    /// The lists the device scans, in the server's order.
    pub fn lists(&self) -> Result<Vec<ScanList>> {
        Ok(self
            .0
            .lists()?
            .into_iter()
            .map(|l| ScanList {
                id: l.id,
                name: l.name,
                automatic: l.automatic,
                admits: match l.admits {
                    c::Admits::Edition => CheckInAdmits::Edition,
                    c::Admits::Day(day) => CheckInAdmits::Day { day },
                    c::Admits::Session(s) => CheckInAdmits::Session {
                        session_short_id: s,
                    },
                },
                session_id: l.session_id,
                session_title: l.session_title,
                session_starts_at_ms: l.session_starts_at_ms,
                session_ends_at_ms: l.session_ends_at_ms,
                place_name: l.place_name,
                session_cancelled: l.session_cancelled,
                type_short_ids: l.type_short_ids,
                valid_from_ms: l.valid_from_ms,
                valid_until_ms: l.valid_until_ms,
                fast_mode: l.fast_mode,
            })
            .collect())
    }

    /// Start a sync round (launch, foreground, a timer, the connection back, after a scan
    /// queued while online). Then loop on `next_sync_step`.
    pub fn begin_sync(&self) {
        self.0.begin_sync();
    }

    /// The round's next call: uploads while anything is queued, then downloads until an answer
    /// without `more`, then `Done`. On a failed call, stop and begin another round later.
    pub fn next_sync_step(&self, now_ms: i64) -> Result<ScanSyncStep> {
        Ok(match self.0.next_sync_step(now_ms)? {
            c::SyncStep::Upload { request, items } => ScanSyncStep::Upload {
                request: request.into(),
                items,
            },
            c::SyncStep::Download { request } => ScanSyncStep::Download {
                request: request.into(),
            },
            c::SyncStep::Done => ScanSyncStep::Done,
        })
    }

    pub fn apply_upload(&self, response: ScanResponse) -> Result<ScanUploadApplied> {
        let a = self.0.apply_upload(&response.into())?;
        Ok(ScanUploadApplied {
            recorded: a.recorded,
            refused: a.refused,
            undone: a.undone,
            undo_refused: a.undo_refused,
            remaining: a.remaining,
        })
    }

    pub fn apply_sync(&self, response: ScanResponse, now_ms: i64) -> Result<ScanSyncApplied> {
        let a = self.0.apply_sync(&response.into(), now_ms)?;
        Ok(ScanSyncApplied {
            reset: a.reset,
            more: a.more,
            tickets: a.tickets,
            scans: a.scans,
            revoked: a.revoked,
            unrevoked: a.unrevoked,
        })
    }

    /// A probe while local-first, with the 800 ms timeout.
    pub fn probe_request(&self) -> Result<ScanRequest> {
        Ok(self.0.probe_request()?.into())
    }

    /// The probe's answer, nil without one: an answer ends local-first.
    pub fn apply_probe(&self, response: Option<ScanResponse>, now_ms: i64) -> Result<()> {
        Ok(self
            .0
            .apply_probe(response.map(Into::into).as_ref(), now_ms)?)
    }

    /// A QR code read on `list_id`.
    pub fn begin_scan(&self, secret: String, list_id: String, now_ms: i64) -> Result<ScanStart> {
        Ok(match self.0.begin_scan(&secret, &list_id, now_ms)? {
            c::ScanStart::Ignored => ScanStart::Ignored,
            c::ScanStart::Decided(r) => ScanStart::Decided { result: r.into() },
            c::ScanStart::Ask { pending, request } => ScanStart::Ask {
                pending: pending.into(),
                request: request.into(),
            },
        })
    }

    /// The server's answer to a scan. `429` and `5xx` decide on the device like
    /// `finish_scan_unanswered`.
    pub fn finish_scan(
        &self,
        pending: ScanPending,
        response: ScanResponse,
        now_ms: i64,
    ) -> Result<ScanResult> {
        Ok(self
            .0
            .finish_scan(&pending.into(), &response.into(), now_ms)?
            .into())
    }

    /// The scan's call timed out or had no connection: decided on the device with the same
    /// nonce and queued.
    pub fn finish_scan_unanswered(&self, pending: ScanPending, now_ms: i64) -> Result<ScanResult> {
        Ok(self
            .0
            .finish_scan_unanswered(&pending.into(), now_ms)?
            .into())
    }

    /// Check in a ticket found by search (`names` devices, online only): send the request,
    /// then `finish_scan`.
    pub fn begin_ticket_check_in(
        &self,
        ticket_id: String,
        list_id: String,
        now_ms: i64,
    ) -> Result<ScanStart> {
        let (pending, request) = self.0.begin_ticket_check_in(&ticket_id, &list_id, now_ms)?;
        Ok(ScanStart::Ask {
            pending: pending.into(),
            request: request.into(),
        })
    }

    /// Undo one of this device's scans (its `ScanResult.nonce`), within 15 minutes.
    pub fn begin_undo(&self, nonce: String, now_ms: i64) -> Result<ScanUndoStart> {
        Ok(match self.0.begin_undo(&nonce, now_ms)? {
            c::UndoStart::Done(r) => ScanUndoStart::Done { result: r.into() },
            c::UndoStart::Ask { request } => ScanUndoStart::Ask {
                request: request.into(),
            },
        })
    }

    pub fn finish_undo(
        &self,
        nonce: String,
        response: ScanResponse,
        now_ms: i64,
    ) -> Result<ScanUndoResult> {
        Ok(self.0.finish_undo(&nonce, &response.into(), now_ms)?.into())
    }

    pub fn finish_undo_unanswered(&self, nonce: String, now_ms: i64) -> Result<ScanUndoResult> {
        Ok(self.0.finish_undo_unanswered(&nonce, now_ms)?.into())
    }

    /// This device's scans that may still be undone, newest first.
    pub fn undoable(&self, now_ms: i64) -> Result<Vec<ScanOwnScan>> {
        Ok(self
            .0
            .undoable(now_ms)?
            .into_iter()
            .map(|s| ScanOwnScan {
                nonce: s.nonce,
                list_id: s.list_id,
                at_ms: s.at_ms,
                ticket_id: s.ticket_id,
            })
            .collect())
    }

    /// Search what the device synced (`names` only): holder's name (2 characters at least, any
    /// case) or order code, the tickets `list_id` takes.
    pub fn search(
        &self,
        list_id: String,
        query: String,
        limit: u32,
    ) -> Result<Vec<ScanTicketMatch>> {
        Ok(self
            .0
            .search(&list_id, &query, limit)?
            .into_iter()
            .map(Into::into)
            .collect())
    }

    /// The server's search, fresher: send it, then `apply_search`.
    pub fn search_request(&self, list_id: String, query: String) -> Result<ScanRequest> {
        Ok(self.0.search_request(&list_id, &query)?.into())
    }

    pub fn apply_search(&self, response: ScanResponse) -> Result<Vec<ScanTicketMatch>> {
        Ok(self
            .0
            .apply_search(&response.into())?
            .into_iter()
            .map(Into::into)
            .collect())
    }

    /// The device's own counts of a list: the fallback when `counts_request` fails.
    pub fn counts(&self, list_id: String) -> Result<ScanCounts> {
        Ok(self.0.counts(&list_id)?.into())
    }

    /// Every device's counts of a list: send it, then `apply_counts`.
    pub fn counts_request(&self, list_id: String) -> Result<ScanRequest> {
        Ok(self.0.counts_request(&list_id)?.into())
    }

    pub fn apply_counts(&self, response: ScanResponse) -> Result<ScanCounts> {
        Ok(self.0.apply_counts(&response.into())?.into())
    }
}
