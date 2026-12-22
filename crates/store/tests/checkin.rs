//! openodeon Scan's check-in engine end to end over its own store: pairing, sync (reset, pages,
//! own scans matched by nonce), the local decision against the shared vectors through the
//! store-assembled input, the online-first protocol and its nonce, the queue and its uploads,
//! undo, a gate device holding no buyer data, and the wipe of a revoked device.

use std::path::PathBuf;

use openodeon_core::checkin::Outcome;
use openodeon_core::ticket::{self, Scope, Ticket, base64url};
use openodeon_core::time;
use openodeon_store::checkin::{
    CheckIn, CheckInError, Decided, LocalReason, Method, PairingCode, Profile, Response, ScanStart,
    SyncStep, UndoResult, UndoStart, UnpairReason, parse_pairing_code,
};
use serde_json::{Value, json};

const EDITION: &str = "01977c2e-5b1a-7d3e-9a4f-3c2b1a0e9d8c";
const EVENT: &str = "01977c2e-0000-7000-8000-000000000001";
const DEVICE: &str = "01977c2e-0000-7000-8000-0000000000d1";
const LIST: &str = "01977c2e-0000-7000-8000-00000000011a";
const DAY_LIST: &str = "01977c2e-0000-7000-8000-00000000011b";
const SESSION: &str = "01977c2e-0000-7000-8000-0000000005e1";
const API: &str = "https://api.test/v1";
const PRIVATE: [u8; 32] = [7; 32];

fn ms(s: &str) -> i64 {
    time::parse_instant(s).unwrap().as_millisecond()
}

fn ok(body: Value) -> Response {
    Response {
        status: 200,
        body: body.to_string(),
    }
}

fn refusal(status: u16, code: &str) -> Response {
    Response {
        status,
        body: json!({ "error": { "code": code, "message": "x" } }).to_string(),
    }
}

fn code() -> PairingCode {
    parse_pairing_code(&format!(
        r#"{{"openodeonScan":1,"api":"{API}","token":"odeon_cp_123"}}"#
    ))
    .unwrap()
}

fn device_json(profile: &str, expires: Option<&str>) -> Value {
    let mut d = json!({ "id": DEVICE, "eventId": EVENT, "editionId": EDITION, "name": "Door 1",
        "gate": "North", "profile": profile, "listIds": [] });
    if let Some(e) = expires {
        d["expiresAt"] = e.into();
    }
    d
}

fn open() -> (tempfile::TempDir, CheckIn) {
    let dir = tempfile::tempdir().unwrap();
    let c = CheckIn::open(dir.path().join("checkin.sqlite")).unwrap();
    (dir, c)
}

fn paired(profile: &str) -> (tempfile::TempDir, CheckIn) {
    let (dir, c) = open();
    let (token, d) = c
        .apply_pairing(
            &code(),
            &Response {
                status: 201,
                body: json!({ "token": "odeon_cd_secret", "device": device_json(profile, None) })
                    .to_string(),
            },
            ms("2027-07-09T00:00:00Z"),
        )
        .unwrap();
    assert_eq!(token, "odeon_cd_secret");
    assert_eq!(d.label(), "Door 1 (North)");
    (dir, c)
}

fn public() -> String {
    base64url::encode(&ticket::public_key(&PRIVATE))
}

/// A session ticket for short id 7 of type 1, signed with the test key.
fn secret(seed: u8) -> String {
    sign(seed, false)
}

fn sign(seed: u8, test: bool) -> String {
    ticket::sign(
        &PRIVATE,
        &ticket::parse_uuid(EDITION).unwrap(),
        &Ticket {
            kid: 1,
            test,
            seed: [seed; 12],
            type_short_id: 1,
            scope: Scope::Session {
                session_short_id: 7,
            },
        },
    )
    .unwrap()
}

fn seed(n: u8) -> String {
    base64url::encode(&[n; 12])
}

