//! The insights counters: flags, UTC hours and local days, sessions, the body, acknowledgements and
//! the measurement setting.

use std::path::Path;

use openodeon_store::{Error, Measurement, Store};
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
fn hours_are_utc_and_days_the_current_editions() {
    let dir = tempfile::tempdir().unwrap();
    // UTC-7 in July, whatever the zone of the machine running the test.
    let s = open(dir.path(), "always", "America/Los_Angeles");
    s.count_stat("map_open", None, None, ms("2026-07-03T03:00:00Z"))
        .unwrap();
    // The same local day (July 2nd), the next UTC day: not the day's first.
    s.count_stat("map_open", None, None, ms("2026-07-03T06:30:00Z"))
        .unwrap();
    // The same UTC day, the next local day: the day's first.
    s.count_stat("map_open", None, None, ms("2026-07-03T07:30:00Z"))
        .unwrap();
    assert_eq!(
        drain(&s, "2026-07-03T08:00:00Z").unwrap()["hours"],
        json!([
            { "hour": "2026-07-03T03", "counts": [{ "m": "map_open", "n": 1, "d": 1, "f": 1 }] },
            { "hour": "2026-07-03T06", "counts": [{ "m": "map_open", "n": 1 }] },
            { "hour": "2026-07-03T07", "counts": [{ "m": "map_open", "n": 1, "d": 1 }] },
        ])
    );
}

#[test]
fn a_session_goes_on_when_the_app_comes_back_within_30_seconds() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path(), "choice", "UTC");
    let t = ms("2026-07-03T18:59:00Z");
    assert!(s.app_foreground(t).unwrap());
    assert!(
        !s.app_foreground(t + 5_000).unwrap(),
        "already in the foreground"
    );
    s.app_background(t + 60_000).unwrap();
    // Back after 30 s exactly: the same session.
    assert!(!s.app_foreground(t + 90_000).unwrap());
    s.app_background(t + 150_500).unwrap();
    // Back after 31 s: a new one, in the next hour.
    assert!(s.app_foreground(t + 181_500).unwrap());
    s.app_background(t + 191_500).unwrap();
    assert_eq!(
        drain(&s, "2026-07-03T19:10:00Z").unwrap()["hours"],
        json!([
            { "hour": "2026-07-03T18", "counts": [
                { "m": "session", "n": 1, "d": 1, "f": 1 },
                { "m": "session_seconds", "n": 120 } ] },
            { "hour": "2026-07-03T19", "counts": [
                { "m": "session", "n": 1 },
                { "m": "session_seconds", "n": 10 } ] },
        ])
    );
}

#[test]
fn a_session_counts_four_hours_at_most_in_the_hour_it_began() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path(), "always", "UTC");
    let t = ms("2026-07-03T10:30:00Z");
    assert!(s.app_foreground(t).unwrap());
    s.app_background(t + 3 * 3_600_000).unwrap();
    assert!(!s.app_foreground(t + 3 * 3_600_000 + 10_000).unwrap());
    s.app_background(t + 6 * 3_600_000).unwrap();
    assert_eq!(
        drain(&s, "2026-07-03T17:00:00Z").unwrap()["hours"],
        json!([{ "hour": "2026-07-03T10", "counts": [
            { "m": "session", "n": 1, "d": 1, "f": 1 },
            { "m": "session_seconds", "n": 14_400 } ] }])
    );
}

#[test]
fn a_session_left_in_the_foreground_by_another_process_ends() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path(), "always", "UTC");
    let t = ms("2026-07-03T10:00:00Z");
    assert!(s.app_foreground(t).unwrap());
    drop(s);
    let s = Store::open(dir.path().join("event.sqlite")).unwrap();
    s.app_background(t + 10_000).unwrap(); // not in the foreground in this process: nothing
    assert!(s.app_foreground(t + 20_000).unwrap());
    let body = drain(&s, "2026-07-03T10:30:00Z").unwrap();
    assert_eq!(
        body["hours"][0]["counts"],
        json!([{ "m": "session", "n": 2, "d": 1, "f": 1 }])
    );
}

