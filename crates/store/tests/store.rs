//! The store end to end: seeding, feed pages, refills, snapshots, search, favorites, settings,
//! migrations and recovery.

use std::path::{Path, PathBuf};
use std::sync::Arc;

use openodeon_store::{Error, FeedApplied, Store, schema};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

fn bundle(locale: &str, file: &str) -> Vec<u8> {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../apps/ios/Bundle")
        .join(locale)
        .join(file);
    std::fs::read(path).unwrap()
}

/// A delta page whose cursor is `cursor(e, _)`, in epoch `e`, or any other token, in epoch 0.
fn page(collection: &str, cursor: &str, upserts: Value, tombstones: Value) -> Vec<u8> {
    let epoch = cursor
        .strip_prefix('e')
        .and_then(|c| c.split_once('.'))
        .map_or(0, |(e, _)| e.parse::<u64>().unwrap());
    page_in(collection, cursor, epoch, false, upserts, tombstones)
}

fn page_in(
    collection: &str,
    cursor: &str,
    epoch: u64,
    full: bool,
    upserts: Value,
    tombstones: Value,
) -> Vec<u8> {
    json!({ "proto": 1, "collection": collection, "cursor": cursor, "epoch": epoch, "full": full,
            "upserts": upserts, "tombstones": tombstones })
    .to_string()
    .into_bytes()
}

/// A served session: its `title` is derived from its label, its first activity or its headliners.
fn session(id: &str, title: &str, at: &str) -> Value {
    json!({ "id": id, "title": title, "label": title, "position": 0, "status": "published",
            "schemaVersion": 1, "updatedAt": at })
}

fn ids(json: &str) -> Vec<String> {
    let v: Value = serde_json::from_str(json).unwrap();
    v.as_array()
        .unwrap()
        .iter()
        .map(|i| i["id"].as_str().unwrap().to_string())
        .collect()
}