/// A sync answer with the catalog of the engine tests and `extra` merged in.
fn sync(profile: &str, reset: bool, cursor: &str, extra: Value) -> Response {
    let mut s = json!({
        "reset": reset, "cursor": cursor, "more": false,
        "device": device_json(profile, Some("2027-08-01T00:00:00Z")),
        "edition": { "id": EDITION, "eventId": EVENT, "timeZone": "Europe/Paris",
                     "dayStartsAt": "06:00", "startsOn": "2027-07-08", "endsOn": "2027-07-11" },
        "keys": [{ "kid": 1, "publicKey": public() }],
        "types": [
            { "id": "01977c2e-0000-7000-8000-0000000000a1", "shortId": 1, "kind": "admission",
              "scope": "session", "name": "Concert", "checkInText": "Check student card" },
            { "id": "01977c2e-0000-7000-8000-0000000000a2", "shortId": 2, "kind": "admission",
              "scope": "edition", "name": "Pass" }
        ],
        "sessions": [{ "id": SESSION, "shortId": 7, "title": "Opening night",
                       "startsAt": "2027-07-09T19:00:00Z", "cancelled": false }],
        "lists": [
            { "id": LIST, "automatic": true, "admits": { "kind": "session", "sessionShortId": 7 },
              "sessionId": SESSION, "validFrom": "2027-07-09T18:00:00Z",
              "validUntil": "2027-07-09T23:00:00Z", "fastMode": false },
            { "id": DAY_LIST, "name": "Friday", "automatic": false,
              "admits": { "kind": "day", "day": "2027-07-09" }, "fastMode": true }
        ],
        "revoked": [], "unrevoked": [], "scannedTickets": [], "scans": []
    });
    for (k, v) in extra.as_object().unwrap() {
        s[k] = v.clone();
    }
    ok(s)
}

const NOW: &str = "2027-07-09T19:30:00Z";

fn now() -> i64 {
    ms(NOW)
}

fn ticket_json(id: &str, seed_n: u8, holder: &str, order: &str) -> Value {
    json!({ "id": id, "seed": seed(seed_n), "state": "valid", "typeShortId": 1,
            "sessionShortId": 7, "holderName": holder, "orderCode": order })
}

fn local(c: &CheckIn, s: &str, list: &str, at: i64) -> openodeon_store::checkin::ScanResult {
    let nonce = openodeon_store::checkin::scan::new_nonce().unwrap();
    c.decide_local(s, list, &nonce, at, LocalReason::Offline)
        .unwrap()
}

fn sqlite(dir: &tempfile::TempDir) -> rusqlite::Connection {
    rusqlite::Connection::open(dir.path().join("checkin.sqlite")).unwrap()
}

fn count(dir: &tempfile::TempDir, table: &str) -> i64 {
    sqlite(dir)
        .query_row(&format!("SELECT count(*) FROM {table}"), [], |r| r.get(0))
        .unwrap()
}

// --- the vectors, through the store ------------------------------------------------------------

fn vectors() -> Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/schema/vectors/checkin.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

