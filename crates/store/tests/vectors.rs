//! The query vectors through the store: each group's items stored as its feed, and every case
//! resolved by the store exactly as `resolveQuery` resolves it over the items in id order, before
//! and after the store is reopened.

use std::path::PathBuf;

use openodeon_core::json::resolve_query;
use openodeon_store::Store;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

fn context(group: &Value, case: &Value) -> String {
    let mut ctx = json!({ "now": case["now"], "timeZone": group["timeZone"] });
    if let Some(d) = case.get("dayStartsAt").or_else(|| group.get("dayStartsAt")) {
        ctx["dayStartsAt"] = d.clone();
    }
    if let Some(s) = group.get("seasons") {
        ctx["seasons"] = s.clone();
    }
    ctx.to_string()
}

#[test]
fn query_vectors_through_the_store() {
    let path =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../packages/schema/vectors/query.json");
    let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("vectors.sqlite");
    let groups = doc["groups"].as_array().unwrap();
    // One locale per group, so groups serving the same feed do not mix.
    let locale = |i: usize| format!("x-{i}");
    {
        let store = Store::open(&file).unwrap();
        // A snapshot naming no edition, so each locale takes pages requested for none.
        let snapshot = br#"{"event":{"editionId":null}}"#;
        let name: String = Sha256::digest(snapshot)
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        for (i, group) in groups.iter().enumerate() {
            store.put_snapshot(&locale(i), &name, snapshot).unwrap();
            let feed = group["collection"].as_str().unwrap_or("sessions");
            let page = json!({ "proto": 1, "collection": feed, "cursor": "1",
                               "upserts": group["items"], "tombstones": [] });
            store
                .apply_feed(&locale(i), None, None, page.to_string().as_bytes())
                .unwrap();
        }
    }
    let mut n = 0;
    for reopened in [false, true] {
        let store = Store::open(&file).unwrap();
        for (i, group) in groups.iter().enumerate() {
            let mut by_id = group["items"].as_array().unwrap().clone();
            by_id.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
            let items = Value::Array(by_id).to_string();
            for case in group["cases"].as_array().unwrap() {
                let name = case["name"].as_str().unwrap();
                let ctx = context(group, case);
                let query = case["query"].to_string();
                let got = store.query(&locale(i), &query, &ctx);
                match resolve_query(&query, &items, &ctx) {
                    Ok(want) => assert_eq!(got.unwrap(), want, "{name} (reopened: {reopened})"),
                    Err(_) => assert!(got.is_err(), "{name} must fail"),
                }
                n += 1;
            }
            if !reopened {
                // Only the first pass keeps every handle; release them as the app does when the
                // locale changes.
                store.set_locale(&locale(i + 1)).unwrap();
            }
        }
    }
    assert!(n > 300, "ran {n} cases");
}
