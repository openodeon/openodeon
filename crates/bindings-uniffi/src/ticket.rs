//! Ticket secrets and the check-in decision for Swift and Kotlin: what openodeon Scan reads from
//! a QR code and what it answers (`openodeon_core::ticket`, `openodeon_core::checkin`). Held to
//! `packages/schema/vectors/ticket-secrets.json` and `checkin.json`, so a scanner decides as the
//! server does.
//!
//! Seeds and public keys are unpadded base64url strings, an edition id its uuid, days
//! `YYYY-MM-DD`, instants epoch ms.

use std::collections::HashSet;

use openodeon_core::checkin::{self as core, Admits, Outcome, TicketState, TypeKind};
use openodeon_core::ticket::{self, PublicKey, Scope, base64url};
use openodeon_core::time;

use crate::promo::instant;
use crate::{CoreError, Result};

/// What a ticket is valid for.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum TicketScope {
    /// A pass, from `valid_from` included to `valid_until` excluded, in seconds since the epoch.
    Edition { valid_from: u32, valid_until: u32 },
    /// The festival days whose bits `day_mask` sets, bit 0 being day `edition_day_offset` of the
    /// edition (0 is its first day).
    Days {
        edition_day_offset: u16,
        day_mask: u32,
    },
    /// One session, whose check-in list gives the window.
    Session { session_short_id: u32 },
}

/// The signed fields of a secret.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TicketSecret {
    pub kid: u8,
    pub test: bool,
    /// The secret's identity, which synced tickets and revocations name.
    pub seed: String,
    pub type_short_id: u16,
    pub scope: TicketScope,
}

/// One public key of the edition, by the `kid` its secrets carry.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TicketKey {
    pub kid: u8,
    pub public_key: String,
}

/// The edition the scanner is paired with.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CheckInEdition {
    pub id: String,
    /// IANA name.
    pub time_zone: String,
    /// Local `HH:MM`.
    pub day_starts_at: String,
    /// The first day (`YYYY-MM-DD`), which `days` tickets count from. Nil for a venue.
    pub starts_on: Option<String>,
}

/// What a check-in list admits.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum CheckInAdmits {
    Edition,
    Day { day: String },
    Session { session_short_id: u32 },
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CheckInList {
    pub admits: CheckInAdmits,
    /// Only these types, add-ons included. Nil: every admission type.
    pub type_short_ids: Option<Vec<u16>>,
    pub valid_from_ms: Option<i64>,
    pub valid_until_ms: Option<i64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum TicketRecordState {
    Valid,
    Cancelled,
    Blocked,
}

/// A ticket the scanner synced, found by the secret's seed.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct TicketRecord {
    pub state: TicketRecordState,
    pub type_short_id: u16,
    pub session_short_id: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum TicketTypeKind {
    Admission,
    Addon,
}

/// One of the edition's ticket types.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CheckInTicketType {
    pub short_id: u16,
    pub kind: TicketTypeKind,
}

/// An earlier scan of the ticket on this list.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PriorScan {
    pub at_ms: i64,
    pub device: String,
}

/// Everything one decision reads.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CheckInInput {
    /// The scanned string.
    pub secret: String,
    pub now_ms: i64,
    pub edition: CheckInEdition,
    pub keys: Vec<TicketKey>,
    pub list: CheckInList,
    /// The synced ticket whose seed is the secret's, nil when the scanner has none.
    pub ticket: Option<TicketRecord>,
    /// The ticket's earlier scans on this list.
    pub scans: Vec<PriorScan>,
    /// Revoked seeds.
    pub revoked: Vec<String>,
    pub types: Vec<CheckInTicketType>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum CheckInOutcome {
    Ok,
    AlreadyUsed,
    Cancelled,
    Blocked,
    Revoked,
    WrongList,
    NotYetValid,
    Expired,
    Test,
    Unknown,
}

/// What a scan answers. `seed` and `type_short_id` are nil only when the secret did not parse
/// and verify; `first_scan` (the earliest earlier scan) and `scan_count` are set on
/// `AlreadyUsed` only.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CheckInDecision {
    pub outcome: CheckInOutcome,
    pub seed: Option<String>,
    pub type_short_id: Option<u16>,
    pub first_scan: Option<PriorScan>,
    pub scan_count: u32,
}

