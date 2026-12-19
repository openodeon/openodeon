//! Insights counters: what the app counts, per UTC hour, and what it sends.
//!
//! The app reports occurrences ([`Store::count_stat`]) and its foreground and background
//! ([`Store::app_foreground`], [`Store::app_background`]); the store adds them to `stat_counts`
//! in the UTC hour the phone's clock gives, and keeps in `stat_seen` the last day each counter
//! was counted, a local day of the current edition's time zone (the snapshot's `event.timeZone`),
//! which sets the hour's `daily_first` and `first`. Nothing else is kept: no list of what the
//! person did.
//!
//! Whether anything is counted follows the snapshot's `app.measurement` (kept when a snapshot is
//! stored), the person's choice (the `measurement` setting, written by
//! [`Store::set_measurement_choice`]) and whether this store is an openodeon Go preview
//! ([`Store::mark_preview`]); see [`Store::measurement`]. While counting is off, every counting
//! call does nothing and [`Store::drain_stats`] has nothing to send.
//!
//! Sending is the app's: it posts what [`Store::drain_stats`] returns to
//! `POST /v1/devices/{id}/stats` and, on 204, passes the same body to [`Store::ack_stats`].

use std::sync::atomic::Ordering;

use jiff::civil::DateTime;
use jiff::{Span, Timestamp};
use openodeon_core::generated::{
    PromoSlot, StatKind, StatMetric, StatsBody, StatsCount, StatsHour,
};
use openodeon_core::time::{TimeZone, from_epoch_ms, time_zone};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use crate::{Error, Result, Store, lock, meta, set_meta};

/// The version of the stats body.
pub const STATS_VERSION: i64 = 1;
/// Largest stats body, in bytes.
pub const STATS_BODY_MAX: usize = 16 * 1024;
/// Counts in one body, over all its hours.
pub const STATS_COUNTS_MAX: usize = 200;
/// Largest `n` of a count.
pub const STAT_COUNT_MAX: i64 = 10_000;
/// Largest `n` of a `session_seconds` count.
pub const STAT_SECONDS_MAX: i64 = 86_400;
/// Longest ref id.
pub const STAT_REF_ID_MAX: usize = 64;
/// An hour is sent while it is at most this many days old; older rows are dropped.
pub const STATS_HOUR_PAST_DAYS: i64 = 7;
/// Coming back to the foreground within this many milliseconds continues the session.
pub const SESSION_GAP_MS: i64 = 30_000;
/// The foreground seconds of one session counted at most.
pub const SESSION_SECONDS_MAX: i64 = 4 * 3600;

/// The setting holding the person's choice: `on` or `off`, absent before one.
pub const MEASUREMENT_SETTING: &str = "measurement";

const META_MEASUREMENT: &str = "statsMeasurement";
const META_TIME_ZONE: &str = "statsTimeZone";
const META_PREVIEW: &str = "statsPreview";
const META_SESSION: &str = "statsSession";

const NONE: &[StatKind] = &[];
const SCREEN: &[StatKind] = &[StatKind::Screen];
const VIEW: &[StatKind] = &[
    StatKind::Session,
    StatKind::Activity,
    StatKind::Participant,
    StatKind::Place,
    StatKind::Article,
    StatKind::Partner,
];
const PROMOTED: &[StatKind] = &[StatKind::Partner, StatKind::Promo, StatKind::PromoSlot];
const PUSH: &[StatKind] = &[StatKind::Push];

/// The kinds of a metric the app counts (empty for a metric of the whole event), or `None` for
/// a metric the app does not count. `STAT_METRIC_INFO` of `packages/schema/src/insights.ts`,
/// for the `app` surface.
fn app_kinds(metric: &StatMetric) -> Option<&'static [StatKind]> {
    match metric {
        StatMetric::Session
        | StatMetric::SessionSeconds
        | StatMetric::TicketClick
        | StatMetric::MapOpen
        | StatMetric::PushAskShown
        | StatMetric::PushAskAllow
        | StatMetric::PushAskLater => Some(NONE),
        StatMetric::ScreenView => Some(SCREEN),
        StatMetric::View => Some(VIEW),
        StatMetric::Impression | StatMetric::Click => Some(PROMOTED),
        StatMetric::PushOpen => Some(PUSH),
        StatMetric::PageView
        | StatMetric::Referrer
        | StatMetric::Visitor
        | StatMetric::Unknown(_) => None,
    }
}

