//! The install's claimed tickets: replaced from the server's answer, upserted, listed per
//! session, kept through feed refills and dropped by a rebuilt file.

use openodeon_store::Store;
use serde_json::json;

const S1: &str = "01977c2e-0000-7000-8000-0000000005e1";

fn open() -> (tempfile::TempDir, Store) {
    let dir = tempfile::tempdir().unwrap();
    let s = Store::open(dir.path().join("s.sqlite")).unwrap();
    (dir, s)
}

#[test]
fn replace_upsert_list_and_clear() {
    let (_dir, s) = open();
    let answer = json!({ "tickets": [
        { "id": "t2", "sessionId": S1, "state": "valid", "name": "Concert", "secret": "ABC",
          "updatedAt": "2027-07-01T10:00:00Z", "somethingNew": { "kept": true } },
        { "id": "t1", "state": "valid", "name": "Pass", "pass": { "uses": 1 } },
    ]});
    assert_eq!(s.replace_tickets(&answer.to_string()).unwrap(), 2);
    let all = s.tickets().unwrap();
    assert_eq!(
        all.iter().map(|t| t.id.as_str()).collect::<Vec<_>>(),
        ["t2", "t1"]
    );
    assert_eq!(all[0].session_id.as_deref(), Some(S1));
    let data: serde_json::Value = serde_json::from_str(&all[0].data).unwrap();
    assert_eq!(data["somethingNew"]["kept"], true);
    assert_eq!(s.session_tickets(S1).unwrap().len(), 1);

    let r = s.tickets_revision();
    // An older copy never replaces a newer one.
    assert!(
        !s.upsert_ticket(
            &json!({ "id": "t2", "sessionId": S1, "state": "cancelled",
            "updatedAt": "2027-06-01T10:00:00Z" })
            .to_string()
        )
        .unwrap()
    );
    assert!(
        s.upsert_ticket(
            &json!({ "id": "t2", "session": { "id": S1 }, "state": "cancelled",
            "updatedAt": "2027-07-02T10:00:00Z" })
            .to_string()
        )
        .unwrap()
    );
    assert!(s.tickets_revision() > r);
    assert_eq!(s.tickets().unwrap()[0].state.as_deref(), Some("cancelled"));
    assert_eq!(
        s.session_tickets(S1).unwrap().len(),
        1,
        "a session read from `session.id`"
    );
    assert!(s.upsert_ticket(&json!({ "id": "t3" }).to_string()).unwrap());
    assert_eq!(
        s.tickets().unwrap().last().unwrap().id,
        "t3",
        "a new one goes last"
    );

    // A bare array is an answer too; a ticket without an id is refused, keeping what is held.
    assert!(
        s.replace_tickets(&json!([{ "name": "x" }]).to_string())
            .is_err()
    );
    assert_eq!(s.tickets().unwrap().len(), 3);
    assert_eq!(
        s.replace_tickets(&json!([{ "id": "t9" }]).to_string())
            .unwrap(),
        1
    );
    s.clear_tickets().unwrap();
    assert!(s.tickets().unwrap().is_empty());
}

#[test]
fn feed_refills_keep_them_and_a_rebuilt_file_drops_them() {
    let (dir, s) = open();
    s.replace_tickets(&json!([{ "id": "t1", "sessionId": S1 }]).to_string())
        .unwrap();
    s.start_refill("en", None).unwrap();
    assert_eq!(s.tickets().unwrap().len(), 1);
    drop(s);
    let path = dir.path().join("s.sqlite");
    for suffix in ["-wal", "-shm"] {
        let _ = std::fs::remove_file(format!("{}{suffix}", path.display()));
    }
    std::fs::write(&path, b"not a database at all, not at all, not at all").unwrap();
    let s = Store::open(&path).unwrap();
    assert!(s.recovery().is_some());
    assert!(s.tickets().unwrap().is_empty());
}
