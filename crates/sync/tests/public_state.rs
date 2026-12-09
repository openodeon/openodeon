//! An item that leaves public state and comes back: the feed serves a
//! tombstone when it leaves and an upsert when it returns. The merge rules order
//! the two by time, so whatever order responses arrive in, a newer return wins and an older
//! upsert never brings the item back.

use openodeon_sync::collection::Collection;
use openodeon_sync::json::apply_feed;
use serde_json::{Value, json};

const ITEM_V1: &str = "2027-07-01T10:00:00Z";
const HIDDEN: &str = "2027-07-01T11:00:00Z";
const ITEM_V2: &str = "2027-07-01T12:00:00Z";

fn item(title: &str, updated_at: &str) -> Value {
    json!({ "id": "a1", "title": title, "status": "published", "updatedAt": updated_at })
}

fn response(cursor: u32, upserts: Value, tombstones: Value) -> String {
    json!({ "proto": 1, "collection": "articles", "cursor": cursor.to_string(),
            "upserts": upserts, "tombstones": tombstones })
    .to_string()
}

/// Published at 10:00, back to draft at 11:00, published again (edited) at 12:00.
fn published() -> String {
    response(1, json!([item("First", ITEM_V1)]), json!([]))
}
fn unpublished() -> String {
    response(2, json!([]), json!([{ "id": "a1", "deletedAt": HIDDEN }]))
}
fn republished() -> String {
    response(3, json!([item("Second", ITEM_V2)]), json!([]))
}

/// The live title after applying `responses` in order, through both paths, which must agree.
fn title_after(responses: &[String]) -> Option<String> {
    let mut coll = Collection::new();
    let mut state = String::new();
    for r in responses {
        coll.apply_feed(r).unwrap();
        state = apply_feed(&state, r).unwrap();
    }
    assert_eq!(coll.state_json(), state);
    let ctx = json!({ "now": "2027-07-02T00:00:00Z", "timeZone": "Europe/Paris" }).to_string();
    let out: Value =
        serde_json::from_str(&coll.resolve(r#"{"source":"articles"}"#, &ctx).unwrap()).unwrap();
    assert!(out.as_array().unwrap().len() <= 1);
    out[0]["title"].as_str().map(str::to_string)
}

#[test]
fn leaves_and_comes_back_in_order() {
    assert_eq!(title_after(&[published()]).as_deref(), Some("First"));
    assert_eq!(title_after(&[published(), unpublished()]), None);
    assert_eq!(
        title_after(&[published(), unpublished(), republished()]).as_deref(),
        Some("Second")
    );
}

#[test]
fn a_late_older_upsert_does_not_bring_it_back() {
    assert_eq!(title_after(&[unpublished(), published()]), None);
    assert_eq!(
        title_after(&[published(), unpublished(), published()]),
        None
    );
}

#[test]
fn a_newer_return_wins_whatever_the_order() {
    let all = [published(), unpublished(), republished()];
    let orders = [
        [0, 1, 2],
        [0, 2, 1],
        [1, 0, 2],
        [1, 2, 0],
        [2, 0, 1],
        [2, 1, 0],
    ];
    for order in orders {
        let responses: Vec<String> = order.iter().map(|&i| all[i].clone()).collect();
        assert_eq!(
            title_after(&responses).as_deref(),
            Some("Second"),
            "{order:?}"
        );
    }
    // Retries and duplicates change nothing.
    let mut twice = all.to_vec();
    twice.extend(all.iter().rev().cloned());
    assert_eq!(title_after(&twice).as_deref(), Some("Second"));
}

/// The rules need the return to carry an `updatedAt` later than the tombstone's `deletedAt`.
/// A server that served a scheduled item's return with the same time as its tombstone (no
/// write when `publishedAt` passes) would lose it: at an equal time a tombstone wins. The
/// server takes care of that: the scheduled-publishing job writes the row when the item becomes
/// public, which gives it a later `updatedAt`.
#[test]
fn a_return_at_the_tombstone_time_stays_deleted() {
    let same_time = response(3, json!([item("Second", HIDDEN)]), json!([]));
    assert_eq!(title_after(&[published(), unpublished(), same_time]), None);
}

/// Why a first sync carries tombstones. A client with no cursor sends request A, the
/// item leaves public state, and the client retries as B, still with no cursor. If B, a first
/// sync, left the tombstone out, the item would come back from A whichever arrives last, and
/// no later delta would remove it. With the tombstone in B, it stays out either way.
#[test]
fn a_first_sync_needs_its_tombstones() {
    let a = published();
    let b_without_tombstones = response(2, json!([]), json!([]));
    let b = unpublished();
    // A first sync without its tombstones keeps the item.
    assert_eq!(
        title_after(&[b_without_tombstones.clone(), a.clone()]).as_deref(),
        Some("First")
    );
    assert_eq!(
        title_after(&[a.clone(), b_without_tombstones]).as_deref(),
        Some("First")
    );
    // A first sync that carries its tombstones removes it.
    assert_eq!(title_after(&[b.clone(), a.clone()]), None);
    assert_eq!(title_after(&[a, b]), None);
}
