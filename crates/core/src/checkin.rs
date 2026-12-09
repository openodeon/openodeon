//! The check-in decision: what one scan of a ticket's secret answers on one check-in list.
//!
//! The server (napi) and openodeon Scan (UniFFI) both decide with [`decide`], over what each
//! knows. A scanner that synced the ticket passes its record; one that did not passes none, and
//! the secret's signed fields stand in for it. Every caller passes the edition's public keys,
//! the revoked seeds, the edition's ticket types and the earlier scans of the ticket on this
//! list (both scanner profiles sync those).
//!
//! The checks run in this order, and the first that fails gives the outcome:
//!
//! 1. The secret parses and its signature verifies against the edition's key named by its
//!    `kid`, bound to the edition id: else `unknown`.
//! 2. It is not flagged `test`: else `test`.
//! 3. With a record, its state is not `cancelled` or `blocked`: else that.
//! 4. Its seed is not revoked: else `revoked`.
//! 5. Its type (the record's, else the secret's) is one of the edition's types: else `unknown`.
//! 6. The list takes it: else `wrong_list`. A list with `typeShortIds` takes only those types,
//!    and a list without takes every `admission` type and no `addon`. A session's list takes
//!    the `session` tickets of that session (the record's, else the secret's); a day's list and
//!    the edition's list take `edition` and `days` tickets.
//! 7. `now` is inside the list's window, `[validFrom, validUntil)`: else `not_yet_valid` or
//!    `expired`. A day's list without its own window has the festival day's, from its day start
//!    to the next one.
//! 8. `now` is inside the ticket's own validity: an `edition` ticket's `[validFrom, validUntil)`;
//!    for a `days` ticket, the day (the list's day, or on the edition's list the festival day of
//!    `now`) is one of its days. Before its first day, or between two of them, is
//!    `not_yet_valid`; after its last, `expired`. A `session` ticket has no validity of its own.
//! 9. It has no earlier scan on this list: else `already_used`, with the first one.
//! 10. `ok`.

use std::collections::HashSet;

use crate::Error;
use crate::ticket::{self, PublicKey, Scope};
use crate::time::{self, Date, Time, TimeZone, Timestamp};

/// The edition the scanner is paired with.
#[derive(Debug, Clone)]
pub struct Edition {
    pub id: [u8; 16],
    pub time_zone: TimeZone,
    pub day_starts_at: Time,
    /// The edition's first day, which a `days` ticket counts from. A venue's edition has none,
    /// and a `days` ticket for it is an error.
    pub starts_on: Option<Date>,
}

/// What a check-in list admits.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Admits {
    Edition,
    Day(Date),
    Session(u32),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct List {
    pub admits: Admits,
    /// Only these types, `addon` ones included. `None`: every `admission` type.
    pub type_short_ids: Option<Vec<u16>>,
    pub valid_from: Option<Timestamp>,
    pub valid_until: Option<Timestamp>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TicketState {
    Valid,
    Cancelled,
    Blocked,
}

/// A ticket the scanner synced, found by the secret's seed.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Record {
    pub state: TicketState,
    pub type_short_id: u16,
    pub session_short_id: Option<u32>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TypeKind {
    Admission,
    Addon,
}

/// One of the edition's ticket types.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct TicketType {
    pub short_id: u16,
    pub kind: TypeKind,
}

/// An earlier scan of the ticket on this list.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Scan {
    pub at: Timestamp,
    pub device: String,
}

/// Everything one decision reads.
#[derive(Debug, Clone)]
pub struct Input<'a> {
    pub secret: &'a str,
    pub now: Timestamp,
    pub edition: &'a Edition,
    pub keys: &'a [PublicKey],
    pub list: &'a List,
    pub record: Option<&'a Record>,
    pub scans: &'a [Scan],
    pub revoked: &'a HashSet<[u8; 12]>,
    pub types: &'a [TicketType],
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Outcome {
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

impl Outcome {
    /// The outcome's name: `ok`, `already_used`, `cancelled`, `blocked`, `revoked`,
    /// `wrong_list`, `not_yet_valid`, `expired`, `test` or `unknown`.
    pub fn as_str(self) -> &'static str {
        match self {
            Outcome::Ok => "ok",
            Outcome::AlreadyUsed => "already_used",
            Outcome::Cancelled => "cancelled",
            Outcome::Blocked => "blocked",
            Outcome::Revoked => "revoked",
            Outcome::WrongList => "wrong_list",
            Outcome::NotYetValid => "not_yet_valid",
            Outcome::Expired => "expired",
            Outcome::Test => "test",
            Outcome::Unknown => "unknown",
        }
    }
}

/// What a scan answers. `seed` and `type_short_id` are absent only when the secret did not
/// parse and verify; `first_scan` is the earliest earlier scan, on `already_used` only.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Decision {
    pub outcome: Outcome,
    pub seed: Option<[u8; 12]>,
    pub type_short_id: Option<u16>,
    pub first_scan: Option<Scan>,
    pub scan_count: u32,
}