fn invalid(m: &str) -> CoreError {
    CoreError::InvalidInput(format!("invalid input: {m}"))
}

/// The signed fields of a secret. Throws `InvalidInput` for a string that is not a secret; says
/// nothing about the signature.
#[uniffi::export]
pub fn parse_ticket_secret(secret: String) -> Result<TicketSecret> {
    let t = ticket::parse(&secret)
        .map_err(|e| invalid(&format!("ticket secret: {e}")))?
        .ticket;
    Ok(TicketSecret {
        kid: t.kid,
        test: t.test,
        seed: base64url::encode(&t.seed),
        type_short_id: t.type_short_id,
        scope: match t.scope {
            Scope::Edition {
                valid_from,
                valid_until,
            } => TicketScope::Edition {
                valid_from,
                valid_until,
            },
            Scope::Days {
                edition_day_offset,
                day_mask,
            } => TicketScope::Days {
                edition_day_offset,
                day_mask,
            },
            Scope::Session { session_short_id } => TicketScope::Session { session_short_id },
        },
    })
}

fn edition_id(s: &str) -> Result<[u8; 16]> {
    ticket::parse_uuid(s).ok_or_else(|| invalid("an edition id is a uuid"))
}

fn public_keys(keys: &[TicketKey]) -> Result<Vec<PublicKey>> {
    keys.iter()
        .map(|k| {
            Ok(PublicKey {
                kid: k.kid,
                key: base64url::decode_array(&k.public_key)
                    .ok_or_else(|| invalid("a public key is 32 bytes in base64url"))?,
            })
        })
        .collect()
}

/// Whether the key of `keys` named by the secret's `kid` signed it for `edition_id`. False for a
/// string that is not a secret.
#[uniffi::export]
pub fn verify_ticket_secret(
    secret: String,
    edition_id: String,
    keys: Vec<TicketKey>,
) -> Result<bool> {
    let edition = self::edition_id(&edition_id)?;
    let keys = public_keys(&keys)?;
    Ok(ticket::parse(&secret).is_ok_and(|s| ticket::verify(&s, &edition, &keys)))
}

