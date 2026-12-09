//! Properties of path flattening and of day starts.

use openodeon_core::locale::{BlockPaths, chain, flatten_blocks, flatten_paths};
use openodeon_core::time::{Date, Time, day_start, festival_day, time_zone};
use proptest::prelude::*;
use serde_json::{Map, Value, json};

const LOCALES: [&str; 4] = ["en", "fr", "fr-CA", "de"];
const PATHS: [&str; 5] = [
    "heading",
    "link.label",
    "items.*.caption",
    "items.*.link.label",
    "lines.*",
];

/// A translatable leaf in any state: absent, a map (maybe empty, maybe with empty values),
/// or already a string.
fn leaf() -> impl Strategy<Value = Option<Value>> {
    let map = prop::collection::vec(
        (
            prop::sample::select(&LOCALES[..]),
            prop_oneof![Just(String::new()), "[a-z]{1,4}"],
        ),
        0..4,
    )
    .prop_map(|pairs| {
        let map: Map<String, Value> = pairs
            .into_iter()
            .map(|(l, v)| (l.to_string(), Value::String(v)))
            .collect();
        Value::Object(map)
    });
    prop_oneof![
        Just(None),
        map.prop_map(Some),
        "[a-z]{0,4}".prop_map(|s| Some(Value::String(s)))
    ]
}

fn with(mut obj: Value, key: &str, v: Option<Value>) -> Value {
    if let Some(v) = v {
        obj[key] = v;
    }
    obj
}

fn link() -> impl Strategy<Value = Value> {
    leaf().prop_map(|label| {
        with(
            json!({"kind": "url", "url": "https://example.org"}),
            "label",
            label,
        )
    })
}

fn props() -> impl Strategy<Value = Value> {
    let item = (leaf(), prop::option::of(link())).prop_map(|(caption, link)| {
        with(with(json!({"id": "i"}), "caption", caption), "link", link)
    });
    (
        leaf(),
        prop::option::of(link()),
        prop::collection::vec(item, 0..4),
        prop::collection::vec(leaf().prop_map(|l| l.unwrap_or(Value::Null)), 0..4),
    )
        .prop_map(|(heading, link, items, lines)| {
            let p = with(json!({"imageId": "m1"}), "heading", heading);
            let mut p = with(p, "link", link);
            p["items"] = Value::Array(items);
            p["lines"] = Value::Array(lines);
            p
        })
}

fn block() -> impl Strategy<Value = Value> {
    let leaf_block = (prop::sample::select(&["known@1", "other@1"][..]), props())
        .prop_map(|(t, props)| json!({"id": "b", "type": t, "props": props}));
    leaf_block.prop_recursive(3, 12, 3, |inner| {
        (
            prop::sample::select(&["known@1", "other@1"][..]),
            props(),
            prop::collection::vec(inner, 0..3),
        )
            .prop_map(
                |(t, props, children)| json!({"id": "s", "type": t, "props": props, "children": children}),
            )
    })
}

/// The values found at `path`, as `flatten_paths` walks it.
fn at<'a>(value: &'a Value, path: &[&str], out: &mut Vec<&'a Value>) {
    let Some((part, rest)) = path.split_first() else {
        return out.push(value);
    };
    match value {
        Value::Array(list) if *part == "*" => list.iter().for_each(|v| at(v, rest, out)),
        Value::Object(obj) => {
            if let Some(v) = obj.get(*part) {
                at(v, rest, out)
            }
        }
        _ => {}
    }
}

fn no_maps_left(props: &Value) -> Result<(), TestCaseError> {
    for path in PATHS {
        let mut found = Vec::new();
        at(props, &path.split('.').collect::<Vec<_>>(), &mut found);
        for v in found {
            prop_assert!(!v.is_object(), "a map is left at {}: {}", path, props);
        }
    }
    Ok(())
}

fn check_blocks(blocks: &Value, before: &Value) -> Result<(), TestCaseError> {
    for (b, old) in blocks
        .as_array()
        .unwrap()
        .iter()
        .zip(before.as_array().unwrap())
    {
        if b["type"] == "known@1" {
            no_maps_left(&b["props"])?;
        } else {
            prop_assert_eq!(&b["props"], &old["props"]);
        }
        if b.get("children").is_some() {
            check_blocks(&b["children"], &old["children"])?;
        }
    }
    Ok(())
}

proptest! {
    #[test]
    fn flatten_paths_is_idempotent_and_leaves_no_map(
        value in props(),
        req in prop::sample::select(&LOCALES[..]),
        def in prop::sample::select(&LOCALES[..]),
    ) {
        let c = chain(req, def);
        let mut once = value.clone();
        flatten_paths(&mut once, &PATHS, &c);
        no_maps_left(&once)?;
        let mut twice = once.clone();
        flatten_paths(&mut twice, &PATHS, &c);
        prop_assert_eq!(&twice, &once);
        // Nothing outside the paths moved.
        prop_assert_eq!(&once["imageId"], &value["imageId"]);
        prop_assert_eq!(once["items"].as_array().map(Vec::len), value["items"].as_array().map(Vec::len));
    }

    #[test]
    fn flatten_blocks_is_idempotent_and_leaves_no_map(
        pages in prop::collection::vec(block(), 0..4),
        screens in prop::collection::vec(block(), 0..3),
        req in prop::sample::select(&LOCALES[..]),
        def in prop::sample::select(&LOCALES[..]),
    ) {
        let c = chain(req, def);
        let paths: BlockPaths =
            [("known@1".to_string(), PATHS.iter().map(|p| p.to_string()).collect())].into();
        let layout = json!({
            "pages": [{"id": "p", "blocks": pages}],
            "screens": {"home": {"id": "home", "blocks": screens}},
        });
        let mut once = layout.clone();
        flatten_blocks(&mut once, &paths, &c);
        check_blocks(&once["pages"][0]["blocks"], &layout["pages"][0]["blocks"])?;
        check_blocks(&once["screens"]["home"]["blocks"], &layout["screens"]["home"]["blocks"])?;
        let mut twice = once.clone();
        flatten_blocks(&mut twice, &paths, &c);
        prop_assert_eq!(twice, once);
    }

    /// `day_start` and `festival_day` agree: a day's first instant belongs to it, and the
    /// second before belongs to the day before, clock changes included.
    #[test]
    fn day_start_is_the_first_instant_of_the_festival_day(
        zone in prop::sample::select(&["Europe/Paris", "America/Havana", "America/New_York", "Australia/Lord_Howe", "Asia/Tokyo"][..]),
        year in 2024i16..2030,
        month in prop::sample::select(&[3i8, 4, 10, 11][..]),
        day in 1i8..=30,
        hour in 0i8..6,
        minute in prop::sample::select(&[0i8, 15, 30, 45][..]),
    ) {
        let tz = time_zone(zone).unwrap();
        let date = Date::new(year, month, day).unwrap();
        let boundary = Time::new(hour, minute, 0, 0).unwrap();
        let start = day_start(date, &tz, boundary).unwrap();
        prop_assert_eq!(festival_day(start, &tz, boundary), date);
        let just_before = start - jiff::SignedDuration::from_secs(1);
        prop_assert_eq!(festival_day(just_before, &tz, boundary), date.yesterday().unwrap());
    }
}