/// Decide one scan. The only error is a `days` ticket for an edition without `starts_on`, or a
/// list's day whose day start cannot be computed.
pub fn decide(input: &Input) -> Result<Decision, Error> {
    let unknown = Decision {
        outcome: Outcome::Unknown,
        seed: None,
        type_short_id: None,
        first_scan: None,
        scan_count: 0,
    };
    let Ok(secret) = ticket::parse(input.secret) else {
        return Ok(unknown);
    };
    if !ticket::verify(&secret, &input.edition.id, input.keys) {
        return Ok(unknown);
    }
    let t = secret.ticket;
    let type_short_id = input.record.map_or(t.type_short_id, |r| r.type_short_id);
    let answer = |outcome| Decision {
        outcome,
        seed: Some(t.seed),
        type_short_id: Some(type_short_id),
        first_scan: None,
        scan_count: 0,
    };

    if t.test {
        return Ok(answer(Outcome::Test));
    }
    match input.record.map(|r| r.state) {
        Some(TicketState::Cancelled) => return Ok(answer(Outcome::Cancelled)),
        Some(TicketState::Blocked) => return Ok(answer(Outcome::Blocked)),
        _ => {}
    }
    if input.revoked.contains(&t.seed) {
        return Ok(answer(Outcome::Revoked));
    }
    let Some(kind) = input
        .types
        .iter()
        .find(|ty| ty.short_id == type_short_id)
        .map(|ty| ty.kind)
    else {
        return Ok(answer(Outcome::Unknown));
    };

    let list = input.list;
    let type_admitted = match &list.type_short_ids {
        Some(ids) => ids.contains(&type_short_id),
        None => kind == TypeKind::Admission,
    };
    let scope_admitted = match (list.admits, t.scope) {
        (Admits::Session(id), Scope::Session { session_short_id }) => {
            input
                .record
                .and_then(|r| r.session_short_id)
                .unwrap_or(session_short_id)
                == id
        }
        (Admits::Session(_), _) | (_, Scope::Session { .. }) => false,
        _ => true,
    };
    if !type_admitted || !scope_admitted {
        return Ok(answer(Outcome::WrongList));
    }

    let edition = input.edition;
    let (from, until) = match list.admits {
        Admits::Day(day) if list.valid_from.is_none() && list.valid_until.is_none() => {
            let start = |d: Date| {
                time::day_start(d, &edition.time_zone, edition.day_starts_at)
                    .ok_or_else(|| Error::InvalidInput("the list's day is out of range".into()))
            };
            let next = day
                .tomorrow()
                .map_err(|_| Error::InvalidInput("the list's day is out of range".into()))?;
            (Some(start(day)?), Some(start(next)?))
        }
        _ => (list.valid_from, list.valid_until),
    };
    if let Some(outcome) = window(input.now, from, until) {
        return Ok(answer(outcome));
    }

    let validity = match t.scope {
        Scope::Edition {
            valid_from,
            valid_until,
        } => {
            let seconds = |s: u32| Timestamp::from_second(i64::from(s)).ok();
            window(input.now, seconds(valid_from), seconds(valid_until))
        }
        Scope::Days {
            edition_day_offset,
            day_mask,
        } => {
            let starts_on = edition.starts_on.ok_or_else(|| {
                Error::InvalidInput("a `days` ticket needs the edition's `startsOn`".into())
            })?;
            let day = match list.admits {
                Admits::Day(day) => day,
                _ => time::festival_day(input.now, &edition.time_zone, edition.day_starts_at),
            };
            let index = starts_on
                .until(day)
                .map_or(i64::MIN, |s| i64::from(s.get_days()))
                - i64::from(edition_day_offset);
            days(index, day_mask)
        }
        Scope::Session { .. } => None,
    };
    if let Some(outcome) = validity {
        return Ok(answer(outcome));
    }

    if let Some(first) = input.scans.iter().min_by_key(|s| s.at) {
        return Ok(Decision {
            first_scan: Some(first.clone()),
            scan_count: u32::try_from(input.scans.len()).unwrap_or(u32::MAX),
            ..answer(Outcome::AlreadyUsed)
        });
    }
    Ok(answer(Outcome::Ok))
}

/// `not_yet_valid` before `from`, `expired` from `until`. An absent side is open.
fn window(now: Timestamp, from: Option<Timestamp>, until: Option<Timestamp>) -> Option<Outcome> {
    if from.is_some_and(|f| now < f) {
        Some(Outcome::NotYetValid)
    } else if until.is_some_and(|u| now >= u) {
        Some(Outcome::Expired)
    } else {
        None
    }
}

/// Whether day `index` of the mask (0 its first bit) is one of its days.
fn days(index: i64, mask: u32) -> Option<Outcome> {
    match u32::try_from(index) {
        Ok(i) if i < 32 && mask >> i & 1 == 1 => None,
        // A set bit after this day: the ticket is valid later.
        Ok(i) if i < 31 && mask >> (i + 1) != 0 => Some(Outcome::NotYetValid),
        Ok(_) => Some(Outcome::Expired),
        Err(_) if index < 0 && mask != 0 => Some(Outcome::NotYetValid),
        Err(_) => Some(Outcome::Expired),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn day_mask_bits() {
        let fri_sun = 0b101;
        assert_eq!(days(0, fri_sun), None);
        assert_eq!(days(1, fri_sun), Some(Outcome::NotYetValid));
        assert_eq!(days(2, fri_sun), None);
        assert_eq!(days(3, fri_sun), Some(Outcome::Expired));
        assert_eq!(days(-1, fri_sun), Some(Outcome::NotYetValid));
        assert_eq!(days(31, 1 << 31), None);
        assert_eq!(days(30, 1 << 31), Some(Outcome::NotYetValid));
        assert_eq!(days(32, u32::MAX), Some(Outcome::Expired));
        assert_eq!(days(i64::MIN, 1), Some(Outcome::NotYetValid));
    }
}
