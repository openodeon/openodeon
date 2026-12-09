//! Instants and calendar dates in an IANA time zone.
//!
//! Time zone data is the IANA database bundled into the binary by `jiff`, never the system
//! copy, so every platform evaluates DST rules from the same data.

pub use jiff::Timestamp;
pub use jiff::civil::{Date, Time};
pub use jiff::tz::TimeZone;

/// Parse an RFC 3339 instant with an offset (`2027-07-09T14:00:00Z`). `None` when invalid.
pub fn parse_instant(s: &str) -> Option<Timestamp> {
    s.parse().ok()
}

/// An instant from milliseconds since the Unix epoch. `None` when out of range.
pub fn from_epoch_ms(ms: i64) -> Option<Timestamp> {
    Timestamp::from_millisecond(ms).ok()
}

/// Look up an IANA time zone by name (`Europe/Paris`). `None` when unknown.
pub fn time_zone(name: &str) -> Option<TimeZone> {
    TimeZone::get(name).ok()
}

/// A strict `YYYY-MM-DD` calendar date. `None` for any other shape or an impossible date.
pub fn parse_date(s: &str) -> Option<Date> {
    let b = s.as_bytes();
    let shape = b.len() == 10
        && b[4] == b'-'
        && b[7] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 4 || i == 7 || c.is_ascii_digit());
    if !shape {
        return None;
    }
    s.parse().ok()
}

/// A strict local time `HH:MM` (`00:00` to `23:59`). `None` for any other shape.
pub fn parse_local_time(s: &str) -> Option<Time> {
    let b = s.as_bytes();
    let digits = |i: usize| (b[i] as char).to_digit(10);
    if b.len() != 5 || b[2] != b':' {
        return None;
    }
    let h = digits(0)? * 10 + digits(1)?;
    let m = digits(3)? * 10 + digits(4)?;
    Time::new(i8::try_from(h).ok()?, i8::try_from(m).ok()?, 0, 0).ok()
}

/// The festival day of `at`: the local date `D` in `tz` whose day start, the first instant the
/// clock shows `D` at `day_starts_at` or later, is the latest one at or before `at`.
///
/// That is the local date of `at`, or the date before when the local time of day is earlier
/// than `day_starts_at`, on the wall clock. Two cases differ on a night the clocks change: a
/// boundary inside a skipped hour falls when the clocks jump, and a day that has started does
/// not end again when the clocks go back over its boundary.
pub fn festival_day(at: Timestamp, tz: &TimeZone, day_starts_at: Time) -> Date {
    let local = tz.to_datetime(at);
    let date = local.date();
    if local.time() >= day_starts_at {
        return date;
    }
    // In the repeated hour after a fall-back, the first pass of the boundary may be behind us.
    // (A boundary in a skipped hour is past as soon as the clock shows a later time, above.)
    let boundary = tz.to_ambiguous_timestamp(date.to_datetime(day_starts_at));
    if matches!(boundary.offset(), jiff::tz::AmbiguousOffset::Fold { .. })
        && boundary.earlier().is_ok_and(|start| start <= at)
    {
        return date;
    }
    date.yesterday().unwrap_or(date)
}

/// The start of day `date`: the first instant the clock in `tz` shows `date` at `day_starts_at`
/// or later. A boundary inside a skipped hour falls when the clocks jump, and one
/// inside a repeated hour falls on its first pass. `None` when the instant is out of range.
/// Subtracting `day_starts_at` from the local time instead would put two sessions 30 minutes
/// apart on different days on such a night, and a sort by start would not be chronological.
///
/// [`festival_day`] is its inverse: an instant belongs to the day that started last.
pub fn day_start(date: Date, tz: &TimeZone, day_starts_at: Time) -> Option<Timestamp> {
    use jiff::tz::AmbiguousOffset;
    let boundary = tz.to_ambiguous_timestamp(date.to_datetime(day_starts_at));
    match boundary.offset() {
        AmbiguousOffset::Unambiguous { .. } | AmbiguousOffset::Fold { .. } => {
            boundary.earlier().ok()
        }
        // `earlier` reads the skipped local time with the offset after the jump, which gives an
        // instant before it, and `later` one at or after it. The jump is the transition between.
        AmbiguousOffset::Gap { .. } => {
            let before = boundary.earlier().ok()?;
            let after = boundary.later().ok()?;
            let jump = tz.following(before).next().map(|t| t.timestamp());
            Some(jump.filter(|j| *j <= after).unwrap_or(after))
        }
    }
}
