//! A day's timetable for Swift and Kotlin: the core's rule (`openodeon_core::timetable`), held
//! to `packages/schema/vectors/timetable.json`. The apps draw what it answers and decide
//! nothing of it themselves.

use openodeon_core::time;
use openodeon_core::timetable::{self as core, Session};

use crate::{CoreError, Result};

/// A session of the day shown, one that has a start. Instants are milliseconds since the epoch.
#[derive(Debug, Clone, uniffi::Record)]
pub struct TimetableSession {
    pub starts_at_ms: i64,
    pub ends_at_ms: Option<i64>,
    pub place_id: Option<String>,
}

/// A day's timetable.
#[derive(Debug, Clone, uniffi::Record)]
pub struct Timetable {
    /// The lanes in order: a place's id, or nil for the sessions at no place of `place_ids`.
    pub lanes: Vec<Option<String>>,
    /// For each session, in the order given, the index of its lane in `lanes`.
    pub lane_of: Vec<u32>,
    /// For each session, in the order given, the row it is drawn in within its lane, 0 the
    /// first: sessions that overlap as drawn stack, each in the first row free at its start.
    pub row_of: Vec<u32>,
    /// For each lane, how many rows it has: at least one.
    pub lane_rows: Vec<u32>,
    /// For each session, in the order given, its length as drawn, in minutes: at least 20, and
    /// 45 without an end.
    pub drawn_minutes: Vec<u32>,
    /// The hour ruler, on whole hours of the time zone's clock.
    pub axis_start_ms: i64,
    pub axis_end_ms: i64,
    /// The instant at the leading edge of what is in view when the timetable opens.
    pub opens_at_ms: i64,
}

/// The timetable of the `sessions` of one festival day, or nil without a session. `place_ids`
/// is the places' order, `time_zone` an IANA zone, and `now_ms` the current instant when the
/// day shown is the current festival day, else nil.
#[uniffi::export]
pub fn timetable(
    sessions: Vec<TimetableSession>,
    place_ids: Vec<String>,
    time_zone: String,
    now_ms: Option<i64>,
) -> Result<Option<Timetable>> {
    let tz = time::time_zone(&time_zone)
        .ok_or_else(|| CoreError::InvalidInput(format!("unknown time zone: {time_zone}")))?;
    let sessions: Vec<Session> = sessions
        .into_iter()
        .map(|s| Session {
            starts_at: s.starts_at_ms,
            ends_at: s.ends_at_ms,
            place_id: s.place_id,
        })
        .collect();
    Ok(
        core::timetable(&sessions, &place_ids, &tz, now_ms).map(|t| Timetable {
            lanes: t.lanes,
            lane_of: t.lane_of.into_iter().map(|i| i as u32).collect(),
            row_of: t.row_of.into_iter().map(|i| i as u32).collect(),
            lane_rows: t.lane_rows.into_iter().map(|i| i as u32).collect(),
            drawn_minutes: t.drawn_minutes,
            axis_start_ms: t.axis_start,
            axis_end_ms: t.axis_end,
            opens_at_ms: t.opens_at,
        }),
    )
}