fn valid_ref_id(id: &str) -> bool {
    (1..=STAT_REF_ID_MAX).contains(&id.len())
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

/// A `promo_slot` ref id: the promo's id in lowercase, `:`, one of the slots ([`PromoSlot::KNOWN`],
/// `PROMO_SLOTS` of `packages/schema/src/promos.ts`).
fn valid_promo_slot_ref_id(id: &str) -> bool {
    let Some((promo, slot)) = id.split_once(':') else {
        return false;
    };
    let uuid = promo.len() == 36
        && promo.bytes().enumerate().all(|(i, b)| match i {
            8 | 13 | 18 | 23 => b == b'-',
            _ => b.is_ascii_digit() || (b'a'..=b'f').contains(&b),
        });
    uuid && PromoSlot::KNOWN.iter().any(|s| s.as_str() == slot)
}

/// Whether `id` is a ref id of `kind`: `{promo id}:{slot}` for `promo_slot`, 1 to
/// [`STAT_REF_ID_MAX`] of `A-Z a-z 0-9 _ -` for any other kind.
fn valid_ref_id_of(kind: &str, id: &str) -> bool {
    if kind == StatKind::PromoSlot.as_str() {
        valid_promo_slot_ref_id(id)
    } else {
        valid_ref_id(id)
    }
}

fn cap(metric: &str) -> i64 {
    if metric == StatMetric::SessionSeconds.as_str() {
        STAT_SECONDS_MAX
    } else {
        STAT_COUNT_MAX
    }
}

/// What the app does about counting, from the snapshot's `measurement` and the person's choice.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Measurement {
    /// The snapshot's `app.measurement` (`choice`, `always`, `ask`, `off`); `off` before a
    /// snapshot that has one is stored.
    pub setting: String,
    /// Counting calls count, and there may be something to send.
    pub counting: bool,
    /// The app asks now whether to count (`ask`, no answer yet), then calls
    /// [`Store::set_measurement_choice`] with the answer.
    pub must_ask: bool,
    /// The settings screen shows a switch to turn counting off (`choice` and `ask`).
    pub switch_shown: bool,
    /// The switch's position: the person's choice, or on for `choice` before one is made.
    pub switch_on: bool,
    /// This store is an openodeon Go preview: nothing is counted or sent.
    pub preview: bool,
}

fn measurement_of(conn: &Connection) -> Result<Measurement> {
    let setting = meta(conn, META_MEASUREMENT)?.unwrap_or_else(|| "off".into());
    let preview = meta(conn, META_PREVIEW)?.is_some();
    let choice: Option<bool> = conn
        .query_row(
            "SELECT value FROM settings WHERE key = ?1",
            [MEASUREMENT_SETTING],
            |r| r.get::<_, String>(0),
        )
        .optional()?
        .map(|v| v == "on");
    let (counting, must_ask, switch_shown, switch_on) = match setting.as_str() {
        _ if preview => (false, false, false, false),
        "always" => (true, false, false, true),
        "choice" => {
            let on = choice != Some(false);
            (on, false, true, on)
        }
        "ask" => {
            let on = choice == Some(true);
            (on, choice.is_none(), true, on)
        }
        _ => (false, false, false, false),
    };
    Ok(Measurement {
        setting,
        counting,
        must_ask,
        switch_shown,
        switch_on,
        preview,
    })
}

/// The current edition's time zone when counting is on, else `None`.
fn counting_zone(conn: &Connection) -> Result<Option<TimeZone>> {
    if !measurement_of(conn)?.counting {
        return Ok(None);
    }
    Ok(meta(conn, META_TIME_ZONE)?.and_then(|z| time_zone(&z)))
}

