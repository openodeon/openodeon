//! One festival day's timetable: which lanes it has, in which order, where its hour ruler
//! starts and ends and where it opens (CONTRACT.md, "Timetables"). The apps run this module
//! through UniFFI; `packages/schema/src/timetable.ts` is the same rule for the web, and
//! `packages/schema/vectors/timetable.json` holds both to it.
//!
//! - A place has a lane when a session of the day is at it; sessions at no place, or at a place
//!   that is not in `place_ids`, share one lane (`None`). A place with no session that day has
//!   none.
//! - A lane's sessions still to end are those not over at `now` (an end at or before it; a
//!   session without an end is never over), all of them when the day shown is not the current
//!   festival day (`now` is `None`). A lane with none left is ended.
//! - Lanes are ordered by the start of their first session still to end, earliest first, then in
//!   `place_ids`' order with the lane of no place last. Ended lanes go after the others, ordered
//!   by their first session the same way.
//! - Within a lane, sessions that overlap as drawn stack into rows: taken in the order given,
//!   each goes in the first row free at its start, a row being free from the drawn end of the
//!   session last put in it.
//! - The ruler starts on the hour of the time zone's clock at or before the day's first session
//!   and ends on the whole hour after it at or after the last session's drawn end, at least one
//!   hour.
//! - The timetable opens at `now` when the day shown is the current festival day and `now` is on
//!   the ruler, else at the ruler's start.

use std::collections::HashMap;

use crate::time::{self, TimeZone};

const MINUTE: i64 = 60_000;
const HOUR: i64 = 60 * MINUTE;

/// A session of the day shown. Instants are milliseconds since the Unix epoch.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Session {
    pub starts_at: i64,
    pub ends_at: Option<i64>,
    pub place_id: Option<String>,
}

/// A day's timetable.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Timetable {
    /// The lanes in order: a place's id, or `None` for the sessions at no known place.
    pub lanes: Vec<Option<String>>,
    /// For each session, in the order given, the index of its lane in `lanes`.
    pub lane_of: Vec<usize>,
    /// For each session, in the order given, the row it is drawn in within its lane, 0 the first.
    pub row_of: Vec<usize>,
    /// For each lane, how many rows it has: at least one.
    pub lane_rows: Vec<usize>,
    /// For each session, in the order given, its length as drawn, in minutes.
    pub drawn_minutes: Vec<u32>,
    /// The ruler's first and last instant, on whole hours of the time zone's clock.
    pub axis_start: i64,
    pub axis_end: i64,
    /// The instant at the leading edge of what is in view when the timetable opens.
    pub opens_at: i64,
}

/// Whether a session has ended at `now`: it has an end, at or before `now`.
fn over(s: &Session, now: i64) -> bool {
    s.ends_at.is_some_and(|end| end <= now)
}

/// A session's length as drawn, in minutes: at least 20, and 45 without an end.
pub fn drawn_minutes(s: &Session) -> u32 {
    let Some(end) = s.ends_at else { return 45 };
    // Rounded to the minute, a half up.
    let minutes = (end.saturating_sub(s.starts_at).saturating_add(MINUTE / 2)).div_euclid(MINUTE);
    u32::try_from(minutes.max(20)).unwrap_or(u32::MAX)
}

