//! The moment of an event: before, during or after its edition, or `open` for a venue.
//!
//! A perpetual event (`perpetual: true`, a venue) has a year-round programme and an edition without
//! dates: its moment is always `open`, with no window and no transition. A dated event follows its
//! edition window, and is never `open`.
//!
//! The edition window starts at the first instant of `startsOn` in the edition's time zone and
//! ends at `dayStartsAt` on the day after `endsOn`, so an overnight festival with a `06:00`
//! boundary ends at 06:00 the morning after its last day. Both ends are day starts as
//! [`crate::time::day_start`] defines them, so a local time inside a clock change follows its
//! rule. `before` is before the window, `during` is inside it (start included),
//! `after` is from its end.
//!
//! For a dated event without both dates, with a date that is not a `YYYY-MM-DD` calendar date,
//! or with `endsOn` before `startsOn`, there is no window and the moment is `before`. Moments
//! follow the clock only: nothing here reads program data. A moment that depended on feed contents
//! would differ on a client that has not synced yet, and a layout must not.

use serde::Serialize;
use serde_json::Value;

use crate::Error;
use crate::time::{self, Date, Time, TimeZone, Timestamp};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Moment {
    Before,
    During,
    After,
    Open,
}

/// The part of a snapshot's `event` that decides the moment.
#[derive(Debug, Clone)]
pub struct MomentEvent {
    /// A perpetual event (a venue): always `open`, whatever the dates.
    pub perpetual: bool,
    pub time_zone: TimeZone,
    pub day_starts_at: Time,
    pub starts_on: Option<Date>,
    pub ends_on: Option<Date>,
}

impl MomentEvent {
    /// Read `{ perpetual, timeZone, dayStartsAt?, startsOn?, endsOn? }`; other keys are ignored.
    /// `perpetual` is whether the event runs a year-round programme (a venue); `timeZone` is an
    /// IANA name; `dayStartsAt` is a local `HH:MM`, and absent (or `null`) means `00:00`. A missing
    /// `perpetual`, a missing or unknown `timeZone` or an invalid `dayStartsAt` is an error, as in a
    /// resolve context. A date that is absent or not a calendar date counts as absent.
    pub fn from_json(v: &Value) -> Result<MomentEvent, Error> {
        let perpetual = v
            .get("perpetual")
            .and_then(Value::as_bool)
            .ok_or_else(|| Error::InvalidContext("`perpetual` is required".into()))?;
        let name = v
            .get("timeZone")
            .and_then(Value::as_str)
            .ok_or_else(|| Error::InvalidContext("`timeZone` is required".into()))?;
        let time_zone = time::time_zone(name)
            .ok_or_else(|| Error::InvalidContext(format!("unknown time zone `{name}`")))?;
        let day_starts_at = match v.get("dayStartsAt") {
            None | Some(Value::Null) => Time::midnight(),
            Some(t) => t.as_str().and_then(time::parse_local_time).ok_or_else(|| {
                Error::InvalidContext("`dayStartsAt` must be a local time `HH:MM`".into())
            })?,
        };
        let date = |key: &str| {
            v.get(key)
                .and_then(Value::as_str)
                .and_then(time::parse_date)
        };
        Ok(MomentEvent {
            perpetual,
            time_zone,
            day_starts_at,
            starts_on: date("startsOn"),
            ends_on: date("endsOn"),
        })
    }

    /// The edition window as `(start, end)`, or `None` when the event has none (a venue never
    /// has one).
    pub fn window(&self) -> Option<(Timestamp, Timestamp)> {
        if self.perpetual {
            return None;
        }
        let (starts_on, ends_on) = (self.starts_on?, self.ends_on?);
        if ends_on < starts_on {
            return None;
        }
        let start = time::day_start(starts_on, &self.time_zone, Time::midnight())?;
        let end = time::day_start(
            ends_on.tomorrow().ok()?,
            &self.time_zone,
            self.day_starts_at,
        )?;
        (start < end).then_some((start, end))
    }
}

/// What [`moment`] returns. Instants serialize as RFC 3339 in UTC (`2027-07-08T22:00:00Z`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Resolution {
    pub moment: Moment,
    /// The first instant of the window. Absent when the event has no window.
    #[serde(skip_serializing_if = "Option::is_none", serialize_with = "instant")]
    pub window_start: Option<Timestamp>,
    /// The first instant after the window. Absent when the event has no window.
    #[serde(skip_serializing_if = "Option::is_none", serialize_with = "instant")]
    pub window_end: Option<Timestamp>,
    /// The next instant the moment changes: the window's start while `before`, its end while
    /// `during`. Absent when it never changes again (`after`, `open`, or no window).
    #[serde(skip_serializing_if = "Option::is_none", serialize_with = "instant")]
    pub next_transition: Option<Timestamp>,
}

fn instant<S: serde::Serializer>(at: &Option<Timestamp>, s: S) -> Result<S::Ok, S::Error> {
    match at {
        Some(at) => s.collect_str(at),
        None => s.serialize_none(),
    }
}

/// The moment of `event` at `now`.
pub fn moment(event: &MomentEvent, now: Timestamp) -> Resolution {
    let Some((start, end)) = event.window() else {
        return Resolution {
            moment: if event.perpetual {
                Moment::Open
            } else {
                Moment::Before
            },
            window_start: None,
            window_end: None,
            next_transition: None,
        };
    };
    let (moment, next_transition) = if now < start {
        (Moment::Before, Some(start))
    } else if now < end {
        (Moment::During, Some(end))
    } else {
        (Moment::After, None)
    };
    Resolution {
        moment,
        window_start: Some(start),
        window_end: Some(end),
        next_transition,
    }
}