/// Delete every counter, what was seen and the session, when counting is off. `stat_seen` goes
/// too, sent or not: it is a list of what the person opened. An install that turns counting on
/// again therefore sends its firsts again.
fn purge_if_off(conn: &Connection) -> Result<()> {
    if !measurement_of(conn)?.counting {
        conn.execute_batch("DELETE FROM stat_counts; DELETE FROM stat_seen;")?;
        set_meta(conn, META_SESSION, None)?;
    }
    Ok(())
}

/// Keep the snapshot's `app.measurement` and `event.timeZone`, in the transaction that stores
/// it. Counting stops, and the counters are deleted, when the new value turns it off.
pub(crate) fn snapshot_stored(conn: &Connection, doc: &Value) -> Result<()> {
    let text = |p: &str| doc.pointer(p).and_then(Value::as_str);
    set_meta(conn, META_MEASUREMENT, text("/app/measurement"))?;
    set_meta(conn, META_TIME_ZONE, text("/event/timeZone"))?;
    purge_if_off(conn)
}

fn instant(now_ms: i64) -> Result<Timestamp> {
    from_epoch_ms(now_ms).ok_or_else(|| Error::InvalidInput(format!("now {now_ms} out of range")))
}

/// `YYYY-MM-DDTHH` of a UTC time.
fn hour_of(t: DateTime) -> String {
    format!(
        "{:04}-{:02}-{:02}T{:02}",
        t.year(),
        t.month(),
        t.day(),
        t.hour()
    )
}

/// Add `n` to a counter in the UTC hour of `at`. With `seen`, the counter's `stat_seen` row
/// decides the hour's `daily_first` and `first` and moves to the day of `at` in `tz`.
fn add(
    conn: &Connection,
    tz: &TimeZone,
    at: Timestamp,
    counter: (&str, &str, &str),
    n: i64,
    seen: bool,
) -> Result<()> {
    let (metric, kind, ref_id) = counter;
    let hour = hour_of(TimeZone::UTC.to_datetime(at));
    let (mut daily_first, mut first) = (0, 0);
    if seen {
        let day = tz.to_datetime(at).date().to_string();
        let last: Option<String> = conn
            .query_row(
                "SELECT day FROM stat_seen WHERE metric = ?1 AND kind = ?2 AND ref_id = ?3",
                params![metric, kind, ref_id],
                |r| r.get(0),
            )
            .optional()?;
        match &last {
            None => (daily_first, first) = (1, 1),
            Some(l) if *l < day => daily_first = 1,
            Some(_) => {}
        }
        // A clock set back does not move the day back.
        conn.execute(
            "INSERT INTO stat_seen (metric, kind, ref_id, day) VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT (metric, kind, ref_id) DO UPDATE SET day = max(day, excluded.day)",
            params![metric, kind, ref_id, day],
        )?;
    }
    conn.execute(
        "INSERT INTO stat_counts (hour, metric, kind, ref_id, n, daily_first, first, pending)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, min(?5, ?8))
         ON CONFLICT (hour, metric, kind, ref_id) DO UPDATE SET n = n + excluded.n,
           daily_first = max(daily_first, excluded.daily_first),
           first = max(first, excluded.first),
           pending = min(pending + excluded.n, ?8)",
        params![
            hour,
            metric,
            kind,
            ref_id,
            n,
            daily_first,
            first,
            cap(metric)
        ],
    )?;
    Ok(())
}

/// The session as kept in `meta`: when it began, since when the app is in the foreground (none
/// while in the background), the foreground milliseconds counted so far, and when the app last
/// went to the background.
#[derive(Debug, Default, Clone, Copy)]
struct Session {
    start: i64,
    foreground: Option<i64>,
    ms: i64,
    background: Option<i64>,
}

impl Session {
    fn load(conn: &Connection) -> Result<Option<Session>> {
        let Some(s) = meta(conn, META_SESSION)? else {
            return Ok(None);
        };
        let mut f = s.split(' ');
        let mut next = || f.next().and_then(|v| v.parse::<i64>().ok());
        let start = next();
        let foreground = next();
        let ms = next();
        let background = next();
        Ok(start.zip(ms).map(|(start, ms)| Session {
            start,
            foreground,
            ms,
            background,
        }))
    }

