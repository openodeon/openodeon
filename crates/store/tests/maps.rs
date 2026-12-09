//! The map on the phone: `maps` and `map-features` stored as feeds, a map screen's data read
//! from them exactly as `mapFeatureCollection` computes it, scenery found by search, and the
//! bookkeeping of the files a map needs offline.

use std::path::PathBuf;

use openodeon_core::json as core;
use openodeon_core::map;
use openodeon_core::map::app_style::Locations;
use openodeon_store::{Error, Store};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};

const LOCALE: &str = "en";
const AT: &str = "2027-07-01T10:00:00Z";
const EDITION: Option<&str> = Some("ed1");

/// Open the store, holding a snapshot of `EDITION` so it takes that edition's feeds.
fn open(path: impl AsRef<std::path::Path>) -> Store {
    let s = Store::open(path).unwrap();
    let snapshot = json!({ "locale": LOCALE, "event": { "editionId": EDITION } }).to_string();
    s.put_snapshot(LOCALE, &sha(snapshot.as_bytes()), snapshot.as_bytes())
        .unwrap();
    s
}

fn vectors() -> Value {
    let path =
        PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../packages/schema/vectors/map.json");
    serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap()
}

fn sha(data: &[u8]) -> String {
    Sha256::digest(data)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// Items as a feed serves them: with `updatedAt`.
fn served(items: &Value) -> Value {
    Value::Array(
        items
            .as_array()
            .unwrap()
            .iter()
            .map(|i| {
                let mut i = i.clone();
                i["updatedAt"] = json!(AT);
                i
            })
            .collect(),
    )
}

fn put_feed(s: &Store, collection: &str, items: &Value) {
    let page = json!({ "proto": 1, "collection": collection, "cursor": "1", "epoch": 0,
                       "full": true, "upserts": served(items), "tombstones": [] });
    let since = s.since(LOCALE, collection).unwrap();
    s.apply_feed(
        LOCALE,
        EDITION,
        since.as_deref(),
        page.to_string().as_bytes(),
    )
    .unwrap();
}

fn tombstone(s: &Store, collection: &str, id: &str, cursor: &str) {
    let page = json!({ "proto": 1, "collection": collection, "cursor": cursor, "epoch": 0,
                       "upserts": [], "tombstones": [{ "id": id, "deletedAt": "2027-07-02T10:00:00Z" }] });
    let since = s.since(LOCALE, collection).unwrap();
    s.apply_feed(
        LOCALE,
        EDITION,
        since.as_deref(),
        page.to_string().as_bytes(),
    )
    .unwrap();
}

/// The first collection vector, its feeds stored. The map gets a style name and bounds.
fn store_with_vector(dir: &std::path::Path, style: &str) -> (Store, Value) {
    let s = open(dir.join("event.sqlite"));
    let case = vectors()["collections"][0].clone();
    let input = &case["input"];
    let mut map = input["map"].clone();
    map["position"] = json!(0);
    map["styles"] = json!({ "app": style, "web": "w" });
    map["bounds"] = json!({ "west": 4.82, "south": 45.75, "east": 4.84, "north": 45.77 });
    // A later map by position: not the edition's.
    let other = json!({ "id": "3a900000-0000-4000-8000-000000000002", "position": 1,
                        "styles": { "app": "other" } });
    put_feed(&s, "maps", &json!([other, map]));
    put_feed(&s, "map-features", &input["features"]);
    put_feed(&s, "places", &input["places"]);
    put_feed(&s, "tags", &input["tags"]);
    for (feed, items) in input["collections"].as_object().unwrap() {
        put_feed(&s, feed, items);
    }
    (s, case)
}

#[test]
fn map_feeds_are_stored_like_any_feed() {
    let dir = tempfile::tempdir().unwrap();
    let (s, case) = store_with_vector(dir.path(), "a");
    let features = case["input"]["features"].as_array().unwrap();
    assert_eq!(s.count(LOCALE, "maps").unwrap(), 2);
    assert_eq!(
        s.count(LOCALE, "map-features").unwrap() as usize,
        features.len()
    );
    let id = features[0]["id"].as_str().unwrap().to_string();
    let got: Value =
        serde_json::from_str(&s.items(LOCALE, "map-features", &[id]).unwrap()).unwrap();
    assert_eq!(got[0]["geometry"], features[0]["geometry"]);
    let mut v = s.collections(LOCALE).unwrap();
    v.sort();
    assert!(v.contains(&"maps".to_string()) && v.contains(&"map-features".to_string()));
}

#[test]
fn map_data_is_the_collection_of_the_stored_items() {
    let dir = tempfile::tempdir().unwrap();
    let (s, case) = store_with_vector(dir.path(), "a");
    let data = s.map_data(LOCALE, None, None).unwrap();
    // The edition's map: the first by position.
    assert_eq!(data.map_id.as_deref(), case["input"]["map"]["id"].as_str());
    assert_eq!(data.style.as_deref(), Some("a"));
    let b = data.max_bounds.unwrap();
    assert_eq!((b.west, b.north), (4.82, 45.77));
    let got: Value = serde_json::from_str(&data.features.collection).unwrap();
    assert_eq!(got, case["expected"]);
    assert_eq!(
        data.features.collection,
        core::map_feature_collection(&case["input"].to_string()).unwrap()
    );
    // Without a view, the map opens on its features, as mapOpeningView does on the website.
    let opening = map::opening_view_json(data.opening.as_ref());
    assert_eq!(
        opening,
        core::map_opening_view(&case["input"]["map"].to_string(), &data.features.collection)
            .unwrap()
    );
    assert_eq!(data.opening.unwrap().padding, map::view::FIT_PADDING);

    // Another map, by id: its features only (none here), and the places.
    let other = s
        .map_data(LOCALE, Some("3a900000-0000-4000-8000-000000000002"), None)
        .unwrap();
    assert_eq!(other.style.as_deref(), Some("other"));
    assert!(
        other
            .features
            .items
            .iter()
            .all(|i| i.id.starts_with("place:"))
    );

    // An unknown map: the places alone, as without a map.
    let none = s.map_data(LOCALE, Some("nope"), Some("[]")).unwrap();
    assert_eq!(none.map, None);
    assert!(none.features.items.is_empty());
    assert!(matches!(
        s.map_data(LOCALE, None, Some("{}")),
        Err(Error::InvalidInput(_))
    ));

    // A feature whose target is no longer public is left out.
    let first = &data.features.items[0];
    assert_eq!(first.name.as_deref(), Some("River walk"));
    tombstone(&s, "places", "91ace000-0000-4000-8000-000000000002", "2");
    let after = s.map_data(LOCALE, None, None).unwrap();
    assert!(
        after
            .features
            .items
            .iter()
            .all(|i| i.target_id.as_deref() != Some("91ace000-0000-4000-8000-000000000002"))
    );
}

#[test]
fn the_collections_features_target_are_named() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path().join("event.sqlite"));
    assert!(s.map_target_feeds(LOCALE).unwrap().is_empty());
    // The features alone: the collection is named before its items are stored.
    put_feed(
        &s,
        "map-features",
        &vectors()["collections"][0]["input"]["features"],
    );
    assert_eq!(
        s.map_target_feeds(LOCALE).unwrap(),
        vec![
            "collection:exhibitors".to_string(),
            "collections".to_string()
        ]
    );
}

