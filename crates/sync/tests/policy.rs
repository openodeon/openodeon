//! Runs packages/schema/vectors/sync.json: the apps' sync and live-channel policy.

use std::path::PathBuf;

use openodeon_core::generated::LayoutSnapshot;
use openodeon_sync::policy::Failure;
use openodeon_sync::policy::address;
use openodeon_sync::policy::answers::{self, AnswerUpdate, Answers, Controls};
use openodeon_sync::policy::live::{LiveAction, LiveChannel, LiveInput};
use openodeon_sync::policy::needed;
use openodeon_sync::policy::retry::{self, DeviceFailure};
use openodeon_sync::policy::round::{
    self, FeedProgress, FeedReport, PageApplied, PointerReport, Scheduler, SyncRequest,
};
use serde::de::DeserializeOwned;
use serde_json::Value;

fn vectors() -> Value {
    let path =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../packages/schema/vectors/sync.json");
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str(&text).unwrap()
}

fn of<T: DeserializeOwned>(v: &Value) -> T {
    serde_json::from_value(v.clone()).unwrap_or_else(|e| panic!("{v}: {e}"))
}

fn json<T: serde::Serialize>(v: &T) -> Value {
    serde_json::to_value(v).unwrap()
}

fn random(step: &Value) -> f64 {
    step.get("random").and_then(Value::as_f64).unwrap_or(0.0)
}

/// Every key `expected` gives equals `got`'s; `null` stands for a key `got` leaves out.
fn assert_keys(expected: &Value, got: &Value, name: &str) {
    for (k, want) in expected.as_object().unwrap() {
        let have = got.get(k).unwrap_or(&Value::Null);
        assert_eq!(have, want, "{name}: {k}");
    }
}

#[test]
fn live_vectors() {
    let doc = vectors();
    let mut n = 0;
    for case in doc["live"].as_array().unwrap() {
        let preview = case
            .get("preview")
            .and_then(Value::as_bool)
            .unwrap_or(false);
        let mut channel = LiveChannel::new(preview);
        for (i, step) in case["steps"].as_array().unwrap().iter().enumerate() {
            let name = format!("{} / step {i}", case["name"]);
            let inputs: Vec<LiveInput> = match step.get("lines") {
                Some(lines) => lines
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|l| LiveInput::Line {
                        line: l.as_str().unwrap().to_string(),
                    })
                    .collect(),
                None => vec![of(&step["input"])],
            };
            let got: Vec<LiveAction> = inputs
                .iter()
                .flat_map(|input| channel.handle(input, random(step)))
                .collect();
            assert_eq!(json(&got), step["actions"], "{name}");
            if let Some(id) = step.get("lastEventId") {
                assert_eq!(json(&channel.last_event_id()), *id, "{name}: lastEventId");
            }
            n += 1;
        }
    }
    assert!(n > 40, "{n} steps");
}

/// The served snapshot of `packages/codegen/verify`, with one screen that holds `blocks`.
fn snapshot_of(blocks: &Value, kill_switches: Option<&Value>) -> LayoutSnapshot {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/codegen/verify/server/proto1/snapshot.json");
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let mut snapshot: Value = serde_json::from_str(&text).unwrap();
    snapshot["screens"] = serde_json::json!([{ "id": "s", "title": "S", "blocks": blocks }]);
    snapshot["killSwitches"] = kill_switches.cloned().unwrap_or(Value::Null);
    of(&snapshot)
}

#[test]
fn needed_feed_vectors() {
    let cases = vectors()["neededFeeds"].as_array().unwrap().clone();
    assert!(cases.len() >= 40);
    for case in &cases {
        let name = &case["name"];
        let mut snapshot = snapshot_of(&case["blocks"], case.get("killSwitches"));
        snapshot.event.tickets_url = case
            .get("ticketsUrl")
            .and_then(Value::as_str)
            .map(str::to_string);
        let skipped = case.get("skipped").and_then(Value::as_u64).unwrap_or(0) as usize;
        assert_eq!(
            snapshot.screens[0].blocks.len() + skipped,
            case["blocks"].as_array().unwrap().len(),
            "{name}: blocks decoded"
        );
        let map_targets: Vec<String> = case.get("mapTargets").map(of).unwrap_or_default();
        let linked: Vec<String> = case.get("linked").map(of).unwrap_or_default();
        let got = needed::needed_feeds(&snapshot, &map_targets, &linked);
        assert_eq!(json(&got), case["expected"], "{name}");
    }
}

/// Every feed the dependencies name has a place in the order, so none sorts among the custom
/// collections.
#[test]
fn every_known_feed_is_ordered() {
    let known = needed::READS
        .iter()
        .flat_map(|(feed, reads)| std::iter::once(feed).chain(reads.iter()))
        .chain(needed::SLOTS.iter())
        .chain(round::EDITION_FEEDS.iter());
    for feed in known {
        assert!(needed::ORDER.contains(feed), "{feed}");
    }
}

#[test]
fn plan_vectors() {
    for case in vectors()["plans"].as_array().unwrap() {
        let needed: Vec<String> = of(&case["needed"]);
        let request: SyncRequest = of(&case["request"]);
        let got = round::plan_feeds(
            &needed,
            &request,
            case["snapshotChanged"].as_bool().unwrap(),
            &case.get("heads").map(of).unwrap_or_default(),
            &case.get("since").map(of).unwrap_or_default(),
        );
        assert_eq!(json(&got), case["expected"], "{}", case["name"]);
    }
}