    fn save(&self, conn: &Connection) -> Result<()> {
        let opt = |v: Option<i64>| v.map_or("-".to_string(), |v| v.to_string());
        let s = format!(
            "{} {} {} {}",
            self.start,
            opt(self.foreground),
            self.ms,
            opt(self.background)
        );
        set_meta(conn, META_SESSION, Some(&s))
    }

    fn seconds(&self) -> i64 {
        (self.ms / 1000).min(SESSION_SECONDS_MAX)
    }
}

/// Begin a session at `now_ms`: count `session` in its hour.
fn begin_session(conn: &Connection, tz: &TimeZone, now_ms: i64) -> Result<()> {
    add(
        conn,
        tz,
        instant(now_ms)?,
        (StatMetric::Session.as_str(), "", ""),
        1,
        true,
    )?;
    Session {
        start: now_ms,
        foreground: Some(now_ms),
        ms: 0,
        background: None,
    }
    .save(conn)
}

/// The exact length of the JSON body being built: `{"v":1,"hours":[...]}`.
struct BodySize(usize);

impl BodySize {
    fn new() -> Self {
        BodySize(r#"{"v":1,"hours":[]}"#.len())
    }
    /// What a new hour adds, after `hours` hours.
    fn hour(hour: &str, hours: usize) -> usize {
        r#"{"hour":"","counts":[]}"#.len() + hour.len() + usize::from(hours > 0)
    }
    /// What a count adds, after `counts` counts of its hour.
    fn count(count: &StatsCount, counts: usize) -> usize {
        serde_json::to_string(count).map_or(usize::MAX / 4, |s| s.len()) + usize::from(counts > 0)
    }
}

impl Store {
    /// What the app does about counting now. See [`Measurement`].
    pub fn measurement(&self) -> Result<Measurement> {
        self.read(measurement_of)
    }