#[test]
fn a_custom_item_is_named_by_its_collection_schema() {
    let dir = tempfile::tempdir().unwrap();
    let s = open(dir.path().join("event.sqlite"));
    let case = vectors()["collections"]
        .as_array()
        .unwrap()
        .iter()
        .find(|c| c["input"]["collectionSchemas"].is_object())
        .unwrap()
        .clone();
    let input = &case["input"];
    put_feed(&s, "maps", &json!([input["map"]]));
    put_feed(&s, "map-features", &input["features"]);
    put_feed(
        &s,
        "collection:exhibitors",
        &input["collections"]["collection:exhibitors"],
    );
    let names = |s: &Store| -> Vec<Option<String>> {
        let data = s.map_data(LOCALE, None, Some("[]")).unwrap();
        data.features.items.into_iter().map(|i| i.name).collect()
    };
    // Without the collection's definition: the item's name.
    assert_eq!(
        names(&s),
        [Some("acme".into()), Some("Brightlights".into()), None]
    );
    let schema = &input["collectionSchemas"]["collection:exhibitors"];
    put_feed(
        &s,
        "collections",
        &json!([{ "id": "c0000000-0000-4000-8000-000000000001", "key": "exhibitors",
                  "name": "Exhibitors", "jsonSchema": schema }]),
    );
    assert_eq!(
        names(&s),
        [Some("Acme Audio".into()), Some("Brightlights".into()), None]
    );
    let data = s.map_data(LOCALE, None, Some("[]")).unwrap();
    let want: Value =
        serde_json::from_str(&core::map_feature_collection(&input.to_string()).unwrap()).unwrap();
    let got: Value = serde_json::from_str(&data.features.collection).unwrap();
    assert_eq!(got, want);
}

