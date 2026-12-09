//! The JSON forms of ticket secrets and check-in decisions (see [`crate::ticket`] and
//! [`crate::checkin`]), which the napi binding and the vectors use. Instants are RFC 3339
//! strings, days `YYYY-MM-DD`, keys and seeds unpadded base64url, an edition id its uuid.

use std::collections::HashSet;

use serde::Deserialize;
use serde_json::{Value, json};

use crate::Error;
use crate::checkin::{
    self, Admits, Edition, List, Record, Scan, TicketState, TicketType, TypeKind,
};
use crate::ticket::{self, PublicKey, Scope, Ticket, base64url};
use crate::time::{self, Timestamp};

fn from_json<T: for<'de> Deserialize<'de>>(s: &str, what: &str) -> Result<T, Error> {
    serde_json::from_str(s).map_err(|e| Error::InvalidJson(format!("{what}: {e}")))
}

fn invalid(m: impl Into<String>) -> Error {
    Error::InvalidInput(m.into())
}

pub fn private_key(s: &str) -> Result<[u8; 32], Error> {
    base64url::decode_array(s).ok_or_else(|| invalid("a private key is 32 bytes in base64url"))
}

pub fn edition_id(s: &str) -> Result<[u8; 16], Error> {
    ticket::parse_uuid(s).ok_or_else(|| invalid("an edition id is a uuid"))
}

fn seed(s: &str) -> Result<[u8; 12], Error> {
    base64url::decode_array(s).ok_or_else(|| invalid("a seed is 12 bytes in base64url"))
}

fn instant(s: &str) -> Result<Timestamp, Error> {
    time::parse_instant(s).ok_or_else(|| invalid(format!("`{s}` is not an RFC 3339 instant")))
}