/// One vector case as the server would sync it: the ticket record (a `names` device) when the
/// case has one, its earlier scans mapped to it by seed, the revoked seeds.
#[test]
fn every_vector_decides_through_the_store_as_the_server_does() {
    let doc = vectors();
    let mut n = 0;
    for group in doc["groups"].as_array().unwrap() {
        for case in group["cases"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let secret = case["secret"].as_str().unwrap();
            let has_ticket = case.get("ticket").is_some();
            let profile = if has_ticket { "names" } else { "gate" };
            let (_dir, c) = paired(profile);
            let parsed_seed = ticket::parse(secret)
                .ok()
                .map(|p| base64url::encode(&p.ticket.seed));
            let ticket_id = "01977c2e-0000-7000-8000-00000000f001";
            let mut list = json!({ "id": LIST, "automatic": false,
                "admits": case["list"]["admits"], "fastMode": false });
            for k in ["typeShortIds", "validFrom", "validUntil"] {
                if let Some(v) = case["list"].get(k) {
                    list[k] = v.clone();
                }
            }
            let mut extra = json!({
                "edition": { "id": group["edition"]["id"], "eventId": EVENT,
                             "timeZone": group["edition"]["timeZone"] },
                "keys": group["keys"],
                "types": group["types"].as_array().unwrap().iter().map(|t| json!({
                    "id": format!("01977c2e-0000-7000-8000-{:012}", t["shortId"].as_u64().unwrap()),
                    "shortId": t["shortId"], "kind": t["kind"], "scope": "edition",
                    "name": format!("Type {}", t["shortId"]) })).collect::<Vec<_>>(),
                "sessions": [],
                "lists": [list],
                "revoked": case.get("revoked").cloned().unwrap_or(json!([])),
            });
            for k in ["dayStartsAt", "startsOn"] {
                if let Some(v) = group["edition"].get(k) {
                    extra["edition"][k] = v.clone();
                }
            }
            if let (Some(t), Some(s)) = (case.get("ticket"), &parsed_seed) {
                let mut tj = json!({ "id": ticket_id, "seed": s, "state": t["state"],
                    "typeShortId": t["typeShortId"], "holderName": "Ada", "orderCode": "AB12" });
                if let Some(ss) = t.get("sessionShortId") {
                    tj["sessionShortId"] = ss.clone();
                }
                extra["tickets"] = json!([tj]);
            }
            if let (Some(scans), Some(s)) = (case.get("scans"), &parsed_seed) {
                extra["scannedTickets"] = json!([{ "id": ticket_id, "seeds": [s] }]);
                extra["scans"] = scans
                    .as_array()
                    .unwrap()
                    .iter()
                    .enumerate()
                    .map(|(i, x)| {
                        json!({ "id": format!("01977c2e-0000-7000-8000-0000000c{:04}", i),
                        "ticketId": ticket_id, "listId": LIST, "at": x["at"],
                        "device": x["device"], "own": false, "undone": false })
                    })
                    .collect();
            }
            c.apply_sync(
                &sync(profile, true, "c1", extra),
                ms(case["now"].as_str().unwrap()),
            )
            .unwrap();
            let r = c
                .decide_local(
                    secret,
                    LIST,
                    "nonce-vector-000001",
                    ms(case["now"].as_str().unwrap()),
                    LocalReason::Offline,
                )
                .unwrap();
            let x = &case["expected"];
            assert_eq!(r.outcome.as_str(), x["outcome"], "{name}");
            assert_eq!(r.seed.as_deref(), x["seed"].as_str(), "{name}");
            assert_eq!(
                r.type_short_id.map(u64::from),
                x["typeShortId"].as_u64(),
                "{name}"
            );
            match x.get("firstScan") {
                Some(f) => {
                    let got = r.first_scan.unwrap();
                    assert_eq!(got.at_ms, ms(f["at"].as_str().unwrap()), "{name}");
                    assert_eq!(got.device, f["device"], "{name}");
                    assert_eq!(u64::from(r.scan_count), x["scanCount"].as_u64().unwrap());
                }
                None => assert!(r.first_scan.is_none(), "{name}"),
            }
            // Only an admission is recorded and queued.
            assert_eq!(r.queued, r.outcome == Outcome::Ok, "{name}");
            if has_ticket && r.seed.is_some() {
                assert_eq!(r.holder_name.as_deref(), Some("Ada"), "{name}");
            }
            n += 1;
        }
    }
    assert!(n > 70);
}

// --- pairing ------------------------------------------------------------------------------------

#[test]
fn pairing_stores_the_device_and_hands_the_token_over_once() {
    let req = CheckIn::pair_request(&code(), Some("ios 18.2"), Some("1.0"));
    assert_eq!(req.method, Method::Post);
    assert_eq!(req.url, "https://api.test/v1/checkin/pair");
    assert!(!req.authorized);
    let body: Value = serde_json::from_str(req.body.as_deref().unwrap()).unwrap();
    assert_eq!(
        body,
        json!({ "token": "odeon_cp_123", "platform": "ios 18.2", "appVersion": "1.0" })
    );

    let (dir, c) = paired("gate");
    let d = c.device().unwrap().unwrap();
    assert_eq!(d.profile, Profile::Gate);
    assert_eq!(c.api().unwrap().as_deref(), Some(API));
    // The token is nowhere in the file.
    let bytes = std::fs::read(dir.path().join("checkin.sqlite")).unwrap();
    let wal = std::fs::read(dir.path().join("checkin.sqlite-wal")).unwrap_or_default();
    for b in [&bytes, &wal] {
        assert!(!b.windows(15).any(|w| w == b"odeon_cd_secret"));
    }

    let (_d2, fresh) = open();
    assert_eq!(
        fresh.apply_pairing(&code(), &refusal(401, "pairing_invalid"), 0),
        Err(CheckInError::PairingInvalid)
    );
    assert!(fresh.device().unwrap().is_none());
}

// --- sync ----------------------------------------------------------------------------------------