    /// Record the person's answer, or the switch's new position. Off stops counting and deletes
    /// the counters not sent yet, with what was seen and the session. On while the app is in the
    /// foreground begins a session at `now_ms` (epoch ms, phone clock).
    pub fn set_measurement_choice(&self, on: bool, now_ms: i64) -> Result<()> {
        let mut conn = lock(&self.writer);
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO settings (key, value) VALUES (?1, ?2)
             ON CONFLICT (key) DO UPDATE SET value = excluded.value",
            params![MEASUREMENT_SETTING, if on { "on" } else { "off" }],
        )?;
        purge_if_off(&tx)?;
        if self.foreground.load(Ordering::SeqCst)
            && let Some(tz) = counting_zone(&tx)?
            && Session::load(&tx)?.is_none_or(|s| s.foreground.is_none())
        {
            begin_session(&tx, &tz, now_ms)?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Mark this store as an openodeon Go preview's: it never counts or sends.
    pub fn mark_preview(&self) -> Result<()> {
        let mut conn = lock(&self.writer);
        let tx = conn.transaction()?;
        set_meta(&tx, META_PREVIEW, Some("1"))?;
        purge_if_off(&tx)?;
        tx.commit()?;
        Ok(())
    }

    /// Count one occurrence of `metric` at `now_ms` (epoch ms, phone clock), with its kind and
    /// ref id, or neither for a metric of the whole event. Returns whether it was counted: false
    /// while counting is off. Fails with [`Error::InvalidInput`] for a metric the app does not
    /// count (`session` and `session_seconds` come from [`Store::app_foreground`] and
    /// [`Store::app_background`]), a kind that does not fit it, or a bad ref id.
    pub fn count_stat(
        &self,
        metric: &str,
        kind: Option<&str>,
        ref_id: Option<&str>,
        now_ms: i64,
    ) -> Result<bool> {
        let m = StatMetric::from_wire(metric);
        let Some(kinds) = app_kinds(&m) else {
            return Err(Error::InvalidInput(format!(
                "{metric} is not a metric the app counts"
            )));
        };
        if matches!(m, StatMetric::Session | StatMetric::SessionSeconds) {
            return Err(Error::InvalidInput(format!(
                "{metric} is counted by app_foreground and app_background"
            )));
        }
        match (kind, ref_id) {
            (None, None) if kinds.is_empty() => {}
            (Some(k), Some(id)) if kinds.contains(&StatKind::from_wire(k)) => {
                if !valid_ref_id_of(k, id) {
                    return Err(Error::InvalidInput(if k == StatKind::PromoSlot.as_str() {
                        format!("ref id {id:?} is not a promo's id, `:` and a slot")
                    } else {
                        format!("ref id {id:?} is not 1 to {STAT_REF_ID_MAX} of A-Z a-z 0-9 _ -")
                    }));
                }
            }
            _ => {
                return Err(Error::InvalidInput(format!(
                    "{metric} takes {}",
                    if kinds.is_empty() {
                        "no kind and no ref id".to_string()
                    } else {
                        let names: Vec<&str> = kinds.iter().map(StatKind::as_str).collect();
                        format!("a ref id and a kind of {}", names.join(", "))
                    }
                )));
            }
        }
        let at = instant(now_ms)?;
        let mut conn = lock(&self.writer);
        let tx = conn.transaction()?;
        let Some(tz) = counting_zone(&tx)? else {
            return Ok(false);
        };
        add(
            &tx,
            &tz,
            at,
            (metric, kind.unwrap_or(""), ref_id.unwrap_or("")),
            1,
            true,
        )?;
        tx.commit()?;
        Ok(true)
    }

    /// The app came to the foreground at `now_ms`. Within 30 seconds of going to the background
    /// the session goes on; otherwise a new one begins and `session` is counted. Returns whether
    /// a session began. A second call without [`Store::app_background`] in between does nothing.
    pub fn app_foreground(&self, now_ms: i64) -> Result<bool> {
        let mut conn = lock(&self.writer);
        if self.foreground.swap(true, Ordering::SeqCst) {
            return Ok(false);
        }
        let tx = conn.transaction()?;
        let Some(tz) = counting_zone(&tx)? else {
            return Ok(false);
        };
        // A session still in the foreground was left by a process that ended without going to
        // the background: its last stretch is not counted, and a new session begins.
        let goes_on = Session::load(&tx)?.filter(|s| {
            s.foreground.is_none()
                && s.background
                    .is_some_and(|b| (b..=b + SESSION_GAP_MS).contains(&now_ms))
        });
        let began = match goes_on {
            Some(mut s) => {
                s.foreground = Some(now_ms);
                s.save(&tx)?;
                false
            }
            None => {
                begin_session(&tx, &tz, now_ms)?;
                true
            }
        };
        tx.commit()?;
        Ok(began)
    }

    /// The app went to the background at `now_ms`: the stretch since it came to the foreground
    /// is added to the session's `session_seconds`, in the hour the session began, up to four
    /// hours a session.
    pub fn app_background(&self, now_ms: i64) -> Result<()> {
        let mut conn = lock(&self.writer);
        if !self.foreground.swap(false, Ordering::SeqCst) {
            return Ok(());
        }
        let tx = conn.transaction()?;
        let Some(tz) = counting_zone(&tx)? else {
            return Ok(());
        };
        let Some(mut s) = Session::load(&tx)? else {
            return Ok(());
        };
        let Some(since) = s.foreground else {
            return Ok(());
        };
        let before = s.seconds();
        s.ms += (now_ms - since).max(0);
        let added = s.seconds() - before;
        if added > 0 {
            let counter = (StatMetric::SessionSeconds.as_str(), "", "");
            add(&tx, &tz, instant(s.start)?, counter, added, false)?;
        }
        s.foreground = None;
        s.background = Some(now_ms);
        s.save(&tx)?;
        tx.commit()?;
        Ok(())
    }

    /// The body of `POST /v1/devices/{id}/stats` (JSON, ready to send) with the pending counts,
    /// oldest hour first, at most 200 counts and 16 KB; `None` when there is nothing to send or
    /// counting is off. Rows of hours more than seven days before the UTC hour of `now_ms` are
    /// deleted, sent or not; hours after it stay for later. Send one body at a time, and pass it
    /// to [`Store::ack_stats`] once the server answers 204.
    pub fn drain_stats(&self, now_ms: i64) -> Result<Option<String>> {
        let at = instant(now_ms)?;
        let mut conn = lock(&self.writer);
        let tx = conn.transaction()?;
        if counting_zone(&tx)?.is_none() {
            return Ok(None);
        }
        let utc = TimeZone::UTC.to_datetime(at);
        let current = hour_of(utc);
        // An hour back from the server's limit, so a server clock a little ahead accepts it.
        let earliest = utc
            .checked_sub(Span::new().hours(STATS_HOUR_PAST_DAYS * 24 - 1))
            .map(hour_of)
            .unwrap_or_default();
        tx.execute("DELETE FROM stat_counts WHERE hour < ?1", [&earliest])?;
        let rows: Vec<(String, String, String, String, i64, i64, i64)> = {
            let mut stmt = tx.prepare(
                "SELECT hour, metric, kind, ref_id, pending, daily_first, first FROM stat_counts
                 WHERE (pending > 0 OR daily_first = 1 OR first = 1) AND hour <= ?1
                 ORDER BY hour, metric, kind, ref_id",
            )?;
            stmt.query_map([&current], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                ))
            })?
            .collect::<rusqlite::Result<_>>()?
        };
        tx.commit()?;
        drop(conn);