#[test]
fn edition_plan_vectors() {
    let cases = vectors()["editionPlans"].as_array().unwrap().clone();
    assert!(cases.len() >= 5);
    for case in &cases {
        let needed: Vec<String> = of(&case["needed"]);
        let editions: Vec<String> = of(&case["editions"]);
        let request: SyncRequest = of(&case["request"]);
        let got = round::plan_edition_feeds(
            &needed,
            &editions,
            &request,
            case["snapshotChanged"].as_bool().unwrap(),
        );
        assert_eq!(json(&got), case["expected"], "{}", case["name"]);
    }
}

#[test]
fn feed_step_vectors() {
    for case in vectors()["feedSteps"].as_array().unwrap() {
        let mut progress: FeedProgress = case.get("from").map(of).unwrap_or_default();
        for (i, step) in case["steps"].as_array().unwrap().iter().enumerate() {
            let name = format!("{} / step {i}", case["name"]);
            let last: Option<PageApplied> = of(&step["last"]);
            let (next, got) =
                round::feed_step(progress, last, step["editionCurrent"].as_bool().unwrap());
            assert_eq!(json(&next), step["progress"], "{name}: progress");
            assert_eq!(json(&got), step["step"], "{name}: step");
            progress = next;
        }
    }
}

#[test]
fn round_vectors() {
    for case in vectors()["rounds"].as_array().unwrap() {
        let mut s = Scheduler::new();
        for (i, step) in case["steps"].as_array().unwrap().iter().enumerate() {
            let name = format!("{} / step {i}", case["name"]);
            if let Some(r) = step.get("request") {
                let starts = s.request(&of::<SyncRequest>(r));
                assert_eq!(Value::Bool(starts), step["starts"], "{name}");
            } else if let Some(want) = step.get("take") {
                assert_eq!(json(&s.take()), *want, "{name}");
            } else if let Some(f) = step.get("finish") {
                let pointer: PointerReport = of(&f["pointer"]);
                let feeds: Vec<FeedReport> = of(&f["feeds"]);
                let got = s.finish(&pointer, &feeds);
                assert_keys(&step["result"], &json(&got), &name);
                if let Some(b) = step.get("behind") {
                    assert_eq!(Value::Bool(s.is_behind()), *b, "{name}: behind");
                }
            } else if step.get("networkAvailable").is_some() {
                let starts = s.network_available();
                assert_eq!(Value::Bool(starts), step["starts"], "{name}");
            } else {
                panic!("{name}: unknown step");
            }
        }
    }
}

#[test]
fn answer_vectors() {
    for case in vectors()["answers"].as_array().unwrap() {
        let f: Failure = of(&case["refusal"]);
        assert_eq!(
            json(&answers::refusal(&f)),
            case["expected"],
            "{}",
            case["name"]
        );
    }
    let mut a = Answers::default();
    assert!(a.apply(AnswerUpdate {
        suspended: Some(true)
    }));
    assert!(!a.apply(AnswerUpdate::default()));
    assert!(a.suspended);
}

#[test]
fn gate_vectors() {
    for case in vectors()["gates"].as_array().unwrap() {
        let c: Controls = of(&case["controls"]);
        assert_eq!(
            json(&answers::gate(&c)),
            case["expected"],
            "{}",
            case["name"]
        );
    }
}

#[test]
fn live_allowed_vectors() {
    for case in vectors()["liveAllowed"].as_array().unwrap() {
        let got = answers::live_allowed(
            case["foreground"].as_bool().unwrap(),
            case["hasStream"].as_bool().unwrap(),
            of(&case["answers"]),
        );
        assert_eq!(Value::Bool(got), case["expected"], "{}", case["name"]);
    }
}

#[test]
fn device_retry_vectors() {
    for case in vectors()["deviceRetries"].as_array().unwrap() {
        let failure: DeviceFailure = of(&case["failure"]);
        let got = retry::device_retry_ms(
            case["failures"].as_u64().unwrap() as u32,
            &failure,
            random(case),
        );
        assert_eq!(json(&got), case["expected"], "{}", case["name"]);
    }
}

#[test]
fn draws_out_of_range_stay_in_bounds() {
    for r in [-1.0, f64::NAN, 1.0, 7.5] {
        let wait = LiveChannel::backoff_ms(3, r);
        assert!((4_000..=8_000).contains(&wait), "{r}: {wait}");
        let retry = retry::device_retry_ms(1, &DeviceFailure::NoEvent, r);
        assert_eq!(retry, None);
    }
}

#[test]
fn fallback_address_vectors() {
    for case in vectors()["apiFallbacks"].as_array().unwrap() {
        let failure: Failure = of(&case["failure"]);
        let got = address::fallback_address(
            case["current"].as_str().unwrap(),
            case["built"].as_str().unwrap(),
            &failure,
        );
        assert_eq!(json(&got), case["expected"], "{}", case["name"]);
    }
}

#[test]
fn api_address_vectors() {
    for case in vectors()["apiAddresses"].as_array().unwrap() {
        let got = address::api_address(
            case["current"].as_str().unwrap(),
            case["offered"].as_str().unwrap(),
        );
        assert_eq!(json(&got), case["expected"], "{}", case["name"]);
    }
}