#[test]
fn a_round_uploads_before_it_downloads_and_pages_until_done() {
    let (_dir, c) = paired("gate");
    c.set_locale(Some("fr")).unwrap();
    c.begin_sync();
    let SyncStep::Download { request } = c.next_sync_step(now()).unwrap() else {
        panic!("download first when nothing is queued");
    };
    assert_eq!(
        request.url,
        "https://api.test/v1/checkin/device/sync?locale=fr"
    );
    assert!(request.authorized);
    let mut first = sync("gate", true, "c 1/", json!({}));
    let mut v: Value = serde_json::from_str(&first.body).unwrap();
    v["more"] = true.into();
    first.body = v.to_string();
    assert!(c.apply_sync(&first, now()).unwrap().more);

    // A scan queued meanwhile is uploaded before the next page.
    c.set_offline(true);
    let ScanStart::Decided(r) = c.begin_scan(&secret(1), LIST, now()).unwrap() else {
        panic!()
    };
    assert_eq!(r.outcome, Outcome::Ok);
    let SyncStep::Upload { request, items } = c.next_sync_step(now()).unwrap() else {
        panic!("upload before download");
    };
    assert_eq!(items, 1);
    assert_eq!(request.url, "https://api.test/v1/checkin/device/uploads");
    let body: Value = serde_json::from_str(request.body.as_deref().unwrap()).unwrap();
    assert_eq!(body["items"][0]["kind"], "scan");
    assert_eq!(body["items"][0]["nonce"], r.nonce.as_str());
    assert_eq!(body["items"][0]["secret"], secret(1).as_str());
    assert_eq!(body["items"][0]["at"], NOW);
    assert_eq!(body["queued"], 0);
    let applied = c
        .apply_upload(&ok(json!({ "results": [{ "kind": "scan", "nonce": r.nonce,
            "result": "recorded", "scanId": "01977c2e-0000-7000-8000-0000000c0001" }] })))
        .unwrap();
    assert_eq!((applied.recorded, applied.remaining), (1, 0));

    let SyncStep::Download { request } = c.next_sync_step(now()).unwrap() else {
        panic!("the next page");
    };
    assert_eq!(
        request.url,
        "https://api.test/v1/checkin/device/sync?cursor=c%201%2F&locale=fr"
    );
    c.apply_sync(&sync("gate", false, "c2", json!({})), now())
        .unwrap();
    assert_eq!(c.next_sync_step(now()).unwrap(), SyncStep::Done);
    let status = c.status(now()).unwrap();
    assert_eq!(status.last_sync_at_ms, Some(now()));
    assert_eq!(status.queued, 0);
}

#[test]
fn reset_drops_tickets_and_scans_but_keeps_what_waits_for_upload() {
    let (dir, c) = paired("names");
    let other = "01977c2e-0000-7000-8000-00000000f002";
    c.apply_sync(
        &sync(
            "names",
            true,
            "c1",
            json!({ "tickets": [ticket_json(other, 2, "Bo", "ZZ99")],
                "scannedTickets": [{ "id": other, "seeds": [seed(2)] }],
                "scans": [{ "id": "01977c2e-0000-7000-8000-0000000c0009", "ticketId": other,
                    "listId": LIST, "at": "2027-07-09T19:00:00Z", "device": "Door 2",
                    "own": false, "undone": false }],
                "revoked": [seed(9)] }),
        ),
        now(),
    )
    .unwrap();
    let mine = local(&c, &secret(3), LIST, now());
    assert!(mine.queued);
    assert_eq!(count(&dir, "scans"), 2);

    c.apply_sync(&sync("names", true, "c2", json!({})), now())
        .unwrap();
    assert_eq!(count(&dir, "tickets"), 0);
    assert_eq!(count(&dir, "revoked"), 0);
    assert_eq!(count(&dir, "scans"), 1, "the queued own scan stays");
    assert_eq!(count(&dir, "queue"), 1);
}