        let mut body = StatsBody {
            v: STATS_VERSION,
            hours: Vec::new(),
        };
        let mut size = BodySize::new();
        for (hour, metric, kind, ref_id, pending, d, f) in rows.into_iter().take(STATS_COUNTS_MAX) {
            let flag = |v: i64| (v == 1).then_some(1);
            let count = StatsCount {
                m: StatMetric::from_wire(&metric),
                k: (!kind.is_empty()).then(|| StatKind::from_wire(&kind)),
                id: (!ref_id.is_empty()).then_some(ref_id),
                n: pending,
                d: flag(d),
                f: flag(f),
            };
            let new_hour = body.hours.last().is_none_or(|h| h.hour != hour);
            let grow = if new_hour {
                BodySize::hour(&hour, body.hours.len()) + BodySize::count(&count, 0)
            } else {
                let n = body.hours.last().map_or(0, |h| h.counts.len());
                BodySize::count(&count, n)
            };
            if size.0 + grow > STATS_BODY_MAX {
                break;
            }
            size.0 += grow;
            if new_hour {
                body.hours.push(StatsHour {
                    hour,
                    counts: vec![count],
                });
            } else if let Some(h) = body.hours.last_mut() {
                h.counts.push(count);
            }
        }
        if body.hours.is_empty() {
            return Ok(None);
        }
        serde_json::to_string(&body)
            .map(Some)
            .map_err(|e| Error::InvalidInput(e.to_string()))
    }

    /// The server answered 204 to `sent`, a body [`Store::drain_stats`] returned: its counts are
    /// no longer pending. Counts added since stay pending.
    pub fn ack_stats(&self, sent: &str) -> Result<()> {
        let body: StatsBody =
            serde_json::from_str(sent).map_err(|e| Error::InvalidInput(format!("sent: {e}")))?;
        let mut conn = lock(&self.writer);
        let tx = conn.transaction()?;
        for h in &body.hours {
            for c in &h.counts {
                tx.execute(
                    "UPDATE stat_counts SET pending = max(pending - ?5, 0),
                       daily_first = CASE WHEN ?6 = 1 THEN 0 ELSE daily_first END,
                       first = CASE WHEN ?7 = 1 THEN 0 ELSE first END
                     WHERE hour = ?1 AND metric = ?2 AND kind = ?3 AND ref_id = ?4",
                    params![
                        h.hour,
                        c.m.as_str(),
                        c.k.as_ref().map_or("", StatKind::as_str),
                        c.id.as_deref().unwrap_or(""),
                        c.n,
                        c.d.unwrap_or(0),
                        c.f.unwrap_or(0),
                    ],
                )?;
            }
        }
        tx.commit()?;
        Ok(())
    }
}
