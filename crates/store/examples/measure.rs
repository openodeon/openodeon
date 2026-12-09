//! Store timings: `cargo run --release -p openodeon-store --example measure [sessions]`.
//!
//! Builds an event of `sessions` sessions (default 5000) and as many participants, with made-up
//! words like the demo's `--scale large` edition, then times seeding, a cold open with the
//! first query, queries over the held handle, the same queries read from SQLite on every call,
//! a delta page and search.

use std::time::{Duration, Instant};

use openodeon_store::Store;
use serde_json::{Value, json};

const WORDS: [&str; 24] = [
    "aurora", "basalt", "cinder", "delta", "ember", "fjord", "glacier", "harbor", "indigo",
    "juniper", "kestrel", "lumen", "meadow", "nimbus", "onyx", "prairie", "quartz", "river",
    "saffron", "tundra", "umber", "vesper", "willow", "zephyr",
];

fn words(seed: usize, n: usize) -> String {
    (0..n)
        .map(|i| WORDS[(seed * 7 + i * 13 + seed / 3) % WORDS.len()])
        .collect::<Vec<_>>()
        .join(" ")
}

fn session(i: usize, at: &str) -> Value {
    let day = i % 3;
    let start = 1_815_000_000_000i64 + day as i64 * 86_400_000 + (i % 40) as i64 * 900_000;
    let iso = |ms: i64| openodeon_core::time::from_epoch_ms(ms).unwrap().to_string();
    json!({
        "id": format!("5e550000-0000-4000-8000-{i:012}"),
        "title": words(i, 3),
        "startsAt": iso(start),
        "endsAt": iso(start + 3_600_000),
        "placeId": format!("91ace000-0000-4000-8000-{:012}", i % 150),
        "categoryId": format!("7aac0000-0000-4000-8000-{:012}", i % 8),
        "participants": [{
            "participantId": format!("9a000000-0000-4000-8000-{i:012}"),
            "billing": "headliner",
        }],
        "tagIds": [format!("7a900000-0000-4000-8000-{:012}", i % 12)],
        "position": i,
        "status": "published",
        "schemaVersion": 1,
        "updatedAt": at,
    })
}

fn participant(i: usize) -> Value {
    json!({
        "id": format!("9a000000-0000-4000-8000-{i:012}"),
        "kind": "artist",
        "name": words(i + 5, 2),
        "bio": words(i + 9, 60),
        "position": i,
        "status": "published",
        "schemaVersion": 1,
        "updatedAt": "2027-07-01T10:00:00Z",
    })
}

fn page(collection: &str, cursor: &str, upserts: Vec<Value>) -> Vec<u8> {
    json!({ "proto": 1, "collection": collection, "cursor": cursor, "upserts": upserts, "tombstones": [] })
        .to_string()
        .into_bytes()
}

fn median(mut v: Vec<Duration>) -> Duration {
    v.sort();
    v[v.len() / 2]
}

fn ms(d: Duration) -> String {
    format!("{:.2} ms", d.as_secs_f64() * 1000.0)
}

const CTX: &str =
    r#"{"now":"2027-07-09T12:00:00Z","timeZone":"Europe/Paris","dayStartsAt":"06:00"}"#;
const QUERIES: [&str; 4] = [
    r#"{"source":"sessions","sort":"start","limit":50}"#,
    r#"{"source":"sessions","filter":{"day":"2027-07-10"},"sort":"start"}"#,
    r#"{"source":"sessions","filter":{"when":"upcoming"},"sort":"start","limit":20}"#,
    r#"{"source":"sessions","filter":{"placeId":"91ace000-0000-4000-8000-000000000007"},"sort":"title"}"#,
];

fn main() {
    let n: usize = std::env::args()
        .nth(1)
        .and_then(|s| s.parse().ok())
        .unwrap_or(5000);
    let dir = std::env::temp_dir().join(format!("openodeon-measure-{}", std::process::id()));
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("event.sqlite");
    let sessions: Vec<Value> = (0..n).map(|i| session(i, "2027-07-01T10:00:00Z")).collect();
    let feed = page("sessions", "100", sessions);
    let people = page("participants", "100", (0..n).map(participant).collect());
    println!(
        "{n} sessions ({} KB feed), {n} participants ({} KB feed)",
        feed.len() / 1024,
        people.len() / 1024
    );

    let t = Instant::now();
    let store = Store::open(&path).unwrap();
    store
        .seed(
            "en",
            "measure",
            br#"{"locale":"en"}"#,
            &[feed.clone(), people],
        )
        .unwrap();
    println!("seed (open, both feeds, index): {}", ms(t.elapsed()));
    drop(store);

    let t = Instant::now();
    let store = Store::open(&path).unwrap();
    let opened = t.elapsed();
    let t = Instant::now();
    store.query("en", QUERIES[0], CTX).unwrap();
    println!(
        "cold start: open {}, first query (loads the handle) {}",
        ms(opened),
        ms(t.elapsed())
    );

    for q in QUERIES {
        let runs: Vec<Duration> = (0..30)
            .map(|_| {
                let t = Instant::now();
                store.query("en", q, CTX).unwrap();
                t.elapsed()
            })
            .collect();
        let out: Value = serde_json::from_str(&store.query("en", q, CTX).unwrap()).unwrap();
        println!(
            "query over the handle: {} ({} items) {q}",
            ms(median(runs)),
            out.as_array().unwrap().len()
        );
    }

    // Without a held handle: read the items from SQLite and resolve on every call.
    let conn = rusqlite::Connection::open(&path).unwrap();
    let runs: Vec<Duration> = (0..10)
        .map(|_| {
            let t = Instant::now();
            let mut stmt = conn
                .prepare("SELECT data FROM items WHERE locale = 'en' AND collection = 'sessions' AND data IS NOT NULL ORDER BY id")
                .unwrap();
            let rows: Vec<String> = stmt.query_map([], |r| r.get(0)).unwrap().map(Result::unwrap).collect();
            let items = format!("[{}]", rows.join(","));
            openodeon_core::json::resolve_query(QUERIES[0], &items, CTX).unwrap();
            t.elapsed()
        })
        .collect();
    println!("query read from SQLite on every call: {}", ms(median(runs)));

    let delta: Vec<Value> = (0..500)
        .map(|i| session(i * (n / 500).max(1), "2027-07-02T10:00:00Z"))
        .collect();
    let since = store.since("en", "sessions").unwrap();
    let t = Instant::now();
    let edition = store.edition("en").unwrap();
    store
        .apply_feed(
            "en",
            edition.as_deref(),
            since.as_deref(),
            &page("sessions", "200", delta),
        )
        .unwrap();
    println!(
        "apply a 500-record delta page (handle held): {}",
        ms(t.elapsed())
    );

    for text in ["au", "aurora", "aurora bas", "glacier harbor indigo"] {
        let runs: Vec<Duration> = (0..20)
            .map(|_| {
                let t = Instant::now();
                store.search("en", text, 20).unwrap();
                t.elapsed()
            })
            .collect();
        println!("search {text:?} (20 per feed): {}", ms(median(runs)));
    }
    drop(store);
    let size: u64 = std::fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().metadata().unwrap().len())
        .sum();
    println!("store files: {} KB", size / 1024);
    std::fs::remove_dir_all(&dir).unwrap();
}