#[derive(Deserialize)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind"
)]
enum ScopeJson {
    Edition {
        valid_from: u32,
        valid_until: u32,
    },
    Days {
        edition_day_offset: u16,
        day_mask: u32,
    },
    Session {
        session_short_id: u32,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TicketJson {
    kid: u8,
    #[serde(default)]
    test: bool,
    seed: String,
    type_short_id: u16,
    scope: ScopeJson,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct KeyJson {
    kid: u8,
    public_key: String,
}

pub fn keys(keys: Vec<KeyJson>) -> Result<Vec<PublicKey>, Error> {
    keys.into_iter()
        .map(|k| {
            Ok(PublicKey {
                kid: k.kid,
                key: base64url::decode_array(&k.public_key)
                    .ok_or_else(|| invalid("a public key is 32 bytes in base64url"))?,
            })
        })
        .collect()
}

fn ticket_json(t: &Ticket) -> Value {
    let scope = match t.scope {
        Scope::Edition {
            valid_from,
            valid_until,
        } => json!({ "kind": "edition", "validFrom": valid_from, "validUntil": valid_until }),
        Scope::Days {
            edition_day_offset,
            day_mask,
        } => json!({ "kind": "days", "editionDayOffset": edition_day_offset, "dayMask": day_mask }),
        Scope::Session { session_short_id } => {
            json!({ "kind": "session", "sessionShortId": session_short_id })
        }
    };
    json!({
        "kid": t.kid,
        "test": t.test,
        "seed": base64url::encode(&t.seed),
        "typeShortId": t.type_short_id,
        "scope": scope,
    })
}

/// `encodeTicketSecret(privateKey, editionId, ticket)`.
pub fn encode(private: &str, edition: &str, ticket: &str) -> Result<String, Error> {
    let t: TicketJson = from_json(ticket, "ticket")?;
    let ticket = Ticket {
        kid: t.kid,
        test: t.test,
        seed: seed(&t.seed)?,
        type_short_id: t.type_short_id,
        scope: match t.scope {
            ScopeJson::Edition {
                valid_from,
                valid_until,
            } => Scope::Edition {
                valid_from,
                valid_until,
            },
            ScopeJson::Days {
                edition_day_offset,
                day_mask,
            } => Scope::Days {
                edition_day_offset,
                day_mask,
            },
            ScopeJson::Session { session_short_id } => Scope::Session { session_short_id },
        },
    };
    ticket::sign(&private_key(private)?, &edition_id(edition)?, &ticket)
}

/// `parseTicketSecret(secret)`.
pub fn parse(secret: &str) -> Result<String, Error> {
    let s = ticket::parse(secret).map_err(|e| invalid(format!("ticket secret: {e}")))?;
    Ok(ticket_json(&s.ticket).to_string())
}

/// `verifyTicketSecret(secret, editionId, keys)`.
pub fn verify(secret: &str, edition: &str, public_keys: &str) -> Result<bool, Error> {
    let edition = edition_id(edition)?;
    let keys = keys(from_json(public_keys, "keys")?)?;
    Ok(ticket::parse(secret).is_ok_and(|s| ticket::verify(&s, &edition, &keys)))
}

/// `ticketPublicKey(privateKey)`.
pub fn public_key(private: &str) -> Result<String, Error> {
    Ok(base64url::encode(&ticket::public_key(&private_key(
        private,
    )?)))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct EditionJson {
    id: String,
    time_zone: String,
    day_starts_at: Option<String>,
    starts_on: Option<String>,
}

#[derive(Deserialize)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "kind"
)]
enum AdmitsJson {
    Edition,
    Day { day: String },
    Session { session_short_id: u32 },
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ListJson {
    admits: AdmitsJson,
    type_short_ids: Option<Vec<u16>>,
    valid_from: Option<String>,
    valid_until: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum StateJson {
    Valid,
    Cancelled,
    Blocked,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RecordJson {
    state: StateJson,
    type_short_id: u16,
    session_short_id: Option<u32>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ScanJson {
    at: String,
    device: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum KindJson {
    Admission,
    Addon,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TypeJson {
    short_id: u16,
    kind: KindJson,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct InputJson {
    secret: String,
    now: String,
    edition: EditionJson,
    keys: Vec<KeyJson>,
    list: ListJson,
    ticket: Option<RecordJson>,
    #[serde(default)]
    scans: Vec<ScanJson>,
    #[serde(default)]
    revoked: Vec<String>,
    types: Vec<TypeJson>,
}

/// `decideCheckIn(input)`.
pub fn decide(input: &str) -> Result<String, Error> {
    let i: InputJson = from_json(input, "check-in input")?;
    let e = i.edition;
    let edition = Edition {
        id: edition_id(&e.id)?,
        time_zone: time::time_zone(&e.time_zone)
            .ok_or_else(|| Error::InvalidContext(format!("unknown time zone `{}`", e.time_zone)))?,
        day_starts_at: match e.day_starts_at.as_deref() {
            None => time::Time::midnight(),
            Some(s) => time::parse_local_time(s).ok_or_else(|| {
                Error::InvalidContext("`dayStartsAt` must be a local time `HH:MM`".into())
            })?,
        },
        starts_on: match e.starts_on.as_deref() {
            None => None,
            Some(s) => Some(
                time::parse_date(s).ok_or_else(|| invalid("`startsOn` must be `YYYY-MM-DD`"))?,
            ),
        },
    };
    let list = List {
        admits: match i.list.admits {
            AdmitsJson::Edition => Admits::Edition,
            AdmitsJson::Day { day } => Admits::Day(
                time::parse_date(&day).ok_or_else(|| invalid("a list's `day` is `YYYY-MM-DD`"))?,
            ),
            AdmitsJson::Session { session_short_id } => Admits::Session(session_short_id),
        },
        type_short_ids: i.list.type_short_ids,
        valid_from: i.list.valid_from.as_deref().map(instant).transpose()?,
        valid_until: i.list.valid_until.as_deref().map(instant).transpose()?,
    };
    let record = i.ticket.map(|r| Record {
        state: match r.state {
            StateJson::Valid => TicketState::Valid,
            StateJson::Cancelled => TicketState::Cancelled,
            StateJson::Blocked => TicketState::Blocked,
        },
        type_short_id: r.type_short_id,
        session_short_id: r.session_short_id,
    });
    let scans = i
        .scans
        .into_iter()
        .map(|s| {
            Ok(Scan {
                at: instant(&s.at)?,
                device: s.device,
            })
        })
        .collect::<Result<Vec<_>, Error>>()?;
    let revoked = i
        .revoked
        .iter()
        .map(|s| seed(s))
        .collect::<Result<HashSet<_>, _>>()?;
    let types: Vec<TicketType> = i
        .types
        .into_iter()
        .map(|t| TicketType {
            short_id: t.short_id,
            kind: match t.kind {
                KindJson::Admission => TypeKind::Admission,
                KindJson::Addon => TypeKind::Addon,
            },
        })
        .collect();
    let keys = keys(i.keys)?;
    let d = checkin::decide(&checkin::Input {
        secret: &i.secret,
        now: instant(&i.now)?,
        edition: &edition,
        keys: &keys,
        list: &list,
        record: record.as_ref(),
        scans: &scans,
        revoked: &revoked,
        types: &types,
    })?;
    let mut out = json!({ "outcome": d.outcome.as_str() });
    if let Some(seed) = d.seed {
        out["seed"] = base64url::encode(&seed).into();
    }
    if let Some(t) = d.type_short_id {
        out["typeShortId"] = t.into();
    }
    if let Some(s) = d.first_scan {
        out["firstScan"] = json!({ "at": s.at.to_string(), "device": s.device });
        out["scanCount"] = d.scan_count.into();
    }
    Ok(out.to_string())
}