#[test]
fn scenery_is_found_by_name() {
    let dir = tempfile::tempdir().unwrap();
    let (s, _) = store_with_vector(dir.path(), "a");
    let hits = s.search(LOCALE, "river", 10).unwrap();
    assert_eq!(hits.len(), 1);
    assert_eq!(hits[0].collection, "map-features");
    assert_eq!(hits[0].id, "fea70000-0000-4000-8000-000000000003");
}

fn app_style(tiles: &str, overlay: &str) -> Vec<u8> {
    json!({
        "version": 8,
        "sprite": "odeon://map/sprite/sprite",
        "glyphs": "odeon://map/glyphs/{fontstack}/{range}.pbf",
        "sources": {
            "basemap": { "type": "vector", "url": format!("pmtiles://odeon://map-tiles/org/{tiles}.pmtiles") },
            "overlay-plan": { "type": "image", "url": format!("odeon://media/org/{overlay}/sig/w2048.webp"),
                              "coordinates": [[0, 1], [1, 1], [1, 0], [0, 0]] },
            "features": { "type": "geojson", "data": { "type": "FeatureCollection", "features": [] } }
        },
        "layers": []
    })
    .to_string()
    .into_bytes()
}

#[test]
fn map_files_are_fetched_kept_by_name_and_replaced() {
    let dir = tempfile::tempdir().unwrap();
    let style = app_style("t1", "m1");
    let name = sha(&style);
    let (s, _) = store_with_vector(dir.path(), &name);
    let api = "https://api.example.org";
    let at = Locations {
        assets: "file:///app/map".into(),
        api_base: api.into(),
        files: Some("file:///store/files".into()),
    };

    // Both maps' styles are missing; no file is known yet, so none is stale.
    let plan = s.map_files(api).unwrap();
    let mut want = vec![name.clone(), "other".to_string()];
    want.sort();
    assert_eq!(plan.styles, want);
    assert!(plan.download.is_empty() && plan.stale.is_empty());
    assert_eq!(s.map_style_json(&name, &at).unwrap(), None);

    // A style is stored only under the name its bytes hash to.
    assert!(matches!(
        s.put_map_style("0000", &style),
        Err(Error::Rejected(_))
    ));
    assert!(matches!(
        s.put_map_style(&sha(b"[]"), b"[]"),
        Err(Error::Rejected(_))
    ));
    s.put_map_style(&name, &style).unwrap();
    assert_eq!(
        s.map_style(&name).unwrap().as_deref(),
        Some(String::from_utf8(style.clone()).unwrap().as_str())
    );
    let plan = s.map_files(api).unwrap();
    assert_eq!(plan.styles, ["other"]);
    let paths: Vec<&str> = plan.download.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(
        paths,
        ["map-tiles/org/t1.pmtiles", "media/org/m1/sig/w2048.webp"]
    );
    assert_eq!(
        plan.download[0].url,
        "https://api.example.org/v1/map-tiles/org/t1.pmtiles"
    );

    // Until every file is there, the style draws from the API.
    let online = s.map_style_json(&name, &at).unwrap().unwrap();
    assert!(!online.offline);
    assert!(
        online
            .json
            .contains("pmtiles://https://api.example.org/v1/map-tiles/org/t1.pmtiles")
    );
    assert!(online.json.contains("file:///app/map/sprite/sprite"));
    s.record_map_file("map-tiles/org/t1.pmtiles").unwrap();
    assert!(!s.map_style_json(&name, &at).unwrap().unwrap().offline);
    s.record_map_file("media/org/m1/sig/w2048.webp").unwrap();
    let offline = s.map_style_json(&name, &at).unwrap().unwrap();
    assert!(offline.offline);
    assert!(
        offline
            .json
            .contains("pmtiles://file:///store/files/map-tiles/org/t1.pmtiles")
    );
    assert!(
        offline
            .json
            .contains("file:///store/files/media/org/m1/sig/w2048.webp")
    );
    let unset = Locations {
        files: None,
        ..at.clone()
    };
    assert!(!s.map_style_json(&name, &unset).unwrap().unwrap().offline);
    assert!(matches!(
        s.record_map_file("map-tiles/../../etc/passwd"),
        Err(Error::InvalidInput(_))
    ));
    assert!(matches!(
        s.record_map_file("elsewhere/x"),
        Err(Error::InvalidInput(_))
    ));

    // The other map goes; nothing is missing, nothing is stale.
    tombstone(&s, "maps", "3a900000-0000-4000-8000-000000000002", "2");
    assert_eq!(s.map_files(api).unwrap(), Default::default());

    // The feed names a new style, with a new overlay: the old style goes when the new one is
    // stored, and the old overlay is stale; the tile file is kept.
    let style2 = app_style("t1", "m2");
    let name2 = sha(&style2);
    let mut map = s.map_data(LOCALE, None, None).unwrap().map.unwrap();
    map = map.replace(&name, &name2);
    let mut item: Value = serde_json::from_str(&map).unwrap();
    item["updatedAt"] = json!("2027-07-03T10:00:00Z");
    let page = json!({ "proto": 1, "collection": "maps", "cursor": "3", "epoch": 0,
                       "upserts": [item], "tombstones": [] });
    let since = s.since(LOCALE, "maps").unwrap();
    s.apply_feed(
        LOCALE,
        EDITION,
        since.as_deref(),
        page.to_string().as_bytes(),
    )
    .unwrap();
    let plan = s.map_files(api).unwrap();
    assert_eq!(plan.styles, std::slice::from_ref(&name2));
    assert!(
        plan.stale.is_empty(),
        "nothing is stale before the new style is known"
    );
    s.put_map_style(&name2, &style2).unwrap();
    assert_eq!(s.map_style(&name).unwrap(), None);
    let plan = s.map_files(api).unwrap();
    assert!(plan.styles.is_empty());
    let paths: Vec<&str> = plan.download.iter().map(|f| f.path.as_str()).collect();
    assert_eq!(paths, ["media/org/m2/sig/w2048.webp"]);
    assert_eq!(plan.stale, ["media/org/m1/sig/w2048.webp"]);
    s.forget_map_files(&plan.stale).unwrap();
    s.record_map_file("media/org/m2/sig/w2048.webp").unwrap();
    assert_eq!(s.map_files(api).unwrap(), Default::default());

    // Kept across a restart.
    drop(s);
    let s = open(dir.path().join("event.sqlite"));
    assert!(s.map_style_json(&name2, &at).unwrap().unwrap().offline);
}