#[test]
fn a_body_holds_200_counts_and_16_kb_at_most() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path(), "always", "UTC");
    for i in 0..250 {
        s.count_stat(
            "screen_view",
            Some("screen"),
            Some(&format!("s{i:03}")),
            ms("2026-07-03T10:00:00Z"),
        )
        .unwrap();
    }
    let first = send(&s, "2026-07-03T11:00:00Z").unwrap();
    let counts = first["hours"][0]["counts"].as_array().unwrap();
    assert_eq!(counts.len(), 200);
    assert_eq!(counts[0]["id"], "s000");
    let second = send(&s, "2026-07-03T11:00:00Z").unwrap();
    assert_eq!(second["hours"][0]["counts"].as_array().unwrap().len(), 50);
    assert_eq!(drain(&s, "2026-07-03T11:00:00Z"), None);

    // Long ref ids: the size stops the body first, and it is exactly what was measured.
    for i in 0..200 {
        let id = format!("{i:0>64}");
        s.count_stat(
            "impression",
            Some("partner"),
            Some(&id),
            ms("2026-07-03T10:00:00Z"),
        )
        .unwrap();
    }
    let body = s.drain_stats(ms("2026-07-03T11:00:00Z")).unwrap().unwrap();
    assert!(body.len() <= 16 * 1024, "{}", body.len());
    let v: Value = serde_json::from_str(&body).unwrap();
    let n = v["hours"][0]["counts"].as_array().unwrap().len();
    assert!(n < 200);
    let one = serde_json::to_string(&v["hours"][0]["counts"][0])
        .unwrap()
        .len();
    assert!(body.len() + one + 1 > 16 * 1024, "one more count would fit");
}

#[test]
fn the_notification_sheet_is_counted_for_the_whole_event() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path(), "always", "UTC");
    for metric in ["push_ask_shown", "push_ask_allow", "push_ask_later"] {
        assert!(
            s.count_stat(metric, None, None, ms("2026-07-03T03:00:00Z"))
                .unwrap()
        );
        // It has no kind.
        assert!(
            s.count_stat(metric, Some("push"), Some("p"), ms("2026-07-03T03:00:00Z"))
                .is_err()
        );
    }
}

#[test]
fn old_hours_are_dropped_and_later_ones_wait() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path(), "always", "UTC");
    s.count_stat("ticket_click", None, None, ms("2026-07-01T10:00:00Z"))
        .unwrap();
    s.count_stat("ticket_click", None, None, ms("2026-07-02T09:00:00Z"))
        .unwrap();
    s.count_stat("ticket_click", None, None, ms("2026-07-08T12:00:00Z"))
        .unwrap();
    let body = send(&s, "2026-07-08T10:30:00Z").unwrap();
    let hours: Vec<&str> = body["hours"]
        .as_array()
        .unwrap()
        .iter()
        .map(|h| h["hour"].as_str().unwrap())
        .collect();
    // More than seven days back (less an hour of margin) is gone; the hour ahead waits.
    assert_eq!(hours, ["2026-07-02T09"]);
    assert_eq!(drain(&s, "2026-07-08T10:30:00Z"), None);
    assert_eq!(
        drain(&s, "2026-07-08T12:00:00Z").unwrap()["hours"][0]["hour"],
        "2026-07-08T12"
    );
}

#[test]
fn n_is_capped() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path(), "always", "UTC");
    let t = ms("2026-07-03T10:00:00Z");
    for i in 0..10_003 {
        s.count_stat("click", Some("partner"), Some("p"), t + i)
            .unwrap();
    }
    let body = drain(&s, "2026-07-03T10:30:00Z").unwrap();
    assert_eq!(body["hours"][0]["counts"][0]["n"], 10_000);
}