#[test]
fn a_gate_device_holds_no_buyer_data_whatever_comes() {
    let (dir, c) = paired("gate");
    let id = "01977c2e-0000-7000-8000-00000000f003";
    c.apply_sync(
        &sync(
            "gate",
            true,
            "c1",
            json!({ "tickets": [ticket_json(id, 5, "Carla Holder", "QQ77")],
                "scannedTickets": [{ "id": id, "seeds": [seed(5)] }] }),
        ),
        now(),
    )
    .unwrap();
    assert_eq!(count(&dir, "tickets"), 0);
    let conn = sqlite(&dir);
    let dump: String = conn
        .query_row(
            "SELECT group_concat(coalesce(holder_name, '') || coalesce(order_code, ''))
             FROM tickets",
            [],
            |r| r.get::<_, Option<String>>(0),
        )
        .unwrap()
        .unwrap_or_default();
    assert!(dump.is_empty());
    let bytes = std::fs::read(dir.path().join("checkin.sqlite")).unwrap();
    let wal = std::fs::read(dir.path().join("checkin.sqlite-wal")).unwrap_or_default();
    for b in [&bytes, &wal] {
        assert!(!b.windows(12).any(|w| w == b"Carla Holder"));
        assert!(!b.windows(4).any(|w| w == b"QQ77"));
    }
    // The seed mapping is kept: duplicates are found without names.
    assert_eq!(count(&dir, "seeds"), 1);
    assert_eq!(c.search(LIST, "Carla", 10), Err(CheckInError::NamesOnly));
    let r = local(&c, &secret(5), LIST, now());
    assert_eq!(r.holder_name, None);
    assert_eq!(r.ticket_id.as_deref(), Some(id));
}

// --- scanning -----------------------------------------------------------------------------------

fn synced(profile: &str) -> (tempfile::TempDir, CheckIn) {
    let (dir, c) = paired(profile);
    c.apply_sync(&sync(profile, true, "c1", json!({})), now())
        .unwrap();
    (dir, c)
}

#[test]
fn online_first_asks_with_the_nonce_and_a_timeout_reuses_it() {
    let (dir, c) = synced("gate");
    let ScanStart::Ask { pending, request } = c.begin_scan(&secret(10), LIST, now()).unwrap()
    else {
        panic!("online first");
    };
    assert_eq!(request.timeout_ms, Some(800));
    assert_eq!(request.url, "https://api.test/v1/checkin/device/scans");
    let body: Value = serde_json::from_str(request.body.as_deref().unwrap()).unwrap();
    assert_eq!(body["nonce"], pending.nonce.as_str());
    assert_eq!(body["listId"], LIST);
    assert_eq!(pending.nonce.len(), 22);

    let r = c.finish_scan_unanswered(&pending, now() + 800).unwrap();
    assert_eq!(r.decided, Decided::Local(LocalReason::NoAnswer));
    assert_eq!(r.outcome, Outcome::Ok);
    assert_eq!(r.nonce, pending.nonce);
    assert!(r.queued && r.recorded);
    assert_eq!(r.type_name.as_deref(), Some("Concert"));
    assert_eq!(r.check_in_text.as_deref(), Some("Check student card"));
    assert_eq!(r.session_title.as_deref(), Some("Opening night"));
    assert_eq!(r.session_id.as_deref(), Some(SESSION));
    assert_eq!(c.counts(LIST).unwrap().admitted, 1);

    // Finishing twice (a late callback) records and queues once.
    c.finish_scan_unanswered(&pending, now() + 900).unwrap();
    assert_eq!(count(&dir, "queue"), 1);

    // The server committed after the timeout: the upload is a repeat, the sync matches it.
    let SyncStep::Upload { .. } = c.next_sync_step(now()).unwrap() else {
        panic!()
    };
    c.apply_upload(&ok(
        json!({ "results": [{ "kind": "scan", "nonce": pending.nonce,
        "result": "repeat", "scanId": "01977c2e-0000-7000-8000-0000000c0020" }] }),
    ))
    .unwrap();
    c.apply_sync(
        &sync(
            "gate",
            false,
            "c2",
            json!({ "scannedTickets": [{ "id": "01977c2e-0000-7000-8000-00000000f010",
                    "seeds": [seed(10)] }],
                "scans": [{ "id": "01977c2e-0000-7000-8000-0000000c0020",
                "ticketId": "01977c2e-0000-7000-8000-00000000f010", "listId": LIST,
                "at": NOW, "device": "Door 1 (North)", "own": true, "nonce": pending.nonce,
                "undone": false }] }),
        ),
        now(),
    )
    .unwrap();
    assert_eq!(count(&dir, "scans"), 1, "one scan, not a false duplicate");
}