/// What one scan answers on one check-in list (CONTRACT.md, "Ticket secrets and check-in
/// decision"). Throws for an input that cannot be read (an unknown time zone, a key or seed that
/// is not base64url) and for a `days` ticket when the edition has no `starts_on`.
#[uniffi::export]
pub fn decide_check_in(input: CheckInInput) -> Result<CheckInDecision> {
    let e = &input.edition;
    let date = |s: &str| time::parse_date(s).ok_or_else(|| invalid("a day is `YYYY-MM-DD`"));
    let edition = core::Edition {
        id: edition_id(&e.id)?,
        time_zone: time::time_zone(&e.time_zone).ok_or_else(|| {
            CoreError::InvalidContext(format!(
                "invalid context: unknown time zone `{}`",
                e.time_zone
            ))
        })?,
        day_starts_at: time::parse_local_time(&e.day_starts_at).ok_or_else(|| {
            CoreError::InvalidContext("invalid context: `dayStartsAt` must be `HH:MM`".into())
        })?,
        starts_on: e.starts_on.as_deref().map(date).transpose()?,
    };
    let l = &input.list;
    let list = core::List {
        admits: match &l.admits {
            CheckInAdmits::Edition => Admits::Edition,
            CheckInAdmits::Day { day } => Admits::Day(date(day)?),
            CheckInAdmits::Session { session_short_id } => Admits::Session(*session_short_id),
        },
        type_short_ids: l.type_short_ids.clone(),
        valid_from: l.valid_from_ms.map(instant).transpose()?,
        valid_until: l.valid_until_ms.map(instant).transpose()?,
    };
    let record = input.ticket.as_ref().map(|r| core::Record {
        state: match r.state {
            TicketRecordState::Valid => TicketState::Valid,
            TicketRecordState::Cancelled => TicketState::Cancelled,
            TicketRecordState::Blocked => TicketState::Blocked,
        },
        type_short_id: r.type_short_id,
        session_short_id: r.session_short_id,
    });
    let scans = input
        .scans
        .iter()
        .map(|s| {
            Ok(core::Scan {
                at: instant(s.at_ms)?,
                device: s.device.clone(),
            })
        })
        .collect::<Result<Vec<_>>>()?;
    let revoked = input
        .revoked
        .iter()
        .map(|s| {
            base64url::decode_array(s).ok_or_else(|| invalid("a seed is 12 bytes in base64url"))
        })
        .collect::<Result<HashSet<_>>>()?;
    let types: Vec<core::TicketType> = input
        .types
        .iter()
        .map(|t| core::TicketType {
            short_id: t.short_id,
            kind: match t.kind {
                TicketTypeKind::Admission => TypeKind::Admission,
                TicketTypeKind::Addon => TypeKind::Addon,
            },
        })
        .collect();
    let keys = public_keys(&input.keys)?;
    let d = core::decide(&core::Input {
        secret: &input.secret,
        now: instant(input.now_ms)?,
        edition: &edition,
        keys: &keys,
        list: &list,
        record: record.as_ref(),
        scans: &scans,
        revoked: &revoked,
        types: &types,
    })?;
    Ok(CheckInDecision {
        outcome: match d.outcome {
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
        },
        seed: d.seed.map(|s| base64url::encode(&s)),
        type_short_id: d.type_short_id,
        first_scan: d.first_scan.map(|s| PriorScan {
            at_ms: s.at.as_millisecond(),
            device: s.device,
        }),
        scan_count: d.scan_count,
    })
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::*;

    fn vectors(name: &str) -> Value {
        let path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
            .join("../../packages/schema/vectors")
            .join(name);
        serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
    }

    fn ms(v: &Value) -> i64 {
        time::parse_instant(v.as_str().unwrap())
            .unwrap()
            .as_millisecond()
    }

    fn s(v: &Value) -> String {
        v.as_str().unwrap().to_string()
    }

    fn keys(v: &Value) -> Vec<TicketKey> {
        v.as_array()
            .unwrap()
            .iter()
            .map(|k| TicketKey {
                kid: k["kid"].as_u64().unwrap() as u8,
                public_key: s(&k["publicKey"]),
            })
            .collect()
    }

    /// A vector's case as the records a scanner builds.
    fn input(group: &Value, case: &Value) -> CheckInInput {
        let e = &group["edition"];
        let l = &case["list"];
        let a = &l["admits"];
        CheckInInput {
            secret: s(&case["secret"]),
            now_ms: ms(&case["now"]),
            edition: CheckInEdition {
                id: s(&e["id"]),
                time_zone: s(&e["timeZone"]),
                day_starts_at: s(&e["dayStartsAt"]),
                starts_on: e.get("startsOn").map(s),
            },
            keys: keys(&group["keys"]),
            list: CheckInList {
                admits: match a["kind"].as_str().unwrap() {
                    "edition" => CheckInAdmits::Edition,
                    "day" => CheckInAdmits::Day { day: s(&a["day"]) },
                    _ => CheckInAdmits::Session {
                        session_short_id: a["sessionShortId"].as_u64().unwrap() as u32,
                    },
                },
                type_short_ids: l.get("typeShortIds").map(|ids| {
                    ids.as_array()
                        .unwrap()
                        .iter()
                        .map(|i| i.as_u64().unwrap() as u16)
                        .collect()
                }),
                valid_from_ms: l.get("validFrom").map(ms),
                valid_until_ms: l.get("validUntil").map(ms),
            },
            ticket: case.get("ticket").map(|t| TicketRecord {
                state: match t["state"].as_str().unwrap() {
                    "valid" => TicketRecordState::Valid,
                    "cancelled" => TicketRecordState::Cancelled,
                    _ => TicketRecordState::Blocked,
                },
                type_short_id: t["typeShortId"].as_u64().unwrap() as u16,
                session_short_id: t.get("sessionShortId").map(|i| i.as_u64().unwrap() as u32),
            }),
            scans: case.get("scans").map_or(vec![], |v| {
                v.as_array()
                    .unwrap()
                    .iter()
                    .map(|x| PriorScan {
                        at_ms: ms(&x["at"]),
                        device: s(&x["device"]),
                    })
                    .collect()
            }),
            revoked: case
                .get("revoked")
                .map_or(vec![], |v| v.as_array().unwrap().iter().map(s).collect()),
            types: group["types"]
                .as_array()
                .unwrap()
                .iter()
                .map(|t| CheckInTicketType {
                    short_id: t["shortId"].as_u64().unwrap() as u16,
                    kind: if t["kind"] == "addon" {
                        TicketTypeKind::Addon
                    } else {
                        TicketTypeKind::Admission
                    },
                })
                .collect(),
        }
    }

    fn outcome(o: CheckInOutcome) -> &'static str {
        match o {
            CheckInOutcome::Ok => "ok",
            CheckInOutcome::AlreadyUsed => "already_used",
            CheckInOutcome::Cancelled => "cancelled",
            CheckInOutcome::Blocked => "blocked",
            CheckInOutcome::Revoked => "revoked",
            CheckInOutcome::WrongList => "wrong_list",
            CheckInOutcome::NotYetValid => "not_yet_valid",
            CheckInOutcome::Expired => "expired",
            CheckInOutcome::Test => "test",
            CheckInOutcome::Unknown => "unknown",
        }
    }

    #[test]
    fn checkin_vectors() {
        let doc = vectors("checkin.json");
        for group in doc["groups"].as_array().unwrap() {
            for case in group["cases"].as_array().unwrap() {
                let name = s(&case["name"]);
                let d = decide_check_in(input(group, case)).unwrap();
                let x = &case["expected"];
                assert_eq!(outcome(d.outcome), x["outcome"], "{name}");
                assert_eq!(d.seed.as_deref(), x["seed"].as_str(), "{name}");
                assert_eq!(
                    d.type_short_id.map(u64::from),
                    x["typeShortId"].as_u64(),
                    "{name}"
                );
                match x.get("firstScan") {
                    Some(f) => {
                        let got = d.first_scan.unwrap();
                        assert_eq!(got.at_ms, ms(&f["at"]), "{name}");
                        assert_eq!(got.device, s(&f["device"]), "{name}");
                        assert_eq!(u64::from(d.scan_count), x["scanCount"].as_u64().unwrap());
                    }
                    None => assert!(d.first_scan.is_none() && d.scan_count == 0, "{name}"),
                }
            }
        }
    }

    #[test]
    fn secret_vectors() {
        let doc = vectors("ticket-secrets.json");
        let edition = s(&doc["editionId"]);
        for case in doc["encodings"].as_array().unwrap() {
            let t = parse_ticket_secret(s(&case["secret"])).unwrap();
            let x = &case["ticket"];
            assert_eq!(t.seed, s(&x["seed"]));
            assert_eq!(u64::from(t.kid), x["kid"].as_u64().unwrap());
            assert_eq!(t.test, x["test"].as_bool().unwrap());
            assert_eq!(
                u64::from(t.type_short_id),
                x["typeShortId"].as_u64().unwrap()
            );
            let scope = &x["scope"];
            let n = |k: &str| scope[k].as_u64().unwrap();
            let expected = match scope["kind"].as_str().unwrap() {
                "edition" => TicketScope::Edition {
                    valid_from: n("validFrom") as u32,
                    valid_until: n("validUntil") as u32,
                },
                "days" => TicketScope::Days {
                    edition_day_offset: n("editionDayOffset") as u16,
                    day_mask: n("dayMask") as u32,
                },
                _ => TicketScope::Session {
                    session_short_id: n("sessionShortId") as u32,
                },
            };
            assert_eq!(t.scope, expected, "{}", case["name"]);
            assert!(
                verify_ticket_secret(s(&case["secret"]), edition.clone(), keys(&doc["keys"]))
                    .unwrap()
            );
        }
        for case in doc["malformed"].as_array().unwrap() {
            assert!(
                matches!(
                    parse_ticket_secret(s(&case["secret"])),
                    Err(CoreError::InvalidInput(_))
                ),
                "{}",
                case["name"]
            );
        }
        for case in doc["verifications"].as_array().unwrap() {
            let got = verify_ticket_secret(
                s(&case["secret"]),
                s(&case["editionId"]),
                keys(&case["keys"]),
            )
            .unwrap();
            assert_eq!(got, case["expected"].as_bool().unwrap(), "{}", case["name"]);
        }
    }
}
