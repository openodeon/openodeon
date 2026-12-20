//! What a `Collection` refuses: state it cannot hold, another feed's response, another protocol.

use openodeon_core::Error;
use openodeon_sync::collection::Collection;
use serde_json::{Value, json};

fn response(cursor: &str, upserts: Value, tombstones: Value) -> String {
    response_for("sessions", cursor, upserts, tombstones)
}

fn response_for(collection: &str, cursor: &str, upserts: Value, tombstones: Value) -> String {
    json!({ "proto": 1, "collection": collection, "cursor": cursor, "upserts": upserts, "tombstones": tombstones })
        .to_string()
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