// --- undo ---------------------------------------------------------------------------------------

#[test]
fn undo_online_offline_and_too_late() {
    let (dir, c) = synced("gate");
    // A scan still queued: the undo is queued after it, in order.
    let queued = local(&c, &secret(70), LIST, now());
    assert_eq!(
        c.begin_undo(&queued.nonce, now() + 1_000).unwrap(),
        UndoStart::Done(UndoResult::Queued)
    );
    let Some((req, 2)) = c.upload_request().unwrap() else {
        panic!()
    };
    let body: Value = serde_json::from_str(req.body.as_deref().unwrap()).unwrap();
    assert_eq!(
        body["items"][1],
        json!({ "kind": "undo", "nonce": queued.nonce,
        "at": "2027-07-09T19:30:01Z" })
    );
    assert_eq!(
        local(&c, &secret(70), LIST, now() + 2_000).outcome,
        Outcome::Ok
    );
    c.apply_upload(&ok(json!({ "results": [
        { "kind": "scan", "nonce": queued.nonce, "result": "recorded" },
        { "kind": "undo", "nonce": queued.nonce, "result": "undone" }] })))
        .unwrap();

    // An uploaded scan, online: the server is asked.
    let ScanStart::Ask { pending, .. } = c.begin_scan(&secret(71), LIST, now()).unwrap() else {
        panic!()
    };
    c.finish_scan(
        &pending,
        &ok(
            json!({ "outcome": "ok", "nonce": pending.nonce, "recorded": true, "seed": seed(71),
            "scanId": "01977c2e-0000-7000-8000-0000000c0071" }),
        ),
        now(),
    )
    .unwrap();
    assert_eq!(c.undoable(now() + 1).unwrap().len(), 2);
    let UndoStart::Ask { request } = c.begin_undo(&pending.nonce, now() + 60_000).unwrap() else {
        panic!()
    };
    assert_eq!(request.url, "https://api.test/v1/checkin/device/undo");
    assert_eq!(
        c.finish_undo(&pending.nonce, &ok(json!({ "result": "undone" })), now())
            .unwrap(),
        UndoResult::Undone
    );
    assert_eq!(
        c.begin_undo(&pending.nonce, now()).unwrap(),
        UndoStart::Done(UndoResult::AlreadyUndone)
    );

    // Unanswered: queued.
    let r = local(&c, &secret(72), LIST, now());
    c.apply_upload(&ok(json!({ "results": [
        { "kind": "scan", "nonce": r.nonce, "result": "recorded" }] })))
        .unwrap();
    let UndoStart::Ask { .. } = c.begin_undo(&r.nonce, now()).unwrap() else {
        panic!()
    };
    assert_eq!(
        c.finish_undo_unanswered(&r.nonce, now()).unwrap(),
        UndoResult::Queued
    );
    // The second admission of secret 70 after its undo, and this undo.
    assert_eq!(count(&dir, "queue"), 2);

    let late = local(&c, &secret(73), LIST, now());
    assert_eq!(
        c.begin_undo(&late.nonce, now() + 15 * 60_000 + 1).unwrap(),
        UndoStart::Done(UndoResult::TooLate)
    );
    assert_eq!(
        c.begin_undo("someone-elses-nonce", now()).unwrap(),
        UndoStart::Done(UndoResult::NotFound)
    );
}

// --- wipe ---------------------------------------------------------------------------------------

#[test]
fn a_revoked_device_wipes_everything() {
    let (dir, c) = synced("names");
    local(&c, &secret(100), LIST, now());
    c.begin_sync();
    let SyncStep::Upload { .. } = c.next_sync_step(now()).unwrap() else {
        panic!()
    };
    assert_eq!(
        c.apply_upload(&refusal(401, "device_revoked")),
        Err(CheckInError::Unpaired(UnpairReason::Revoked))
    );
    for t in [
        "device", "edition", "keys", "types", "lists", "scans", "queue", "seeds", "meta",
    ] {
        assert_eq!(count(&dir, t), 0, "{t}");
    }
    assert_eq!(c.next_sync_step(now()), Err(CheckInError::NotPaired));
    assert_eq!(
        c.begin_scan(&secret(101), LIST, now()),
        Err(CheckInError::NotPaired)
    );
}
