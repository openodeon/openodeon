//! Runs packages/schema/vectors/ticket-secrets.json and checkin.json, written from Node's
//! Ed25519 and an independent Base45, against the core.

use std::path::PathBuf;

use openodeon_core::json;
use openodeon_core::ticket::{self, ParseError};
use serde_json::{Value, json};

fn vectors(name: &str) -> Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/schema/vectors")
        .join(name);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str(&text).unwrap()
}

fn str_of(v: &Value) -> &str {
    v.as_str().unwrap()
}

#[test]
fn domain_tag_is_the_vectors() {
    let doc = vectors("ticket-secrets.json");
    assert_eq!(ticket::DOMAIN_TAG, str_of(&doc["domainTag"]).as_bytes());
}

#[test]
fn secrets_sign_to_the_vectors_and_parse_back() {
    let doc = vectors("ticket-secrets.json");
    let edition = str_of(&doc["editionId"]);
    let keys = doc["keys"].as_array().unwrap();
    let encodings = doc["encodings"].as_array().unwrap();
    for case in encodings {
        let name = str_of(&case["name"]);
        let key = keys.iter().find(|k| k["kid"] == case["kid"]).unwrap();
        let private = str_of(&key["privateKey"]);
        assert_eq!(
            json::ticket_public_key(private).unwrap(),
            str_of(&key["publicKey"]),
            "{name}: public key"
        );
        let secret =
            json::encode_ticket_secret(private, edition, &case["ticket"].to_string()).unwrap();
        assert_eq!(secret, str_of(&case["secret"]), "{name}");
        let bytes = case["bytes"].as_u64().unwrap() as usize;
        assert_eq!(
            secret.len(),
            bytes / 2 * 3 + bytes % 2 * 2,
            "{name}: Base45 length"
        );

        let parsed = ticket::parse(&secret).unwrap();
        let hex: String = parsed
            .ticket
            .payload()
            .iter()
            .map(|b| format!("{b:02x}"))
            .collect();
        assert_eq!(hex, str_of(&case["payloadHex"]), "{name}: payload");
        let back: Value =
            serde_json::from_str(&json::parse_ticket_secret(&secret).unwrap()).unwrap();
        assert_eq!(back, case["ticket"], "{name}: parse");
        let public = json!([{ "kid": key["kid"], "publicKey": key["publicKey"] }]).to_string();
        assert!(
            json::verify_ticket_secret(&secret, edition, &public).unwrap(),
            "{name}: verify"
        );
    }
    assert_eq!(encodings.len(), 6);
}

#[test]
fn malformed_secrets_do_not_parse() {
    let doc = vectors("ticket-secrets.json");
    for case in doc["malformed"].as_array().unwrap() {
        let name = str_of(&case["name"]);
        let kind = match ticket::parse(str_of(&case["secret"])) {
            Ok(_) => panic!("{name}: parsed"),
            Err(ParseError::Base45) => "base45",
            Err(ParseError::Version(_)) => "version",
            Err(ParseError::Flags(_)) => "flags",
            Err(ParseError::Length(_)) => "length",
        };
        assert_eq!(kind, str_of(&case["expectedError"]), "{name}");
        assert!(
            json::parse_ticket_secret(str_of(&case["secret"])).is_err(),
            "{name}"
        );
    }
}

#[test]
fn verifications() {
    let doc = vectors("ticket-secrets.json");
    for case in doc["verifications"].as_array().unwrap() {
        let got = json::verify_ticket_secret(
            str_of(&case["secret"]),
            str_of(&case["editionId"]),
            &case["keys"].to_string(),
        )
        .unwrap();
        assert_eq!(got, case["expected"].as_bool().unwrap(), "{}", case["name"]);
    }
}

#[test]
fn signing_refuses_an_empty_window_or_no_day() {
    let doc = vectors("ticket-secrets.json");
    let edition = str_of(&doc["editionId"]);
    let key = str_of(&doc["keys"][1]["privateKey"]);
    let seed = "AAAAAAAAAAAAAAAA";
    for scope in [
        json!({ "kind": "edition", "validFrom": 10, "validUntil": 10 }),
        json!({ "kind": "days", "editionDayOffset": 0, "dayMask": 0 }),
    ] {
        let t = json!({ "kid": 1, "seed": seed, "typeShortId": 1, "scope": scope });
        assert!(json::encode_ticket_secret(key, edition, &t.to_string()).is_err());
    }
    let t = json!({ "kid": 1, "seed": "AAAA", "typeShortId": 1, "scope": { "kind": "session", "sessionShortId": 1 } });
    assert!(json::encode_ticket_secret(key, edition, &t.to_string()).is_err());
}

/// The decision's input for a case: the group's edition, keys and types, the case's rest.
fn input(group: &Value, case: &Value) -> Value {
    let mut i = json!({
        "secret": case["secret"],
        "now": case["now"],
        "edition": group["edition"],
        "keys": group["keys"],
        "types": group["types"],
        "list": case["list"],
    });
    for k in ["ticket", "scans", "revoked"] {
        if let Some(v) = case.get(k) {
            i[k] = v.clone();
        }
    }
    i
}

#[test]
fn checkin_vectors() {
    let doc = vectors("checkin.json");
    let mut outcomes = std::collections::HashSet::new();
    let mut n = 0;
    for group in doc["groups"].as_array().unwrap() {
        for case in group["cases"].as_array().unwrap() {
            let name = format!("{} / {}", group["name"], case["name"]);
            let got = json::decide_check_in(&input(group, case).to_string())
                .unwrap_or_else(|e| panic!("{name}: {e}"));
            let got: Value = serde_json::from_str(&got).unwrap();
            assert_eq!(got, case["expected"], "{name}");
            outcomes.insert(got["outcome"].as_str().unwrap().to_string());
            n += 1;
        }
    }
    assert!(n > 70, "{n} cases");
    assert_eq!(outcomes.len(), 10, "every outcome: {outcomes:?}");
    for case in doc["errors"].as_array().unwrap() {
        assert!(
            json::decide_check_in(&case["input"].to_string()).is_err(),
            "{}",
            case["name"]
        );
    }
}