fn sha(data: &[u8]) -> String {
    Sha256::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

const CTX: &str =
    r#"{"now":"2027-07-09T12:00:00Z","timeZone":"Europe/Paris","dayStartsAt":"06:00"}"#;
const ALL: &str = r#"{"source":"sessions"}"#;

/// Apply a page as the app does: requested for the stored snapshot's edition, from the store's
/// current `since`. The page says `more` when it holds `limit` records, as a server whose feed
/// goes on after a page of `limit` does.
fn apply(s: &Store, locale: &str, page: &[u8], limit: u32) -> openodeon_store::Result<FeedApplied> {
    let mut page: Value = serde_json::from_slice(page).unwrap();
    let collection = page["collection"].as_str().unwrap().to_string();
    let records = ["upserts", "tombstones"]
        .iter()
        .map(|k| page[*k].as_array().map_or(0, Vec::len))
        .sum::<usize>();
    page["more"] = json!(records >= limit as usize);
    let edition = s.edition(locale)?;
    let since = s.since(locale, &collection)?;
    s.apply_feed(
        locale,
        edition.as_deref(),
        since.as_deref(),
        page.to_string().as_bytes(),
    )
}

fn store(dir: &Path) -> Store {
    Store::open(dir.join("event.sqlite")).unwrap()
}

/// A snapshot of `locale` reading the feeds of `edition`.
fn snapshot_of(locale: &str, edition: Option<&str>, title: &str) -> Vec<u8> {
    json!({ "locale": locale, "proto": 1,
            "event": { "editionId": edition, "timeZone": "Europe/Paris" }, "title": title })
    .to_string()
    .into_bytes()
}

/// A store holding a downloaded snapshot of edition `ed1` in `en` and `fr`, so it takes their
/// feeds.
fn content_store(dir: &Path) -> Store {
    let s = store(dir);
    for locale in ["en", "fr"] {
        let snap = snapshot_of(locale, Some("ed1"), "one");
        s.put_snapshot(locale, &sha(&snap), &snap).unwrap();
    }
    s
}

/// An epoch-`e` cursor at `seq`: an opaque token, ordered like the server's.
fn cursor(e: u32, seq: u32) -> String {
    format!("e{e}.{seq:08}")
}

#[test]
fn seeds_from_the_bundle_in_every_locale() {
    let dir = tempfile::tempdir().unwrap();
    let s = store(dir.path());
    assert_eq!(s.recovery(), None);
    for locale in ["en", "fr"] {
        let snapshot = bundle(locale, "snapshot.json");
        let feeds = vec![bundle(locale, "sessions.json")];
        assert!(s.seed(locale, "build-1", &snapshot, &feeds).unwrap());
        assert!(!s.seed(locale, "build-1", &snapshot, &feeds).unwrap());
        assert_eq!(s.seeded_bundle(locale).unwrap().as_deref(), Some("build-1"));
        let stored = s.snapshot(locale).unwrap().unwrap();
        assert_eq!(stored.data, snapshot);
        assert_eq!(stored.name, sha(&snapshot));
        assert_eq!(stored.source, "bundle");
    }
    let feed: Value = serde_json::from_slice(&bundle("fr", "sessions.json")).unwrap();
    let mut want: Vec<Value> = feed["upserts"].as_array().unwrap().clone();
    want.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
    let got = s.query("fr", ALL, CTX).unwrap();
    assert_eq!(got, serde_json::to_string(&want).unwrap());
    assert_eq!(
        s.since("fr", "sessions").unwrap().as_deref(),
        feed["cursor"].as_str()
    );
    assert_eq!(s.collections("fr").unwrap(), ["sessions"]);
    // The French titles are in the French store only.
    let en = s.query("en", ALL, CTX).unwrap();
    assert_ne!(en, got);

    // Reopened, the same content comes from disk.
    drop(s);
    let s = store(dir.path());
    assert_eq!(s.query("fr", ALL, CTX).unwrap(), got);
    assert_eq!(s.query("en", ALL, CTX).unwrap(), en);
}

#[test]
fn applies_pages_in_one_transaction_and_keeps_the_handle_in_step() {
    let dir = tempfile::tempdir().unwrap();
    let s = content_store(dir.path());
    let first = page(
        "sessions",
        "2",
        json!([
            session("a", "Zed", "2027-07-01T10:00:00Z"),
            session("b", "Alpha", "2027-07-01T10:00:00Z")
        ]),
        json!([]),
    );
    let r = apply(&s, "en", &first, 500).unwrap();
    assert_eq!(
        (r.records, r.changed, r.done, r.refilling, r.ignored),
        (2, true, true, false, false)
    );
    assert_eq!(r.since.as_deref(), Some("2"));
    let rev = s.feed_revision("en", "sessions");
    assert!(rev > 0);
    // A query loads the handle; later pages update it in place.
    assert_eq!(ids(&s.query("en", ALL, CTX).unwrap()), ["a", "b"]);
    let delta = page(
        "sessions",
        "3",
        json!([session("a", "Aaron", "2027-07-01T11:00:00Z")]),
        json!([{ "id": "b", "deletedAt": "2027-07-01T11:00:00Z" }]),
    );
    let r = apply(&s, "en", &delta, 2).unwrap();
    assert!(
        r.changed && !r.done,
        "a page that says more is not the last"
    );
    assert!(s.feed_revision("en", "sessions") > rev);
    let sorted = r#"{"source":"sessions","sort":"title"}"#;
    let got = s.query("en", sorted, CTX).unwrap();
    assert_eq!(ids(&got), ["a"]);
    assert_eq!(s.count("en", "sessions").unwrap(), 1);
    // The same as the stateless path over the same responses.
    let state = openodeon_sync::json::apply_feed(
        &openodeon_sync::json::apply_feed("", std::str::from_utf8(&first).unwrap()).unwrap(),
        std::str::from_utf8(&delta).unwrap(),
    )
    .unwrap();
    let held = openodeon_sync::collection::Collection::from_state_json(&state).unwrap();
    assert_eq!(got, held.resolve(sorted, CTX).unwrap());

    // A late, older page changes nothing and keeps the cursor.
    let rev = s.feed_revision("en", "sessions");
    let r = apply(&s, "en", &first, 500).unwrap();
    assert!(!r.changed);
    assert_eq!(r.since.as_deref(), Some("3"));
    assert_eq!(s.feed_revision("en", "sessions"), rev);
    assert_eq!(s.query("en", sorted, CTX).unwrap(), got);

    // A broken page is refused whole.
    assert!(matches!(
        s.apply_feed("en", Some("ed1"), None, b"{\"collection\":\"sessions\"}"),
        Err(Error::InvalidInput(_))
    ));
    // So is a page in another protocol than this build's.
    let mut other: Value = serde_json::from_slice(&delta).unwrap();
    other["proto"] = json!(2);
    assert!(matches!(
        s.apply_feed("en", Some("ed1"), Some("3"), other.to_string().as_bytes()),
        Err(Error::Protocol(_))
    ));
    drop(s);
    let s = store(dir.path());
    assert_eq!(s.query("en", sorted, CTX).unwrap(), got);
    assert_eq!(s.since("en", "sessions").unwrap().as_deref(), Some("3"));
    assert_eq!(
        s.items("en", "sessions", &["b".into(), "a".into()])
            .unwrap(),
        serde_json::to_string(&[session("a", "Aaron", "2027-07-01T11:00:00Z")]).unwrap()
    );
}

#[test]
fn queries_route_to_their_feed() {
    let dir = tempfile::tempdir().unwrap();
    let s = content_store(dir.path());
    let stand = json!({ "id": "st1", "collectionId": "c", "data": { "hall": "A" }, "position": 0,
                        "status": "published", "schemaVersion": 1, "updatedAt": "2027-07-01T10:00:00Z" });
    apply(
        &s,
        "en",
        &page("collection:stands", "1", json!([stand]), json!([])),
        500,
    )
    .unwrap();
    let q = r#"{"source":"custom","collection":"stands","filter":{"data":{"hall":"A"}}}"#;
    assert_eq!(ids(&s.query("en", q, CTX).unwrap()), ["st1"]);
    assert_eq!(s.query("en", ALL, CTX).unwrap(), "[]");
    assert_eq!(s.query("en", r#"{"source":"nope"}"#, CTX).unwrap(), "[]");
    assert_eq!(s.query("fr", q, CTX).unwrap(), "[]");
    assert!(matches!(
        s.query("en", "{", CTX),
        Err(Error::InvalidInput(_))
    ));
    assert!(matches!(
        s.query("en", ALL, "{}"),
        Err(Error::InvalidInput(_))
    ));
    assert!(matches!(
        s.query("en", r#"{"source":"nope"}"#, "{}"),
        Err(Error::InvalidInput(_))
    ));
}

/// A feed a block lists whole (`ticket-types`) is read without ids: every live item, by id.
#[test]
fn a_feed_is_listed_whole() {
    let dir = tempfile::tempdir().unwrap();
    let s = content_store(dir.path());
    assert_eq!(s.all_items("en", "ticket-types").unwrap(), "[]");
    let pass = |id: &str| {
        json!({ "id": id, "name": id, "kind": "admission", "scope": "edition",
                                  "price": 5000, "position": 0, "updatedAt": "2027-07-01T10:00:00Z" })
    };
    apply(
        &s,
        "en",
        &page(
            "ticket-types",
            "1",
            json!([pass("t2"), pass("t1")]),
            json!([]),
        ),
        500,
    )
    .unwrap();
    assert_eq!(
        ids(&s.all_items("en", "ticket-types").unwrap()),
        ["t1", "t2"]
    );
    apply(
        &s,
        "en",
        &page(
            "ticket-types",
            "2",
            json!([]),
            json!([{ "id": "t1", "deletedAt": "2027-07-02T10:00:00Z" }]),
        ),
        500,
    )
    .unwrap();
    assert_eq!(ids(&s.all_items("en", "ticket-types").unwrap()), ["t2"]);
}

/// A `promos` item is kept as the feed serves it, flattened to the locale (its `link` and `image`
/// are objects, which the core's locale flattening never touches here), and drawn from the store.
#[test]
fn promos_are_kept_as_served_and_drawn_from_the_store() {
    use openodeon_core::promo::{ListShape, ListSlot, Request};
    let dir = tempfile::tempdir().unwrap();
    let s = content_store(dir.path());
    let now = openodeon_core::time::parse_instant("2027-07-09T12:00:00Z").unwrap();
    let block = [Request::Block { promo_ids: None }];
    assert!(s.draw_promos("en", &block, now, 1).unwrap().slots[0].is_empty());
    let promo = json!({ "id": "p1",
        "image": { "id": "m1", "url": "https://cdn.example/m1", "width": 1200, "height": 360,
                   "alt": "Brewery" },
        "link": { "kind": "entity", "entity": "place", "id": "pl1" },
        "placements": [{ "slot": "block", "weight": 3 },
                       { "slot": "place", "weight": 1, "targetIds": ["pl1"] }],
        "startsAt": "2027-07-09T10:00:00Z", "endsAt": "2027-07-10T10:00:00Z",
        "updatedAt": "2027-07-01T10:00:00Z" });
    apply(
        &s,
        "en",
        &page("promos", "1", json!([promo]), json!([])),
        500,
    )
    .unwrap();
    let stored: Value =
        serde_json::from_str(&s.items("en", "promos", &["p1".into()]).unwrap()).unwrap();
    assert_eq!(stored, json!([promo]));
    let requests = [
        Request::Block { promo_ids: None },
        Request::List {
            slot: ListSlot::Lineup,
            shape: ListShape::Rows(30),
        },
    ];
    let drawn = s.draw_promos("en", &requests, now, 1).unwrap();
    assert_eq!(drawn.slots[0][0].promo_id, "p1");
    assert!(drawn.slots[1].is_empty());
    assert_eq!(
        drawn.next_change,
        openodeon_core::time::parse_instant("2027-07-10T10:00:00Z")
    );
    assert!(s.draw_promos("fr", &block, now, 1).unwrap().slots[0].is_empty());
}

#[test]
fn a_newer_epoch_refills_the_feed_atomically() {
    let dir = tempfile::tempdir().unwrap();
    let s = content_store(dir.path());
    let old = page(
        "sessions",
        &cursor(0, 9),
        json!([
            session("a", "A", "2027-07-01T10:00:00Z"),
            session("gone", "Gone", "2027-07-01T12:00:00Z")
        ]),
        json!([]),
    );
    apply(&s, "en", &old, 500).unwrap();
    // The server was restored: `gone` does not exist there and `a` is older than what we hold.
    // The request's cursor is of the old epoch, so the server answers from the start.
    let p1 = page_in(
        "sessions",
        &cursor(1, 3),
        1,
        true,
        json!([session("a", "A (restored)", "2027-07-01T09:00:00Z")]),
        json!([]),
    );
    let r = apply(&s, "en", &p1, 1).unwrap();
    assert!(r.refilling && !r.done && !r.changed);
    assert_eq!(r.since, Some(cursor(1, 3)));
    assert_eq!(s.since("en", "sessions").unwrap(), Some(cursor(1, 3)));
    // Still the old items until the refill completes.
    assert_eq!(ids(&s.query("en", ALL, CTX).unwrap()), ["a", "gone"]);
    // A page from before the restore is ignored.
    let late = page(
        "sessions",
        &cursor(0, 10),
        json!([session("x", "X", "2027-07-01T13:00:00Z")]),
        json!([]),
    );
    let r = apply(&s, "en", &late, 500).unwrap();
    assert!(r.ignored && !r.done && !r.changed);
    // Reopening keeps the refill.
    drop(s);
    let s = store(dir.path());
    let p2 = page(
        "sessions",
        &cursor(1, 5),
        json!([session("b", "B", "2027-07-01T09:30:00Z")]),
        json!([]),
    );
    let r = apply(&s, "en", &p2, 2).unwrap();
    assert!(r.done && r.changed && !r.refilling);
    let got = s.query("en", ALL, CTX).unwrap();
    assert_eq!(ids(&got), ["a", "b"]);
    assert!(got.contains("A (restored)"));
    assert_eq!(s.since("en", "sessions").unwrap(), Some(cursor(1, 5)));
    let r = apply(&s, "en", &late, 500).unwrap();
    assert!(r.ignored);
    let hits = s.search("en", "gone", 10).unwrap();
    assert!(hits.is_empty());
}

#[test]
fn a_requested_refill_replaces_the_feed_when_complete() {
    let dir = tempfile::tempdir().unwrap();
    let s = content_store(dir.path());
    apply(
        &s,
        "en",
        &page(
            "sessions",
            "5",
            json!([
                session("a", "A", "2027-07-01T10:00:00Z"),
                session("b", "B", "2027-07-01T10:00:00Z")
            ]),
            json!([]),
        ),
        500,
    )
    .unwrap();
    s.start_refill("en", None).unwrap();
    assert_eq!(s.since("en", "sessions").unwrap(), None);
    assert_eq!(ids(&s.query("en", ALL, CTX).unwrap()), ["a", "b"]);
    let r = apply(
        &s,
        "en",
        &page(
            "sessions",
            "6",
            json!([session("b", "B", "2027-07-01T10:00:00Z")]),
            json!([]),
        ),
        500,
    )
    .unwrap();
    assert!(r.done && r.changed && !r.refilling);
    assert_eq!(ids(&s.query("en", ALL, CTX).unwrap()), ["b"]);
    assert_eq!(s.since("en", "sessions").unwrap().as_deref(), Some("6"));
}

/// A server may end a page before the limit asked for. Only `more` says whether the feed goes
/// on: a short page that says it is not the last, so a refill never swaps in part of a feed.
#[test]
fn a_page_is_the_last_one_only_when_it_does_not_say_more() {
    let dir = tempfile::tempdir().unwrap();
    let s = content_store(dir.path());
    let both = json!([
        session("a", "A", "2027-07-01T10:00:00Z"),
        session("b", "B", "2027-07-01T10:00:00Z")
    ]);
    apply(&s, "en", &page("sessions", "5", both, json!([])), 500).unwrap();
    s.start_refill("en", None).unwrap();
    let part = |cursor: &str, id: &str, more: bool| {
        json!({ "proto": 1, "collection": "sessions", "cursor": cursor, "epoch": 0, "full": true,
                "more": more, "upserts": [session(id, id, "2027-07-01T11:00:00Z")],
                "tombstones": [] })
        .to_string()
        .into_bytes()
    };
    let r = s
        .apply_feed("en", Some("ed1"), None, &part("6", "a", true))
        .unwrap();
    assert!(r.refilling && !r.done && !r.changed, "{r:?}");
    assert_eq!(ids(&s.query("en", ALL, CTX).unwrap()), ["a", "b"]);
    let r = s
        .apply_feed("en", Some("ed1"), Some("6"), &part("7", "c", false))
        .unwrap();
    assert!(r.done && r.changed && !r.refilling, "{r:?}");
    assert_eq!(ids(&s.query("en", ALL, CTX).unwrap()), ["a", "c"]);
}

#[test]
fn a_snapshot_replaces_the_last_good_one_only_when_verified() {
    let dir = tempfile::tempdir().unwrap();
    let s = store(dir.path());
    let snap = |edition: &str, title: &str| snapshot_of("en", Some(edition), title);
    let one = snap("ed1", "one");
    assert!(!s.put_snapshot("en", &sha(&one), &one).unwrap());
    assert_eq!(s.snapshot_name("en").unwrap(), Some(sha(&one)));
    let rev = s.snapshot_revision("en");

    let two = snap("ed1", "two");
    let bad = s.put_snapshot("en", &sha(&one), &two);
    assert!(matches!(bad, Err(Error::Rejected(_))));
    // One that states another protocol than this build's is refused, whatever else it holds.
    let mut later: Value = serde_json::from_slice(&two).unwrap();
    later["proto"] = json!(2);
    let later = later.to_string().into_bytes();
    assert!(matches!(
        s.put_snapshot("en", &sha(&later), &later),
        Err(Error::Rejected(_))
    ));
    let fr = json!({ "locale": "fr" }).to_string().into_bytes();
    assert!(matches!(
        s.put_snapshot("en", &sha(&fr), &fr),
        Err(Error::Rejected(_))
    ));
    assert!(matches!(
        s.put_snapshot("en", &sha(b"[1]"), b"[1]"),
        Err(Error::Rejected(_))
    ));
    assert!(matches!(
        s.put_snapshot("en", &sha(b"{"), b"{"),
        Err(Error::Rejected(_))
    ));
    assert_eq!(s.snapshot("en").unwrap().unwrap().data, one);
    assert_eq!(s.snapshot_revision("en"), rev);

    apply(
        &s,
        "en",
        &page(
            "sessions",
            "1",
            json!([session("a", "A", "2027-07-01T10:00:00Z")]),
            json!([]),
        ),
        500,
    )
    .unwrap();
    assert_eq!(s.count("en", "sessions").unwrap(), 1);
    assert!(
        !s.put_snapshot("en", &sha(&two).to_uppercase(), &two)
            .unwrap()
    );
    assert!(s.snapshot_revision("en") > rev);
    assert_eq!(s.count("en", "sessions").unwrap(), 1);

    // Another edition: the feeds of the old one are cleared with it.
    let three = snap("ed2", "three");
    assert!(s.put_snapshot("en", &sha(&three), &three).unwrap());
    assert_eq!(s.count("en", "sessions").unwrap(), 0);
    assert_eq!(s.since("en", "sessions").unwrap(), None);
    assert!(s.collections("en").unwrap().is_empty());
    assert_eq!(s.snapshot("en").unwrap().unwrap().source, "remote");

    // A remote snapshot survives a new bundle.
    assert!(s.seed("en", "build-2", &one, &[]).unwrap());
    assert_eq!(s.snapshot("en").unwrap().unwrap().data, three);
}

/// A full bundled feed page of sessions.
fn bundled(items: Value) -> Vec<u8> {
    page_in("sessions", "b1", 0, true, items, json!([]))
}

#[test]
fn a_bundle_for_another_edition_leaves_its_feeds_out() {
    let dir = tempfile::tempdir().unwrap();
    let s = store(dir.path());
    let y2026 = snapshot_of("en", Some("ed2026"), "2026");
    let old = session("old", "Last year", "2026-07-01T10:00:00Z");
    assert!(
        s.seed("en", "build-1", &y2026, &[bundled(json!([old]))])
            .unwrap()
    );
    assert_eq!(s.edition("en").unwrap().as_deref(), Some("ed2026"));
    assert_eq!(ids(&s.query("en", ALL, CTX).unwrap()), ["old"]);

    // This year's snapshot is downloaded (clearing last year's feeds) and one session synced.
    let y2027 = snapshot_of("en", Some("ed2027"), "2027");
    assert!(s.put_snapshot("en", &sha(&y2027), &y2027).unwrap());
    assert_eq!(s.edition("en").unwrap().as_deref(), Some("ed2027"));
    let new = session("new", "This year", "2027-07-01T10:00:00Z");
    apply(
        &s,
        "en",
        &page("sessions", "1", json!([new]), json!([])),
        500,
    )
    .unwrap();

    // An app update whose bundle was still built for last year: its snapshot is not stored and
    // its feeds are left out, so last year's sessions never join this year's programme.
    let rev = s.feed_revision("en", "sessions");
    assert!(
        s.seed("en", "build-2", &y2026, &[bundled(json!([old]))])
            .unwrap()
    );
    assert_eq!(s.seeded_bundle("en").unwrap().as_deref(), Some("build-2"));
    assert_eq!(s.snapshot("en").unwrap().unwrap().data, y2027);
    assert_eq!(ids(&s.query("en", ALL, CTX).unwrap()), ["new"]);
    assert_eq!(s.since("en", "sessions").unwrap().as_deref(), Some("1"));
    assert_eq!(s.feed_revision("en", "sessions"), rev);
    assert!(s.search("en", "last", 10).unwrap().is_empty());

    // A bundle built for this year merges its feeds into what was synced.
    let y2027b = snapshot_of("en", Some("ed2027"), "2027 bundled");
    let bundled_new = session("b", "Bundled", "2027-07-01T09:00:00Z");
    assert!(
        s.seed("en", "build-3", &y2027b, &[bundled(json!([bundled_new]))])
            .unwrap()
    );
    assert_eq!(s.snapshot("en").unwrap().unwrap().data, y2027);
    assert_eq!(ids(&s.query("en", ALL, CTX).unwrap()), ["b", "new"]);
}

#[test]
fn a_page_for_an_edition_replaced_meanwhile_is_ignored() {
    let dir = tempfile::tempdir().unwrap();
    let s = content_store(dir.path());
    let a = session("a", "A", "2027-07-01T10:00:00Z");
    apply(&s, "en", &page("sessions", "1", json!([a]), json!([])), 500).unwrap();
    // A request goes out for ed1 from cursor 1; meanwhile a snapshot of ed2 clears the feeds.
    let (edition, since) = (s.edition("en").unwrap(), s.since("en", "sessions").unwrap());
    assert_eq!(edition.as_deref(), Some("ed1"));
    let two = snapshot_of("en", Some("ed2"), "two");
    assert!(s.put_snapshot("en", &sha(&two), &two).unwrap());
    let b = session("b", "B", "2027-07-01T11:00:00Z");
    let late = page("sessions", "2", json!([b]), json!([]));
    let r = s
        .apply_feed("en", edition.as_deref(), since.as_deref(), &late)
        .unwrap();
    assert!(r.ignored && !r.changed && !r.done, "{r:?}");
    assert_eq!(r.since, None);
    assert_eq!(s.count("en", "sessions").unwrap(), 0);
    assert!(s.collections("en").unwrap().is_empty());
    // A cursorless full sync for ed1 is ignored too; one for ed2 is applied.
    let full = page_in("sessions", "2", 0, true, json!([b]), json!([]));
    assert!(
        s.apply_feed("en", Some("ed1"), None, &full)
            .unwrap()
            .ignored
    );
    assert!(s.apply_feed("en", None, None, &full).unwrap().ignored);
    let r = s.apply_feed("en", Some("ed2"), None, &full).unwrap();
    assert!(!r.ignored && r.changed && r.done);
    assert_eq!(ids(&s.query("en", ALL, CTX).unwrap()), ["b"]);

    // Before any snapshot a locale takes no page; a snapshot naming no edition takes pages
    // requested for none.
    let other = tempfile::tempdir().unwrap();
    let s = store(other.path());
    assert_eq!(s.edition("en").unwrap(), None);
    assert!(s.apply_feed("en", None, None, &full).unwrap().ignored);
    assert!(
        s.apply_feed("en", Some("ed2"), None, &full)
            .unwrap()
            .ignored
    );
    let none = snapshot_of("en", None, "no edition yet");
    assert!(!s.put_snapshot("en", &sha(&none), &none).unwrap());
    assert_eq!(s.edition("en").unwrap(), None);
    assert!(
        s.apply_feed("en", Some("ed2"), None, &full)
            .unwrap()
            .ignored
    );
    assert!(!s.apply_feed("en", None, None, &full).unwrap().ignored);
    assert_eq!(s.count("en", "sessions").unwrap(), 1);
}

/// A snapshot of `locale` of edition `shown` that lists `others`: `(id, first day, zone)`.
fn snapshot_listing(locale: &str, shown: &str, others: &[(&str, Option<&str>, &str)]) -> Vec<u8> {
    let editions: serde_json::Map<String, Value> = others
        .iter()
        .map(|(id, starts_on, zone)| {
            let mut e = json!({ "name": format!("Fest {id}"), "timeZone": zone,
                                "dayStartsAt": "06:00" });
            if let Some(day) = starts_on {
                e["startsOn"] = json!(day);
            }
            (id.to_string(), e)
        })
        .collect();
    json!({ "locale": locale, "proto": 1,
            "event": { "editionId": shown, "timeZone": "Europe/Paris", "editions": editions } })
    .to_string()
    .into_bytes()
}

fn put(s: &Store, snapshot: &[u8]) -> bool {
    s.put_snapshot("en", &sha(snapshot), snapshot).unwrap()
}

/// Apply a page requested for `edition`, from the cursor of the name it is held under.
fn apply_for(s: &Store, edition: &str, name: &str, page: &[u8]) -> FeedApplied {
    let since = s.since("en", name).unwrap();
    s.apply_feed("en", Some(edition), since.as_deref(), page)
        .unwrap()
}

fn timed(id: &str, starts_at: &str) -> Value {
    let mut v = session(id, id, "2027-07-01T10:00:00Z");
    v["startsAt"] = json!(starts_at);
    v
}

#[test]
fn another_edition_the_snapshot_lists_is_held_under_its_own_names() {
    let dir = tempfile::tempdir().unwrap();
    let s = store(dir.path());
    put(
        &s,
        &snapshot_listing(
            "en",
            "ed1",
            &[("ed0", Some("2026-07-03"), "Pacific/Auckland")],
        ),
    );
    let listed = s.editions("en").unwrap();
    assert_eq!(listed.len(), 1);
    assert_eq!(
        (
            listed[0].id.as_str(),
            listed[0].name.as_deref(),
            listed[0].time_zone.as_str(),
            listed[0].day_starts_at.as_str(),
            listed[0].starts_on.as_deref(),
            listed[0].ends_on.as_deref(),
        ),
        (
            "ed0",
            Some("Fest ed0"),
            "Pacific/Auckland",
            "06:00",
            Some("2026-07-03"),
            None
        )
    );

    // The same feed of two editions: two names, two cursors, two sets of items.
    let now = page(
        "sessions",
        "5",
        json!([timed("now", "2027-07-09T18:00:00Z")]),
        json!([]),
    );
    let r = apply_for(&s, "ed1", "sessions", &now);
    assert_eq!(
        (r.collection.as_str(), r.changed, r.done),
        ("sessions", true, true)
    );
    let then = page(
        "sessions",
        "3",
        json!([timed("then", "2026-07-04T19:00:00Z")]),
        json!([]),
    );
    let before = s.feed_revision("en", "sessions@ed0");
    let r = apply_for(&s, "ed0", "sessions@ed0", &then);
    assert_eq!(
        (r.collection.as_str(), r.changed, r.done, r.ignored),
        ("sessions@ed0", true, true, false)
    );
    assert!(s.feed_revision("en", "sessions@ed0") > before);
    assert_eq!(s.since("en", "sessions").unwrap().as_deref(), Some("5"));
    assert_eq!(s.since("en", "sessions@ed0").unwrap().as_deref(), Some("3"));
    assert_eq!(s.collections("en").unwrap(), ["sessions", "sessions@ed0"]);
    assert_eq!(s.count("en", "sessions").unwrap(), 1);
    assert_eq!(
        ids(&s.items("en", "sessions@ed0", &["then".into()]).unwrap()),
        ["then"]
    );

    // A query reads the edition it names, in that edition's zone and festival days: 19:00 UTC on
    // the 4th is 07:00 on the 5th in Auckland, whatever zone the caller's context names.
    let of = |edition: Option<&str>, day: Option<&str>| {
        let mut q = json!({ "source": "sessions" });
        if let Some(e) = edition {
            q["edition"] = json!(e);
        }
        if let Some(d) = day {
            q["filter"] = json!({ "day": d });
        }
        ids(&s.query("en", &q.to_string(), CTX).unwrap())
    };
    assert_eq!(of(None, None), ["now"]);
    assert_eq!(of(Some("ed1"), None), ["now"]);
    assert_eq!(of(Some("ed0"), None), ["then"]);
    assert_eq!(of(Some("ed0"), Some("2026-07-05")), ["then"]);
    assert!(of(Some("ed0"), Some("2026-07-04")).is_empty());
    // An edition the snapshot does not list resolves to nothing, and a bad context still fails.
    assert!(of(Some("ed9"), None).is_empty());
    assert!(
        s.query("en", r#"{"source":"sessions","edition":"ed9"}"#, "{}")
            .is_err()
    );

    // A feed every edition shares is held once: a page of it for a listed edition is ignored,
    // and a query that names the edition reads the one held.
    let tag = json!({ "id": "t1", "kind": "genre", "name": "Jazz", "position": 0,
                      "schemaVersion": 1, "updatedAt": "2027-07-01T10:00:00Z" });
    let tags = page("tags", "2", json!([tag]), json!([]));
    assert!(apply_for(&s, "ed0", "tags", &tags).ignored);
    assert!(!apply_for(&s, "ed1", "tags", &tags).ignored);
    assert_eq!(
        ids(&s
            .query("en", r#"{"source":"tags","edition":"ed0"}"#, CTX)
            .unwrap()),
        ["t1"]
    );
    assert_eq!(
        s.collections("en").unwrap(),
        ["sessions", "sessions@ed0", "tags"]
    );

    // A page for an edition the snapshot does not read is ignored.
    let r = apply_for(&s, "ed9", "sessions@ed9", &then);
    assert!(r.ignored && !r.changed && !r.done);

    // Search finds the edition the snapshot is of, and no other.
    let found: Vec<String> = s
        .search("en", "then", 10)
        .unwrap()
        .into_iter()
        .map(|h| h.id)
        .collect();
    assert!(found.is_empty(), "{found:?}");
    assert_eq!(s.search("en", "now", 10).unwrap().len(), 1);

    // After a restart the handles load from disk under the same names.
    drop(s);
    let s = store(dir.path());
    assert_eq!(
        ids(&s
            .query("en", r#"{"source":"sessions","edition":"ed0"}"#, CTX)
            .unwrap()),
        ["then"]
    );
    assert_eq!(s.editions("en").unwrap().len(), 1);
}

#[test]
fn a_snapshot_keeps_the_feeds_of_the_editions_it_still_reads() {
    let dir = tempfile::tempdir().unwrap();
    let s = store(dir.path());
    let both = [
        ("ed0", Some("2026-07-03"), "Europe/Paris"),
        ("edx", Some("2025-07-04"), "Europe/Paris"),
    ];
    put(&s, &snapshot_listing("en", "ed1", &both));
    let one = |id: &str| {
        page(
            "sessions",
            "1",
            json!([session(id, id, "2027-07-01T10:00:00Z")]),
            json!([]),
        )
    };
    apply_for(&s, "ed1", "sessions", &one("now"));
    apply_for(&s, "ed0", "sessions@ed0", &one("last"));
    apply_for(&s, "edx", "sessions@edx", &one("older"));
    let held = |s: &Store, name: &str| s.count("en", name).unwrap();
    assert_eq!((held(&s, "sessions@ed0"), held(&s, "sessions@edx")), (1, 1));

    // The same edition, one listed edition fewer: its feeds go, the others stay.
    let (r0, rx) = (
        s.feed_revision("en", "sessions@ed0"),
        s.feed_revision("en", "sessions@edx"),
    );
    assert!(!put(&s, &snapshot_listing("en", "ed1", &both[..1])));
    assert_eq!(s.collections("en").unwrap(), ["sessions", "sessions@ed0"]);
    assert_eq!((held(&s, "sessions"), held(&s, "sessions@ed0")), (1, 1));
    assert_eq!(held(&s, "sessions@edx"), 0);
    assert_eq!(s.since("en", "sessions@edx").unwrap(), None);
    assert_eq!(s.feed_revision("en", "sessions@ed0"), r0);
    assert!(s.feed_revision("en", "sessions@edx") > rx);
    assert!(apply_for(&s, "edx", "sessions@edx", &one("older")).ignored);

    // The edition moves on: what was held under its own names goes, a listed edition stays, and
    // the one that is now listed is read again under its new names.
    assert!(put(
        &s,
        &snapshot_listing(
            "en",
            "ed2",
            &[
                ("ed0", Some("2026-07-03"), "Europe/Paris"),
                ("ed1", Some("2027-07-09"), "Europe/Paris"),
            ],
        ),
    ));
    assert_eq!(s.collections("en").unwrap(), ["sessions@ed0"]);
    assert_eq!((held(&s, "sessions"), held(&s, "sessions@ed0")), (0, 1));
    assert_eq!(held(&s, "sessions@ed1"), 0);
    let r = apply_for(&s, "ed1", "sessions@ed1", &one("now"));
    assert_eq!((r.collection.as_str(), r.ignored), ("sessions@ed1", false));

    // A listed edition becomes the snapshot's: its feeds are dropped and read under their own
    // names.
    assert!(put(&s, &snapshot_listing("en", "ed0", &[])));
    assert!(s.collections("en").unwrap().is_empty());
    assert!(s.editions("en").unwrap().is_empty());
    let r = apply_for(&s, "ed0", "sessions", &one("last"));
    assert_eq!((r.collection.as_str(), r.ignored), ("sessions", false));
    assert_eq!(held(&s, "sessions"), 1);
}

#[test]
fn an_item_is_found_in_the_snapshots_edition_then_in_the_listed_ones_latest_first() {
    let dir = tempfile::tempdir().unwrap();
    let s = store(dir.path());
    // Out of order, one without dates: the latest first day first, the undated one last.
    put(
        &s,
        &snapshot_listing(
            "en",
            "ed1",
            &[
                ("a-undated", None, "Europe/Paris"),
                ("b-2025", Some("2025-07-04"), "Europe/Paris"),
                ("c-2026", Some("2026-07-03"), "Europe/Paris"),
            ],
        ),
    );
    let order: Vec<String> = s
        .editions("en")
        .unwrap()
        .into_iter()
        .map(|e| e.id)
        .collect();
    assert_eq!(order, ["c-2026", "b-2025", "a-undated"]);

    let band = |id: &str, name: &str| {
        json!({ "id": id, "kind": "group", "name": name, "position": 1, "schemaVersion": 1,
                "updatedAt": "2027-07-01T10:00:00Z" })
    };
    let lineup = |items: Value| page("participants", "1", items, json!([]));
    apply_for(
        &s,
        "ed1",
        "participants",
        &lineup(json!([band("back", "Back (now)")])),
    );
    apply_for(
        &s,
        "c-2026",
        "participants@c-2026",
        &lineup(json!([
            band("back", "Back (2026)"),
            band("twice", "Twice (2026)")
        ])),
    );
    apply_for(
        &s,
        "b-2025",
        "participants@b-2025",
        &lineup(json!([
            band("twice", "Twice (2025)"),
            band("once", "Once (2025)")
        ])),
    );
    let found = |id: &str| {
        s.find_item("en", "participants", id).unwrap().map(|f| {
            let name = serde_json::from_str::<Value>(&f.item).unwrap()["name"]
                .as_str()
                .unwrap()
                .to_string();
            (f.edition, f.collection, name)
        })
    };
    assert_eq!(
        found("back"),
        Some((None, "participants".into(), "Back (now)".into()))
    );
    assert_eq!(
        found("twice"),
        Some((
            Some("c-2026".into()),
            "participants@c-2026".into(),
            "Twice (2026)".into()
        ))
    );
    assert_eq!(
        found("once"),
        Some((
            Some("b-2025".into()),
            "participants@b-2025".into(),
            "Once (2025)".into()
        ))
    );
    assert_eq!(found("nobody"), None);
    // A feed every edition shares is looked at once.
    assert_eq!(s.find_item("en", "tags", "t1").unwrap(), None);
}

#[test]
fn search_ignores_case_and_accents_and_matches_prefixes() {
    let dir = tempfile::tempdir().unwrap();
    let s = content_store(dir.path());
    let at = "2027-07-01T10:00:00Z";
    // A session is found by its served title, derived from what it presents; an activity by its
    // title, and by its description as body.
    apply(
        &s,
        "fr",
        &page(
            "sessions",
            "1",
            json!([
                { "id": "s1", "title": "Été électrique", "activityIds": ["a1"], "updatedAt": at },
                { "id": "s2", "title": "Lac", "label": "Lac", "updatedAt": at },
                { "id": "s3", "title": "Brunch", "updatedAt": at }
            ]),
            json!([]),
        ),
        500,
    )
    .unwrap();
    apply(&s,
        "fr",
        &page(
            "activities",
            "1",
            json!([
                { "id": "a1", "title": "Été électrique", "description": "Concert au bord du lac", "updatedAt": at },
                { "id": "a2", "title": "Plage", "description": "Rien d'électrique", "updatedAt": at }
            ]),
            json!([]),
        ),
        500,
    )
    .unwrap();
    apply(
        &s,
        "fr",
        &page(
            "participants",
            "1",
            json!([{ "id": "p1", "name": "Électre", "bio": "DJ", "updatedAt": at }]),
            json!([]),
        ),
        500,
    )
    .unwrap();
    apply(&s,
        "fr",
        &page("collection:stands", "1", json!([{ "id": "c1", "data": { "name": "Crêpes du lac", "size": 3 }, "updatedAt": at }]), json!([])),
        500,
    )
    .unwrap();
    apply(
        &s,
        "fr",
        &page(
            "categories",
            "1",
            json!([{ "id": "t1", "name": "Lac", "updatedAt": at }]),
            json!([]),
        ),
        500,
    )
    .unwrap();
    apply(
        &s,
        "en",
        &page(
            "sessions",
            "1",
            json!([{ "id": "e1", "title": "Electric summer", "updatedAt": at }]),
            json!([]),
        ),
        500,
    )
    .unwrap();

    let hits = |q: &str| -> Vec<(String, String)> {
        s.search("fr", q, 10)
            .unwrap()
            .into_iter()
            .map(|h| (h.collection, h.id))
            .collect()
    };
    let pair = |c: &str, i: &str| (c.to_string(), i.to_string());
    // Accents and case are ignored, the last word is a prefix, and title matches rank before a
    // body match (bm25 ranks the shorter title first).
    assert_eq!(
        hits("ELEC"),
        [
            pair("participants", "p1"),
            pair("sessions", "s1"),
            pair("activities", "a1"),
            pair("activities", "a2")
        ]
    );
    assert_eq!(
        hits("ete elec"),
        [pair("sessions", "s1"), pair("activities", "a1")]
    );
    let lac = hits("lac");
    assert_eq!(lac.len(), 3);
    assert!(lac[..2].contains(&pair("sessions", "s2")));
    assert!(lac[..2].contains(&pair("collection:stands", "c1")));
    assert_eq!(lac[2], pair("activities", "a1"));
    assert_eq!(hits("concert"), [pair("activities", "a1")]);
    assert_eq!(hits("crepe"), [pair("collection:stands", "c1")]);
    assert!(hits("").is_empty());
    assert!(hits("  - ").is_empty());
    assert!(hits("\"").is_empty());
    assert_eq!(hits("\"lac"), hits("lac"));
    assert!(hits("e1").is_empty());
    let hit = &s.search("fr", "brunch", 10).unwrap()[0];
    assert!(hit.rank < 0.0);
    assert_eq!(
        serde_json::from_str::<Value>(&hit.item).unwrap()["title"],
        "Brunch"
    );
    assert_eq!(s.search("fr", "lac", 1).unwrap().len(), 3);

    // Edits and deletions update the index.
    apply(
        &s,
        "fr",
        &page(
            "sessions",
            "2",
            json!([{ "id": "s3", "title": "Goûter", "updatedAt": "2027-07-01T11:00:00Z" }]),
            json!([{ "id": "s2", "deletedAt": "2027-07-01T11:00:00Z" }]),
        ),
        500,
    )
    .unwrap();
    assert!(hits("brunch").is_empty());
    assert_eq!(hits("gouter"), [pair("sessions", "s3")]);
    assert_eq!(
        hits("lac"),
        [pair("collection:stands", "c1"), pair("activities", "a1")]
    );
}

#[test]
fn an_activity_and_its_session_are_saved_apart() {
    // Favorites are keyed `<kind>:<id>`: saving an activity is not saving one of its sessions,
    // and the server's kinds round-trip as they are.
    let dir = tempfile::tempdir().unwrap();
    let s = store(dir.path());
    s.set_device_id("phone").unwrap();
    s.set_favorite("activity:a1", true, 1000).unwrap();
    s.set_favorite("session:s1", true, 1000).unwrap();
    s.set_favorite("session:s1", false, 2000).unwrap();
    assert!(s.is_favorite("activity:a1").unwrap());
    assert!(!s.is_favorite("session:s1").unwrap());
    assert_eq!(s.favorite_ids().unwrap(), ["activity:a1"]);
    let remote = json!([
        { "itemId": "activity:a2", "favorite": true, "updatedAt": 500, "deviceId": "tablet" },
        { "itemId": "session:s1", "favorite": true, "updatedAt": 3000, "deviceId": "tablet" }
    ])
    .to_string();
    assert!(s.merge_favorites(&remote).unwrap());
    assert_eq!(
        s.favorite_ids().unwrap(),
        ["activity:a1", "activity:a2", "session:s1"]
    );
}

#[test]
fn favorites_merge_last_writer_wins_and_drain_pending() {
    let dir = tempfile::tempdir().unwrap();
    let s = store(dir.path());
    assert!(matches!(
        s.toggle_favorite("s1", 1000),
        Err(Error::InvalidInput(_))
    ));
    s.set_device_id("phone").unwrap();
    assert_eq!(s.device_id().unwrap().as_deref(), Some("phone"));
    assert!(s.toggle_favorite("s1", 1000).unwrap());
    // The clock never goes back for an item.
    assert!(!s.toggle_favorite("s1", 500).unwrap());
    assert!(s.toggle_favorite("s1", 900).unwrap());
    s.set_favorite("s2", true, 2000).unwrap();
    assert_eq!(s.favorite_ids().unwrap(), ["s1", "s2"]);
    let pending: Value = serde_json::from_str(&s.pending_favorites(10).unwrap()).unwrap();
    assert_eq!(
        pending,
        json!([
            { "itemId": "s1", "favorite": true, "updatedAt": 1002, "deviceId": "phone" },
            { "itemId": "s2", "favorite": true, "updatedAt": 2000, "deviceId": "phone" }
        ])
    );
    assert_eq!(
        serde_json::from_str::<Value>(&s.pending_favorites(1).unwrap())
            .unwrap()
            .as_array()
            .unwrap()
            .len(),
        1
    );

    // Sent, then s1 changed again before the ack: only s2 leaves the queue.
    let sent = s.pending_favorites(10).unwrap();
    s.set_favorite("s1", false, 3000).unwrap();
    s.ack_favorites(&sent).unwrap();
    let pending: Value = serde_json::from_str(&s.pending_favorites(10).unwrap()).unwrap();
    assert_eq!(
        pending,
        json!([{ "itemId": "s1", "favorite": false, "updatedAt": 3000, "deviceId": "phone" }])
    );

    // The server: s1 as we sent it last (acknowledged), s2 un-favorited later on a tablet, s3
    // favorited on the tablet, s4 an older un-favorite.
    let rev = s.favorites_revision();
    let remote = json!([
        { "itemId": "s1", "favorite": false, "updatedAt": 3000, "deviceId": "phone" },
        { "itemId": "s2", "favorite": false, "updatedAt": 2500, "deviceId": "tablet" },
        { "itemId": "s3", "favorite": true, "updatedAt": 100, "deviceId": "tablet" },
        { "itemId": "s4", "favorite": false, "updatedAt": 100, "deviceId": "tablet" }
    ])
    .to_string();
    assert!(s.merge_favorites(&remote).unwrap());
    assert!(s.favorites_revision() > rev);
    assert_eq!(s.favorite_ids().unwrap(), ["s3"]);
    assert!(s.is_favorite("s3").unwrap() && !s.is_favorite("s2").unwrap());
    assert_eq!(s.pending_favorites(10).unwrap(), "[]");
    assert!(!s.merge_favorites(&remote).unwrap());
    // An older remote entry loses to a pending local one, which stays pending.
    s.set_favorite("s3", false, 4000).unwrap();
    assert!(!s.merge_favorites(&remote).unwrap());
    assert!(!s.is_favorite("s3").unwrap());
    assert_eq!(
        serde_json::from_str::<Value>(&s.pending_favorites(10).unwrap()).unwrap()[0]["itemId"],
        "s3"
    );
    let all: Value = serde_json::from_str(&s.favorites().unwrap()).unwrap();
    assert_eq!(all.as_array().unwrap().len(), 4);
    assert!(matches!(
        s.merge_favorites("{}"),
        Err(Error::InvalidInput(_))
    ));
}

#[test]
fn a_hostile_favorite_clock_is_refused_and_never_overflows() {
    let dir = tempfile::tempdir().unwrap();
    let s = store(dir.path());
    s.set_device_id("phone").unwrap();
    let max = (1i64 << 53) - 1;
    let at =
        |t: i64| json!([{ "itemId": "s1", "favorite": true, "updatedAt": t, "deviceId": "x" }]);
    // Above 2^53 - 1 the server never serves: refused whole.
    let hostile = json!([
        { "itemId": "s0", "favorite": true, "updatedAt": 5, "deviceId": "x" },
        { "itemId": "s1", "favorite": true, "updatedAt": i64::MAX, "deviceId": "x" }
    ]);
    assert!(matches!(
        s.merge_favorites(&hostile.to_string()),
        Err(Error::InvalidInput(_))
    ));
    assert!(matches!(
        s.merge_favorites(&at(max + 1).to_string()),
        Err(Error::InvalidInput(_))
    ));
    assert_eq!(s.favorites().unwrap(), "[]");
    // The greatest accepted clock, and a device clock at the very end of i64, can still be
    // changed locally.
    assert!(s.merge_favorites(&at(max).to_string()).unwrap());
    assert!(!s.toggle_favorite("s1", 0).unwrap());
    s.set_favorite("s2", true, i64::MAX).unwrap();
    assert!(!s.toggle_favorite("s2", 0).unwrap());
    assert!(s.toggle_favorite("s2", 0).unwrap());
    let all: Value = serde_json::from_str(&s.favorites().unwrap()).unwrap();
    assert_eq!(all[0]["updatedAt"], max + 1);
    assert_eq!(all[1]["updatedAt"], i64::MAX);
}

#[test]
fn settings_and_locale() {
    let dir = tempfile::tempdir().unwrap();
    let s = store(dir.path());
    assert_eq!(s.setting("theme").unwrap(), None);
    s.set_setting("theme", Some("dark")).unwrap();
    assert_eq!(s.setting("theme").unwrap().as_deref(), Some("dark"));
    s.set_setting("theme", None).unwrap();
    assert_eq!(s.setting("theme").unwrap(), None);
    assert_eq!(s.locale().unwrap(), None);
    s.set_locale("fr").unwrap();
    drop(s);
    let s = store(dir.path());
    assert_eq!(s.locale().unwrap().as_deref(), Some("fr"));
}

#[test]
fn an_unusable_file_is_rebuilt() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("event.sqlite");
    std::fs::write(
        &path,
        b"this is not a database, it is a long enough string of text",
    )
    .unwrap();
    let s = Store::open(&path).unwrap();
    assert!(s.recovery().is_some());
    s.set_setting("k", Some("v")).unwrap();
    drop(s);
    let s = Store::open(&path).unwrap();
    assert_eq!(s.recovery(), None);
    assert_eq!(s.setting("k").unwrap().as_deref(), Some("v"));
    drop(s);

    // Written by a newer build.
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.pragma_update(None, "user_version", 99).unwrap();
    drop(conn);
    let s = Store::open(&path).unwrap();
    assert!(
        s.recovery().unwrap().contains("newer"),
        "{:?}",
        s.recovery()
    );
    assert_eq!(s.setting("k").unwrap(), None);
    drop(s);

    // Another app's database.
    std::fs::remove_file(&path).unwrap();
    let conn = rusqlite::Connection::open(&path).unwrap();
    conn.execute_batch("CREATE TABLE t (x); PRAGMA user_version = 1;")
        .unwrap();
    drop(conn);
    let s = Store::open(&path).unwrap();
    assert_eq!(s.recovery(), Some("not an openodeon store"));
    assert_eq!(
        s.schema_version().unwrap() as usize,
        schema::MIGRATIONS.len()
    );
}

/// A connection holding the store file locked against every other: exclusive locking mode,
/// inside a write transaction.
fn hold_lock(path: &Path) -> rusqlite::Connection {
    let conn = rusqlite::Connection::open(path).unwrap();
    conn.execute_batch(
        "PRAGMA locking_mode = EXCLUSIVE; BEGIN EXCLUSIVE;
         INSERT INTO settings (key, value) VALUES ('held', '1');",
    )
    .unwrap();
    conn
}

#[test]
fn a_locked_file_is_waited_for_and_never_deleted() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("event.sqlite");
    let s = Store::open(&path).unwrap();
    s.set_device_id("phone").unwrap();
    s.set_favorite("s1", true, 1000).unwrap();
    drop(s);

    // Held past the busy timeout: the open fails as unavailable, and the file stays.
    let lock = hold_lock(&path);
    match Store::open(&path) {
        Err(Error::Unavailable(m)) => assert!(m.contains("locked"), "{m}"),
        other => panic!("{:?}", other.map(|s| s.recovery().map(str::to_string))),
    }
    drop(lock);
    let s = Store::open(&path).unwrap();
    assert_eq!(s.recovery(), None);
    assert_eq!(s.favorite_ids().unwrap(), ["s1"]);
    assert_eq!(s.pending_favorites(10).unwrap().matches("s1").count(), 1);
    drop(s);

    // Released within it: the open waits and succeeds.
    let lock = hold_lock(&path);
    let release = std::thread::spawn(move || {
        std::thread::sleep(std::time::Duration::from_millis(300));
        lock.execute_batch("ROLLBACK").unwrap();
        drop(lock);
    });
    let s = Store::open(&path).unwrap();
    release.join().unwrap();
    assert_eq!(s.recovery(), None);
    assert_eq!(s.favorite_ids().unwrap(), ["s1"]);
}

#[test]
fn concurrent_first_opens_all_succeed() {
    for _ in 0..10 {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("event.sqlite");
        let barrier = Arc::new(std::sync::Barrier::new(8));
        let opens: Vec<_> = (0..8)
            .map(|i| {
                let (path, barrier) = (path.clone(), barrier.clone());
                std::thread::spawn(move || {
                    barrier.wait();
                    let s = Store::open(&path).unwrap();
                    assert_eq!(s.recovery(), None);
                    s.set_setting(&format!("k{i}"), Some("v")).unwrap();
                })
            })
            .collect();
        for o in opens {
            o.join().unwrap();
        }
        let s = Store::open(&path).unwrap();
        assert_eq!(s.recovery(), None);
        assert_eq!(
            s.schema_version().unwrap() as usize,
            schema::MIGRATIONS.len()
        );
        for i in 0..8 {
            assert_eq!(s.setting(&format!("k{i}")).unwrap().as_deref(), Some("v"));
        }
    }
}

#[test]
fn a_failing_migration_leaves_an_empty_store() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("event.sqlite");
    let s = Store::open(&path).unwrap();
    s.set_device_id("phone").unwrap();
    s.set_favorite("s1", true, 1).unwrap();
    s.set_favorite("s2", true, 2).unwrap();
    drop(s);
    let mut broken: Vec<&str> = schema::MIGRATIONS.to_vec();
    broken.push("CREATE UNIQUE INDEX one_per_device ON favorites (device_id);");
    let s = Store::open_with(&path, &broken).unwrap();
    assert!(s.recovery().unwrap().contains("migration"));
    assert!(s.favorite_ids().unwrap().is_empty());
}

#[test]
fn readers_run_while_pages_are_applied() {
    let dir = tempfile::tempdir().unwrap();
    let s = Arc::new(content_store(dir.path()));
    let items = |n: usize, round: usize| -> Vec<Value> {
        (0..n)
            .map(|i| {
                session(
                    &format!("s{i:04}"),
                    &format!("Set {i} round {round}"),
                    &format!("2027-07-01T10:{:02}:00Z", round),
                )
            })
            .collect()
    };
    apply(
        &s,
        "en",
        &page("sessions", "1", json!(items(300, 0)), json!([])),
        1000,
    )
    .unwrap();
    let writer = {
        let s = s.clone();
        std::thread::spawn(move || {
            for round in 1..30 {
                let p = page(
                    "sessions",
                    &(round + 1).to_string(),
                    json!(items(300, round)),
                    json!([]),
                );
                apply(&s, "en", &p, 1000).unwrap();
            }
        })
    };
    let readers: Vec<_> = (0..4)
        .map(|_| {
            let s = s.clone();
            std::thread::spawn(move || {
                for _ in 0..50 {
                    let got: Value =
                        serde_json::from_str(&s.query("en", ALL, CTX).unwrap()).unwrap();
                    let items = got.as_array().unwrap();
                    assert_eq!(items.len(), 300);
                    // Every query sees one whole page, never half of one.
                    let round = items[0]["updatedAt"].clone();
                    assert!(items.iter().all(|i| i["updatedAt"] == round));
                    s.search("en", "round", 5).unwrap();
                }
            })
        })
        .collect();
    writer.join().unwrap();
    for r in readers {
        r.join().unwrap();
    }
    let got: Value = serde_json::from_str(&s.query("en", ALL, CTX).unwrap()).unwrap();
    assert_eq!(got[0]["title"], "Set 0 round 29");
}