/// The lanes of one day in order, and each session's lane as an index into them. `now`: the
/// current instant when the day shown is the current festival day, else `None`.
pub fn lanes(
    sessions: &[Session],
    place_ids: &[String],
    now: Option<i64>,
) -> (Vec<Option<String>>, Vec<usize>) {
    let rank: HashMap<&str, usize> = place_ids
        .iter()
        .enumerate()
        .map(|(i, id)| (id.as_str(), i))
        .collect();
    struct Lane<'a> {
        place: Option<&'a str>,
        rank: usize,
        /// The earliest start of its sessions still to end, and of all of them.
        live_from: Option<i64>,
        from: i64,
    }
    let mut found: Vec<Lane> = Vec::new();
    let mut index: HashMap<Option<&str>, usize> = HashMap::new();
    let mut held = Vec::with_capacity(sessions.len());
    for s in sessions {
        let place = s.place_id.as_deref().filter(|id| rank.contains_key(id));
        let at = *index.entry(place).or_insert_with(|| {
            found.push(Lane {
                place,
                rank: place.map_or(place_ids.len(), |id| rank[id]),
                live_from: None,
                from: i64::MAX,
            });
            found.len() - 1
        });
        let lane = &mut found[at];
        lane.from = lane.from.min(s.starts_at);
        if now.is_none_or(|now| !over(s, now)) {
            lane.live_from = Some(lane.live_from.map_or(s.starts_at, |f| f.min(s.starts_at)));
        }
        held.push(at);
    }
    let mut order: Vec<usize> = (0..found.len()).collect();
    order.sort_by_key(|&i| {
        let lane = &found[i];
        (
            lane.live_from.is_none(),
            lane.live_from.unwrap_or(lane.from),
            lane.rank,
        )
    });
    let mut position = vec![0; found.len()];
    for (to, &from) in order.iter().enumerate() {
        position[from] = to;
    }
    (
        order
            .iter()
            .map(|&i| found[i].place.map(str::to_owned))
            .collect(),
        held.into_iter().map(|i| position[i]).collect(),
    )
}

/// The row each session is drawn in within its lane (`lane_of`, of `lanes` lanes), and each
/// lane's number of rows: sessions are taken in the order given, each into the first row of its
/// lane that is free at its start.
pub fn rows(sessions: &[Session], lane_of: &[usize], lanes: usize) -> (Vec<usize>, Vec<usize>) {
    // Per lane, the drawn end of the session last put in each row.
    let mut ends: Vec<Vec<i64>> = vec![Vec::new(); lanes];
    let row_of = sessions
        .iter()
        .zip(lane_of)
        .map(|(s, &lane)| {
            let ends = &mut ends[lane];
            let end = s
                .starts_at
                .saturating_add(i64::from(drawn_minutes(s)) * MINUTE);
            match ends.iter().position(|&e| e <= s.starts_at) {
                Some(row) => {
                    ends[row] = end;
                    row
                }
                None => {
                    ends.push(end);
                    ends.len() - 1
                }
            }
        })
        .collect();
    (row_of, ends.iter().map(|e| e.len().max(1)).collect())
}

/// The ruler: from the hour of `tz`'s clock at or before the day's first session to the whole
/// hour after it at or after the last drawn end, at least one hour. `None` without a session
/// or with an instant out of range.
pub fn axis(sessions: &[Session], tz: &TimeZone) -> Option<(i64, i64)> {
    let first = sessions.iter().map(|s| s.starts_at).min()?;
    let whole = first - first.rem_euclid(MINUTE);
    let minute = i64::from(tz.to_datetime(time::from_epoch_ms(whole)?).minute());
    let start = whole - minute * MINUTE;
    let last = sessions
        .iter()
        .map(|s| {
            s.starts_at
                .saturating_add(i64::from(drawn_minutes(s)) * MINUTE)
        })
        .max()?;
    let span = last.saturating_sub(start);
    let hours = (span.saturating_add(HOUR - 1)).div_euclid(HOUR).max(1);
    Some((start, start.checked_add(hours.checked_mul(HOUR)?)?))
}

/// Where the timetable opens: `now` when the day shown is the current festival day (`now` is
/// `Some`) and it is on the ruler, from `axis_start` to `axis_end`; else the ruler's start.
pub fn opens_at(axis_start: i64, axis_end: i64, now: Option<i64>) -> i64 {
    match now {
        Some(now) if now >= axis_start && now <= axis_end => now,
        _ => axis_start,
    }
}

/// The timetable of the day's `sessions`, or `None` without a session.
pub fn timetable(
    sessions: &[Session],
    place_ids: &[String],
    tz: &TimeZone,
    now: Option<i64>,
) -> Option<Timetable> {
    let (axis_start, axis_end) = axis(sessions, tz)?;
    let (lanes, lane_of) = lanes(sessions, place_ids, now);
    let (row_of, lane_rows) = rows(sessions, &lane_of, lanes.len());
    Some(Timetable {
        lanes,
        lane_of,
        row_of,
        lane_rows,
        drawn_minutes: sessions.iter().map(drawn_minutes).collect(),
        axis_start,
        axis_end,
        opens_at: opens_at(axis_start, axis_end, now),
    })
}
