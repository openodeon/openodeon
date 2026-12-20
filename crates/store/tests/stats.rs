//! The insights counters: the body and its flags, and the measurement setting (nothing is
//! counted before a yes or after a no).

use std::path::Path;

use openodeon_store::{Measurement, Store};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

fn ms(instant: &str) -> i64 {
    instant.parse::<jiff::Timestamp>().unwrap().as_millisecond()
}

fn sha(data: &[u8]) -> String {
    Sha256::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Store a snapshot of `en` with this measurement and time zone.
fn put(s: &Store, measurement: &str, time_zone: &str) {
    let data = json!({ "locale": "en", "event": { "id": "e", "timeZone": time_zone },
                       "app": { "measurement": measurement } })
    .to_string()
    .into_bytes();
    s.put_snapshot("en", &sha(&data), &data).unwrap();
}

fn open(dir: &Path, measurement: &str, time_zone: &str) -> Store {
    let s = Store::open(dir.join("event.sqlite")).unwrap();
    put(&s, measurement, time_zone);
    s
}

fn drain(s: &Store, now: &str) -> Option<Value> {
    s.drain_stats(ms(now))
        .unwrap()
        .map(|b| serde_json::from_str(&b).unwrap())
}

/// Drain everything at `now` and acknowledge it.
fn send(s: &Store, now: &str) -> Option<Value> {
    let body = s.drain_stats(ms(now)).unwrap()?;
    s.ack_stats(&body).unwrap();
    Some(serde_json::from_str(&body).unwrap())
}

fn view(s: &Store, id: &str, at: &str) -> bool {
    s.count_stat("view", Some("session"), Some(id), ms(at))
        .unwrap()
}

#[test]
fn first_and_daily_first_across_days() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path(), "always", "Europe/Paris");
    assert!(view(&s, "s1", "2026-07-03T08:10:00Z"));
    assert!(view(&s, "s1", "2026-07-03T08:50:00Z"));
    assert!(view(&s, "s1", "2026-07-03T15:00:00Z"));
    assert!(view(&s, "s2", "2026-07-03T15:01:00Z"));
    assert!(view(&s, "s1", "2026-07-04T09:00:00Z"));
    assert_eq!(
        send(&s, "2026-07-04T09:30:00Z").unwrap(),
        json!({ "v": 1, "hours": [
            { "hour": "2026-07-03T08", "counts": [
                { "m": "view", "k": "session", "id": "s1", "n": 2, "d": 1, "f": 1 } ] },
            { "hour": "2026-07-03T15", "counts": [
                { "m": "view", "k": "session", "id": "s1", "n": 1 },
                { "m": "view", "k": "session", "id": "s2", "n": 1, "d": 1, "f": 1 } ] },
            { "hour": "2026-07-04T09", "counts": [
                { "m": "view", "k": "session", "id": "s1", "n": 1, "d": 1 } ] },
        ] })
    );
    assert_eq!(drain(&s, "2026-07-04T09:30:00Z"), None);
    // A later count in an hour already sent sends the rest, without the flags again.
    assert!(view(&s, "s1", "2026-07-04T09:40:00Z"));
    assert_eq!(
        send(&s, "2026-07-04T09:45:00Z").unwrap()["hours"],
        json!([{ "hour": "2026-07-04T09", "counts": [
            { "m": "view", "k": "session", "id": "s1", "n": 1 } ] }])
    );
}

#[test]
fn turning_the_switch_off_deletes_pending_counts_and_stops_counting() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path(), "choice", "UTC");
    assert_eq!(
        s.measurement().unwrap(),
        Measurement {
            setting: "choice".into(),
            counting: true,
            must_ask: false,
            switch_shown: true,
            switch_on: true,
            preview: false,
        }
    );
    let t = ms("2026-07-03T10:00:00Z");
    assert!(s.app_foreground(t).unwrap());
    assert!(view(&s, "s1", "2026-07-03T10:01:00Z"));
    s.set_measurement_choice(false, t + 120_000).unwrap();
    assert!(!s.measurement().unwrap().counting);
    assert!(!s.measurement().unwrap().switch_on);
    assert_eq!(drain(&s, "2026-07-03T10:05:00Z"), None);
    assert!(!view(&s, "s1", "2026-07-03T10:03:00Z"));
    s.app_background(t + 180_000).unwrap();
    assert!(!s.app_foreground(t + 190_000).unwrap());
    assert_eq!(drain(&s, "2026-07-03T10:05:00Z"), None);
    assert_eq!(s.setting("measurement").unwrap().as_deref(), Some("off"));

    // On again, in the foreground: a session begins, and what was seen before is forgotten.
    s.set_measurement_choice(true, t + 200_000).unwrap();
    assert!(view(&s, "s1", "2026-07-03T10:04:00Z"));
    assert_eq!(
        drain(&s, "2026-07-03T10:05:00Z").unwrap()["hours"][0]["counts"],
        json!([
            { "m": "session", "n": 1, "d": 1, "f": 1 },
            { "m": "view", "k": "session", "id": "s1", "n": 1, "d": 1, "f": 1 },
        ])
    );
}

#[test]
fn ask_counts_nothing_before_a_yes() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path(), "ask", "UTC");
    let m = s.measurement().unwrap();
    assert!(m.must_ask && m.switch_shown && !m.counting && !m.switch_on);
    let t = ms("2026-07-03T10:00:00Z");
    assert!(!s.app_foreground(t).unwrap());
    assert!(!view(&s, "s1", "2026-07-03T10:00:10Z"));
    assert_eq!(drain(&s, "2026-07-03T10:05:00Z"), None);
    // The answer comes while the app is in the foreground: the session begins then.
    s.set_measurement_choice(true, t + 20_000).unwrap();
    let m = s.measurement().unwrap();
    assert!(!m.must_ask && m.counting && m.switch_on);
    assert!(view(&s, "s1", "2026-07-03T10:00:30Z"));
    s.app_background(t + 80_000).unwrap();
    assert_eq!(
        drain(&s, "2026-07-03T10:05:00Z").unwrap()["hours"][0]["counts"],
        json!([
            { "m": "session", "n": 1, "d": 1, "f": 1 },
            { "m": "session_seconds", "n": 60 },
            { "m": "view", "k": "session", "id": "s1", "n": 1, "d": 1, "f": 1 },
        ])
    );

    // A no, answered on another install of the same event, counts nothing.
    let other = tempfile::tempdir().unwrap();
    let s = open(other.path(), "ask", "UTC");
    s.set_measurement_choice(false, t).unwrap();
    let m = s.measurement().unwrap();
    assert!(!m.must_ask && !m.counting && m.switch_shown);
    assert!(!view(&s, "s1", "2026-07-03T10:00:30Z"));
}