#[test]
fn counts_added_between_drain_and_ack_stay_pending() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path(), "always", "UTC");
    for _ in 0..3 {
        s.count_stat(
            "push_open",
            Some("push"),
            Some("n1"),
            ms("2026-07-03T10:00:00Z"),
        )
        .unwrap();
    }
    let sent = s.drain_stats(ms("2026-07-03T10:05:00Z")).unwrap().unwrap();
    for _ in 0..2 {
        s.count_stat(
            "push_open",
            Some("push"),
            Some("n1"),
            ms("2026-07-03T10:01:00Z"),
        )
        .unwrap();
    }
    // A failed send: nothing acknowledged, the same body and more next time.
    assert_eq!(
        drain(&s, "2026-07-03T10:05:00Z").unwrap()["hours"][0]["counts"][0],
        json!({ "m": "push_open", "k": "push", "id": "n1", "n": 5, "d": 1, "f": 1 })
    );
    s.ack_stats(&sent).unwrap();
    assert_eq!(
        drain(&s, "2026-07-03T10:05:00Z").unwrap()["hours"][0]["counts"][0],
        json!({ "m": "push_open", "k": "push", "id": "n1", "n": 2 })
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

#[test]
fn off_always_a_preview_and_a_store_with_no_snapshot() {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open(dir.path().join("event.sqlite")).unwrap();
    // No snapshot: off.
    assert_eq!(s.measurement().unwrap().setting, "off");
    assert!(!view(&s, "s1", "2026-07-03T10:00:00Z"));

    put(&s, "always", "UTC");
    let m = s.measurement().unwrap();
    assert!(m.counting && !m.switch_shown && !m.must_ask);
    // `always` has no switch: a choice stored anyway changes nothing.
    s.set_measurement_choice(false, 0).unwrap();
    assert!(view(&s, "s1", "2026-07-03T10:00:00Z"));

    // The organizer turns it off: the counters go with it.
    put(&s, "off", "UTC");
    assert!(!s.measurement().unwrap().counting);
    put(&s, "always", "UTC");
    assert_eq!(drain(&s, "2026-07-03T10:05:00Z"), None);

    // openodeon Go: nothing, whatever the snapshot says.
    s.mark_preview().unwrap();
    let m = s.measurement().unwrap();
    assert!(m.preview && !m.counting && !m.switch_shown && !m.must_ask);
    assert!(!view(&s, "s1", "2026-07-03T10:00:00Z"));
    assert!(!s.app_foreground(ms("2026-07-03T10:00:00Z")).unwrap());
    assert_eq!(drain(&s, "2026-07-03T10:05:00Z"), None);
    drop(s);
    let s = Store::open(dir.path().join("event.sqlite")).unwrap();
    assert!(s.measurement().unwrap().preview);
}

#[test]
fn counts_outside_the_vocabulary_are_refused() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path(), "always", "UTC");
    let t = ms("2026-07-03T10:00:00Z");
    let long = "x".repeat(65);
    let bad = [
        ("page_view", Some("page"), Some("p")),
        ("referrer", Some("host"), Some("x")),
        ("nope", None, None),
        ("session", None, None),
        ("session_seconds", None, None),
        ("view", Some("screen"), Some("s")),
        ("view", None, Some("s")),
        ("view", Some("session"), None),
        ("ticket_click", Some("partner"), Some("p")),
        ("click", Some("partner"), Some("")),
        ("click", Some("partner"), Some("a.b")),
        ("click", Some("partner"), Some(long.as_str())),
        ("view", Some("promo"), Some("p")),
        ("impression", Some("promo_slot"), Some(PROMO)),
        ("impression", Some("promo_slot"), Some("p:lineup")),
        (
            "impression",
            Some("promo_slot"),
            Some("9b0a0000-0000-4000-8000-000000000001:banner"),
        ),
        (
            "click",
            Some("promo_slot"),
            Some("9B0A0000-0000-4000-8000-000000000001:lineup"),
        ),
        (
            "impression",
            Some("promo"),
            Some("9b0a0000-0000-4000-8000-000000000001:lineup"),
        ),
    ];
    for (m, k, id) in bad {
        assert!(
            matches!(s.count_stat(m, k, id, t), Err(Error::InvalidInput(_))),
            "{m} {k:?} {id:?}"
        );
    }
    assert!(
        s.count_stat("click", Some("partner"), Some(&"x".repeat(64)), t)
            .unwrap()
    );
    assert!(matches!(s.ack_stats("{}"), Err(Error::InvalidInput(_))));
}

const PROMO: &str = "9b0a0000-0000-4000-8000-000000000001";

#[test]
fn a_promo_counts_by_its_id_and_by_its_slot() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path(), "always", "UTC");
    let t = ms("2026-07-03T10:00:00Z");
    let slot = format!("{PROMO}:session");
    for (m, k, id) in [
        ("impression", "promo", PROMO),
        ("impression", "promo_slot", slot.as_str()),
        ("click", "promo", PROMO),
        ("click", "promo_slot", slot.as_str()),
    ] {
        assert!(s.count_stat(m, Some(k), Some(id), t).unwrap(), "{m} {k}");
    }
    let body = drain(&s, "2026-07-03T10:30:00Z").unwrap();
    let counts = body["hours"][0]["counts"].as_array().unwrap();
    let ids: Vec<(&str, &str, &str)> = counts
        .iter()
        .map(|c| {
            (
                c["m"].as_str().unwrap(),
                c["k"].as_str().unwrap(),
                c["id"].as_str().unwrap(),
            )
        })
        .collect();
    assert_eq!(
        ids,
        vec![
            ("click", "promo", PROMO),
            ("click", "promo_slot", slot.as_str()),
            ("impression", "promo", PROMO),
            ("impression", "promo_slot", slot.as_str()),
        ]
    );
}

#[test]
fn the_screens_of_the_app_are_slots_of_their_own() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path(), "always", "UTC");
    let t = ms("2026-07-03T10:00:00Z");
    for slot in ["search", "favorites", "more"] {
        let id = format!("{PROMO}:{slot}");
        assert!(
            s.count_stat("impression", Some("promo_slot"), Some(&id), t)
                .unwrap()
        );
        assert!(
            s.count_stat("click", Some("promo_slot"), Some(&id), t)
                .unwrap()
        );
    }
    let body = drain(&s, "2026-07-03T10:30:00Z").unwrap();
    let mut ids: Vec<&str> = body["hours"][0]["counts"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["m"] == "impression")
        .map(|c| c["id"].as_str().unwrap())
        .collect();
    ids.sort_unstable();
    let want = ["favorites", "more", "search"].map(|slot| format!("{PROMO}:{slot}"));
    assert_eq!(ids, want);
}
