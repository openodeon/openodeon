//! The query vectors through a `Collection`, and its handling of deltas and persisted state.

use std::path::PathBuf;

use openodeon_core::Error;
use openodeon_core::json::resolve_query;
use openodeon_core::query::DataQuery;
use openodeon_sync::collection::Collection;
use serde_json::{Value, json};

fn query_vectors() -> Value {
    let path =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../packages/schema/vectors/query.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn response(cursor: &str, upserts: Value, tombstones: Value) -> String {
    response_for("sessions", cursor, upserts, tombstones)
}

fn response_for(collection: &str, cursor: &str, upserts: Value, tombstones: Value) -> String {
    json!({ "proto": 1, "collection": collection, "cursor": cursor, "upserts": upserts, "tombstones": tombstones })
        .to_string()
}

fn ids(out: &str) -> Vec<String> {
    let v: Value = serde_json::from_str(out).unwrap();
    v.as_array()
        .unwrap()
        .iter()
        .map(|i| i["id"].as_str().unwrap().to_string())
        .collect()
}

/// `{ now, timeZone, dayStartsAt?, seasons? }` for a vector case.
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

/// Each group's items go into a handle for the group's feed. A collection holds its items in
/// id order, not in the vector's stored order, so every case must give what `resolveQuery`
/// gives over the items sorted by id (which, for the vectors, is checked against `expectedIds`
/// in the core's own test).
#[test]
fn query_vectors_through_a_collection() {
    let doc = query_vectors();
    let mut n = 0;
    for group in doc["groups"].as_array().unwrap() {
        let feed = group["collection"].as_str().unwrap_or("sessions");
        let mut coll = Collection::new();
        coll.apply_feed(&response_for(feed, "1", group["items"].clone(), json!([])))
            .unwrap();
        assert_eq!(coll.name(), Some(feed));
        assert_eq!(coll.len(), group["items"].as_array().unwrap().len());
        let mut by_id = group["items"].as_array().unwrap().clone();
        by_id.sort_by(|a, b| a["id"].as_str().cmp(&b["id"].as_str()));
        let by_id = Value::Array(by_id).to_string();
        for case in group["cases"].as_array().unwrap() {
            let name = format!("{} / {}", group["name"], case["name"]);
            // The vector format promises every case reads the group's feed, or no source.
            let source = DataQuery::from_json(&case["query"]).source;
            assert!(
                source.as_ref().is_none_or(|s| s.feed_name() == feed),
                "{name}: source {source:?} is not {feed}"
            );
            let ctx = context(group, case);
            let query = case["query"].to_string();
            let got = coll.resolve(&query, &ctx);
            if case.get("expectedError").is_some() {
                assert!(
                    matches!(got, Err(Error::InvalidContext(_))),
                    "{name}: {got:?}"
                );
            } else {
                let want = resolve_query(&query, &by_id, &ctx).unwrap();
                assert_eq!(got.unwrap(), want, "{name}");
                if source.is_none() {
                    assert_eq!(want, "[]", "{name}");
                }
            }
            n += 1;
        }
    }
    assert!(n > 150);
}

/// A query only reads the handle of its own feed: the same query against another feed's
/// handle is empty, as an unknown source is.
#[test]
fn a_handle_answers_only_for_its_own_feed() {
    let ctx = json!({ "now": "2027-07-10T18:30:00Z", "timeZone": "Europe/Paris" }).to_string();
    let mut sessions = Collection::new();
    sessions
        .apply_feed(&response(
            "1",
            json!([{ "id": "s1", "title": "A", "updatedAt": "2027-07-01T10:00:00Z" }]),
            json!([]),
        ))
        .unwrap();
    let mut stands = Collection::new();
    stands
        .apply_feed(&response_for(
            "collection:stands",
            "1",
            json!([{ "id": "st1", "data": { "hall": "A" }, "position": 0, "updatedAt": "2027-07-01T10:00:00Z" }]),
            json!([]),
        ))
        .unwrap();
    let mut places = Collection::new();
    places
        .apply_feed(&response_for(
            "places",
            "1",
            json!([{ "id": "pl1", "kind": "stage", "name": "Main", "updatedAt": "2027-07-01T10:00:00Z" }]),
            json!([]),
        ))
        .unwrap();
    let mut activities = Collection::new();
    activities
        .apply_feed(&response_for(
            "activities",
            "1",
            json!([{ "id": "ac1", "title": "Cléo", "activityTypeId": "at_film", "updatedAt": "2027-07-01T10:00:00Z" }]),
            json!([]),
        ))
        .unwrap();
    let q = |v: Value| v.to_string();
    let sessions_q = q(json!({ "source": "sessions" }));
    let activities_q =
        q(json!({ "source": "activities", "filter": { "activityTypeId": "at_film" } }));
    let stands_q = q(json!({ "source": "custom", "collection": "stands" }));
    let food_q = q(json!({ "source": "custom", "collection": "food" }));
    let places_q = q(json!({ "source": "places", "sort": "title" }));
    assert_eq!(ids(&sessions.resolve(&sessions_q, &ctx).unwrap()), ["s1"]);
    assert_eq!(ids(&stands.resolve(&stands_q, &ctx).unwrap()), ["st1"]);
    assert_eq!(ids(&places.resolve(&places_q, &ctx).unwrap()), ["pl1"]);
    assert_eq!(
        ids(&activities.resolve(&activities_q, &ctx).unwrap()),
        ["ac1"]
    );
    for (coll, query) in [
        (&sessions, &stands_q),
        (&sessions, &places_q),
        (&stands, &sessions_q),
        (&stands, &food_q),
        (&places, &sessions_q),
        (&sessions, &activities_q),
        (&activities, &sessions_q),
    ] {
        assert_eq!(coll.resolve(query, &ctx).unwrap(), "[]", "{query}");
    }
    // Before its first response a handle holds no feed and answers nothing.
    assert_eq!(Collection::new().name(), None);
    assert_eq!(Collection::new().resolve(&sessions_q, &ctx).unwrap(), "[]");
}

#[test]
fn rejects_what_it_cannot_hold() {
    assert!(Collection::from_state_json("").unwrap().is_empty());
    assert!(Collection::from_state_json("{}").unwrap().is_empty());
    assert!(matches!(
        Collection::from_state_json("nope"),
        Err(Error::InvalidJson(_))
    ));
    let two = r#"{"collections":{"a":{},"b":{}}}"#;
    assert!(matches!(
        Collection::from_state_json(two),
        Err(Error::InvalidInput(_))
    ));

    let mut coll = Collection::new();
    assert!(matches!(coll.apply_feed("{}"), Err(Error::InvalidJson(_))));
    coll.apply_feed(&response("1", json!([]), json!([])))
        .unwrap();
    let places = r#"{"proto": 1,"collection":"places","cursor":"2"}"#;
    assert!(matches!(
        coll.apply_feed(places),
        Err(Error::InvalidInput(_))
    ));
    assert_eq!(coll.cursor(), Some("1"));
    // A response in another protocol than this build's is refused, here and statelessly.
    let proto2 = r#"{"proto": 2,"collection":"sessions","cursor":"3","upserts":[{"id":"a"}]}"#;
    assert!(matches!(
        coll.apply_feed(proto2),
        Err(Error::InvalidInput(_))
    ));
    assert_eq!((coll.cursor(), coll.len()), (Some("1"), 0));
    assert!(matches!(
        openodeon_sync::json::apply_feed("", proto2),
        Err(Error::InvalidInput(_))
    ));

    let ctx = json!({ "now": "2027-07-10T18:30:00Z", "timeZone": "Europe/Paris" }).to_string();
    assert!(matches!(
        coll.resolve("{", &ctx),
        Err(Error::InvalidJson(_))
    ));
    assert!(matches!(
        coll.resolve("{}", "{}"),
        Err(Error::InvalidContext(_))
    ));
}
