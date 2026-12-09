//! Runs the shared vectors in packages/schema/vectors.

use std::collections::HashSet;
use std::path::PathBuf;

use openodeon_core::{json, map, time};
use serde_json::Value;

fn vectors(name: &str) -> Value {
    let path = PathBuf::from(env!("CARGO_MANIFEST_DIR"))
        .join("../../packages/schema/vectors")
        .join(name);
    let text = std::fs::read_to_string(&path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    serde_json::from_str(&text).unwrap()
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .unwrap()
        .iter()
        .map(|s| s.as_str().unwrap().to_string())
        .collect()
}

/// `{ now, timeZone, dayStartsAt?, seasons? }` for a case: `dayStartsAt` from the case, else the
/// group; `seasons` from the group.
fn context(group: &Value, case: &Value) -> Value {
    let mut ctx = serde_json::json!({ "now": case["now"], "timeZone": group["timeZone"] });
    if let Some(d) = case.get("dayStartsAt").or_else(|| group.get("dayStartsAt")) {
        ctx["dayStartsAt"] = d.clone();
    }
    if let Some(s) = group.get("seasons") {
        ctx["seasons"] = s.clone();
    }
    ctx
}

#[test]
fn query_vectors() {
    let doc = vectors("query.json");
    let mut n = 0;
    for group in doc["groups"].as_array().unwrap() {
        let items = group["items"].to_string();
        for case in group["cases"].as_array().unwrap() {
            let name = format!("{} / {}", group["name"], case["name"]);
            let ctx = context(group, case);
            let got = json::resolve_query(&case["query"].to_string(), &items, &ctx.to_string());
            if case.get("expectedError").is_some() {
                assert!(
                    matches!(got, Err(openodeon_core::Error::InvalidContext(_))),
                    "{name}: expected an error, got {got:?}"
                );
            } else {
                let got: Value = serde_json::from_str(&got.unwrap()).unwrap();
                let ids: Vec<&str> = got
                    .as_array()
                    .unwrap()
                    .iter()
                    .map(|i| i["id"].as_str().unwrap())
                    .collect();
                assert_eq!(ids, strings(&case["expectedIds"]), "{name}");
            }
            n += 1;
        }
    }
    assert!(n > 150);
}

/// The `day` and `when: today` filters of the query vectors pick the timed sessions whose
/// `festival_day` is that day: what an app computes for a session on its own.
#[test]
fn festival_day_agrees_with_the_day_filters() {
    let doc = vectors("query.json");
    let mut n = 0;
    for group in doc["groups"].as_array().unwrap() {
        if group.get("collection").is_some() {
            continue;
        }
        let Some(tz) = group["timeZone"].as_str() else {
            continue;
        };
        let timed: Vec<(&str, i64)> = group["items"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|i| {
                let at = time::parse_instant(i["startsAt"].as_str()?)?;
                Some((i["id"].as_str()?, at.as_millisecond()))
            })
            .collect();
        for case in group["cases"].as_array().into_iter().flatten() {
            let query = &case["query"];
            let Some(filter) = query["filter"].as_object() else {
                continue;
            };
            if case.get("expectedError").is_some()
                || query["source"] != "sessions"
                || query.get("limit").is_some()
                || filter.len() != 1
            {
                continue;
            }
            let starts = case
                .get("dayStartsAt")
                .or_else(|| group.get("dayStartsAt"))
                .and_then(Value::as_str)
                .unwrap_or("00:00");
            let day_of = |ms: i64| json::festival_day(ms, tz, starts).unwrap();
            let day = if let Some(d) = filter.get("day").and_then(Value::as_str) {
                d.to_string()
            } else if filter.get("when").and_then(Value::as_str) == Some("today") {
                let now = time::parse_instant(case["now"].as_str().unwrap()).unwrap();
                day_of(now.as_millisecond())
            } else {
                continue;
            };
            let name = format!("{} / {}", group["name"], case["name"]);
            let expected: HashSet<String> = strings(&case["expectedIds"]).into_iter().collect();
            let want: HashSet<&str> = timed
                .iter()
                .map(|(id, _)| *id)
                .filter(|id| expected.contains(*id))
                .collect();
            let got: HashSet<&str> = timed
                .iter()
                .filter(|(_, ms)| day_of(*ms) == day)
                .map(|(id, _)| *id)
                .collect();
            assert_eq!(got, want, "{name}");
            n += 1;
        }
    }
    assert!(n > 15, "{n} cases");
}

#[test]
fn locale_vectors() {
    let doc = vectors("locale.json");
    for case in doc["chain"].as_array().unwrap() {
        let got = json::locale_chain(
            case["requested"].as_str().unwrap(),
            case["defaultLocale"].as_str().unwrap(),
        );
        assert_eq!(got, strings(&case["expected"]), "chain {}", case["name"]);
    }
    for case in doc["pick"].as_array().unwrap() {
        let got = json::pick(&case["map"].to_string(), &strings(&case["chain"])).unwrap();
        assert_eq!(
            got.as_deref(),
            case["expected"].as_str(),
            "pick {}",
            case["name"]
        );
    }
    for case in doc["flatten"].as_array().unwrap() {
        let chain = json::locale_chain(
            case["requested"].as_str().unwrap(),
            case["defaultLocale"].as_str().unwrap(),
        );
        let got = json::flatten(
            &case["items"].to_string(),
            &strings(&case["fields"]),
            &chain,
        )
        .unwrap();
        let got: Value = serde_json::from_str(&got).unwrap();
        assert_eq!(got, case["expected"], "flatten {}", case["name"]);
    }
}

#[test]
fn compile_vectors() {
    let doc = vectors("compile.json");
    for case in doc["cases"].as_array().unwrap() {
        let got = json::compile_layout(
            &case["layout"].to_string(),
            &strings(&case["capabilities"]),
            &case["fallbacks"].to_string(),
        )
        .unwrap();
        let got: Value = serde_json::from_str(&got).unwrap();
        assert_eq!(got, case["expected"], "compile {}", case["name"]);
    }
}

#[test]
fn flatten_vectors() {
    let doc = vectors("flatten.json");
    let chain = |case: &Value| {
        json::locale_chain(
            case["requested"].as_str().unwrap(),
            case["defaultLocale"].as_str().unwrap(),
        )
    };
    for case in doc["paths"].as_array().unwrap() {
        let got = json::flatten_paths(
            &case["value"].to_string(),
            &strings(&case["paths"]),
            &chain(case),
        )
        .unwrap();
        let got: Value = serde_json::from_str(&got).unwrap();
        assert_eq!(got, case["expected"], "paths {}", case["name"]);
    }
    for case in doc["blocks"].as_array().unwrap() {
        let got = json::flatten_blocks(
            &case["layout"].to_string(),
            &case["paths"].to_string(),
            &chain(case),
        )
        .unwrap();
        let got: Value = serde_json::from_str(&got).unwrap();
        assert_eq!(got, case["expected"], "blocks {}", case["name"]);
    }
}

#[test]
fn lifecycle_vectors() {
    let doc = vectors("lifecycle.json");
    for case in doc["cases"].as_array().unwrap() {
        let name = &case["name"];
        let got = json::moment(&case["event"].to_string(), case["now"].as_str().unwrap());
        if case.get("expectedError").is_some() {
            assert!(
                matches!(got, Err(openodeon_core::Error::InvalidContext(_))),
                "{name}: expected an error, got {got:?}"
            );
        } else {
            let got: Value = serde_json::from_str(&got.unwrap()).unwrap();
            assert_eq!(got, case["expected"], "moment {name}");
        }
    }
}

/// Parse what a map function returned. Numbers keep their written form's kind (`12` is an
/// integer, `12.0` would not be), so comparing with the vector also checks they are written as
/// JavaScript writes them.
fn parsed(json: &str) -> Value {
    serde_json::from_str(json).unwrap_or_else(|e| panic!("{e}: {json}"))
}

#[test]
fn map_collection_vectors() {
    let doc = vectors("map.json");
    let cases = doc["collections"].as_array().unwrap();
    assert!(!cases.is_empty());
    for case in cases {
        let name = &case["name"];
        let got = json::map_feature_collection(&case["input"].to_string()).unwrap();
        assert_eq!(parsed(&got), case["expected"], "collection {name}");
        let icons = json::map_media_icons(&got).unwrap();
        assert_eq!(
            icons,
            strings(&case["expectedMediaIcons"]),
            "media icons {name}"
        );

        // The typed result carries the same collection and icons, and one item per drawn
        // feature id, in draw order.
        let typed = map::map_features(&map::MapInput::from_json(&case["input"])).unwrap();
        assert_eq!(typed.collection, got, "{name}");
        assert_eq!(typed.media_icons, icons, "{name}");
        let mut ids: Vec<&str> = case["expected"]["features"]
            .as_array()
            .unwrap()
            .iter()
            .map(|f| f["properties"]["id"].as_str().unwrap())
            .collect();
        ids.dedup();
        let item_ids: Vec<&str> = typed.items.iter().map(|i| i.id.as_str()).collect();
        assert_eq!(item_ids, ids, "items {name}");
    }
}

#[test]
fn map_label_point_vectors() {
    let doc = vectors("map.json");
    for case in doc["labelPoints"].as_array().unwrap() {
        let got = json::ring_label_point(&case["ring"].to_string()).unwrap();
        assert_eq!(
            parsed(&got),
            case["expected"],
            "label point {}",
            case["name"]
        );
    }
}

#[test]
fn map_selection_vectors() {
    let doc = vectors("map.json");
    for case in doc["selection"].as_array().unwrap() {
        let got = json::map_selection_filters(case["selectedId"].as_str());
        assert_eq!(
            parsed(&got),
            case["expected"],
            "selection {}",
            case["selectedId"]
        );
    }
}

#[test]
fn map_app_style_vectors() {
    let doc = vectors("map.json");
    let cases = doc["appStyles"].as_array().unwrap();
    assert!(!cases.is_empty());
    for case in cases {
        let name = &case["name"];
        let style = case["style"].to_string();
        let at = &case["locations"];
        let assets = at["assets"].as_str().unwrap();
        let api = at["apiBase"].as_str().unwrap();
        let files = at["files"].as_str();
        let offline = json::map_app_style(&style, assets, api, files).unwrap();
        assert_eq!(parsed(&offline), case["expectedOffline"], "offline {name}");
        let online = json::map_app_style(&style, assets, api, None).unwrap();
        assert_eq!(parsed(&online), case["expectedOnline"], "online {name}");
        let got = json::map_app_style_files(&style, api).unwrap();
        assert_eq!(parsed(&got), case["expectedFiles"], "files {name}");
    }
}

#[test]
fn map_places_style_vectors() {
    let doc = vectors("map.json");
    // The style without a map: the background and the feature layers, from the palette.
    let cases: Vec<&Value> = doc["styles"]
        .as_array()
        .unwrap()
        .iter()
        .filter(|c| c["input"]["map"].is_null())
        .collect();
    assert!(!cases.is_empty());
    for case in cases {
        let input = &case["input"];
        let got = map::places_style::places_style(
            input["colors"].as_object().unwrap(),
            input["urls"]["glyphs"].as_str().unwrap(),
            input["urls"]["sprite"].as_str().unwrap(),
        );
        assert_eq!(got, case["expected"], "style {}", case["name"]);
    }
    for case in doc["colors"].as_array().unwrap() {
        if case["surface"] != "app" {
            continue;
        }
        let got = map::places_style::app_colors(&case["theme"]["colors"]);
        assert_eq!(
            Value::Object(got),
            case["expected"],
            "colors {}",
            case["name"]
        );
    }
    let style = map::places_style::app_places_style(&serde_json::json!({}));
    assert_eq!(style["sprite"], "odeon://map/sprite/sprite");
    assert_eq!(style["layers"][0]["paint"]["background-color"], "#ffffff");
}

#[test]
fn map_opening_view_vectors() {
    let doc = vectors("map.json");
    let cases = doc["openingViews"].as_array().unwrap();
    assert!(!cases.is_empty());
    for case in cases {
        let name = &case["name"];
        let got = json::map_opening_view(&case["map"].to_string(), &case["collection"].to_string())
            .unwrap();
        assert_eq!(parsed(&got), case["expected"], "opening view {name}");
        // The typed path the store takes, from the drawn items' boxes, agrees.
        let features = map::feature_bounds(&case["collection"]);
        let map_item = (!case["map"].is_null()).then_some(&case["map"]);
        assert_eq!(
            map::opening_view_json(map::opening_view(map_item, features).as_ref()),
            got,
            "typed {name}"
        );
    }
}

#[test]
fn map_min_zoom_vectors() {
    let doc = vectors("map.json");
    let cases = doc["minZooms"].as_array().unwrap();
    assert!(!cases.is_empty());
    for case in cases {
        let b = &case["bounds"];
        let n = |v: &Value| v.as_f64().unwrap();
        let bounds = map::Bounds {
            west: n(&b[0][0]),
            south: n(&b[0][1]),
            east: n(&b[1][0]),
            north: n(&b[1][1]),
        };
        let got = map::min_zoom(bounds, n(&case["width"]), n(&case["height"]));
        let want = n(&case["expected"]);
        assert!(
            (got - want).abs() < 1e-9,
            "min zoom {}: {got} != {want}",
            case["name"]
        );
        // The centre is kept inside the bounds.
        assert_eq!(
            map::clamp_center(bounds, [0.0, 90.0]),
            [bounds.west, bounds.north]
        );
    }
}

#[test]
fn day_vectors() {
    use openodeon_core::time;
    let doc = vectors("days.json");
    let cases = doc["cases"].as_array().unwrap();
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let s = |key: &str| case[key].as_str().unwrap();
        let instant = |key: &str| time::parse_instant(s(key)).unwrap();
        let tz = time::time_zone(s("timeZone")).unwrap();
        let starts = time::parse_local_time(s("dayStartsAt")).unwrap();
        let at = instant("at");
        let day = time::festival_day(at, &tz, starts);
        assert_eq!(day.to_string(), s("expectedDay"), "{name}");
        let start = time::day_start(day, &tz, starts).unwrap();
        let next = time::day_start(day.tomorrow().unwrap(), &tz, starts).unwrap();
        assert_eq!(start, instant("expectedStart"), "{name}: start");
        assert_eq!(next, instant("expectedNext"), "{name}: next");
        assert!(start <= at && at < next, "{name}: inside its day");
        let ms = at.as_millisecond();
        let got = json::festival_day(ms, s("timeZone"), s("dayStartsAt")).unwrap();
        assert_eq!(got, s("expectedDay"), "{name}: json");
    }
    assert!(cases.len() >= 30);
}

#[test]
fn collection_vectors() {
    let doc = vectors("collections.json");
    let cases = doc["present"].as_array().unwrap();
    for case in cases {
        let got =
            json::present_collection_item(&case["schema"].to_string(), &case["item"].to_string())
                .unwrap();
        let got: Value = serde_json::from_str(&got).unwrap();
        assert_eq!(got, case["expected"], "present {}", case["name"]);
    }
    assert!(cases.len() >= 9);
    let cases = doc["activityFields"].as_array().unwrap();
    for case in cases {
        let got =
            json::present_activity_fields(&case["schema"].to_string(), &case["data"].to_string())
                .unwrap();
        let got: Value = serde_json::from_str(&got).unwrap();
        assert_eq!(got, case["expected"], "activity fields {}", case["name"]);
    }
    assert!(!cases.is_empty());
}

#[test]
fn promo_vectors() {
    let doc = vectors("promos.json");
    let draw = |c: &Value, slots: &str, seed: u32| {
        json::draw_promos(
            &c["items"].to_string(),
            slots,
            c["now"].as_str().unwrap(),
            seed,
        )
    };
    let draws = doc["draws"].as_array().unwrap();
    for c in draws {
        let seed = u32::try_from(c["seed"].as_u64().unwrap()).unwrap();
        let got = draw(c, &c["slots"].to_string(), seed).unwrap();
        let got: Value = serde_json::from_str(&got).unwrap();
        assert_eq!(got, c["expected"], "draw {}", c["name"]);
    }
    assert!(draws.len() >= 40);
    for c in doc["frequencies"].as_array().unwrap() {
        let slots = Value::Array(vec![c["slot"].clone()]).to_string();
        let mut counts = serde_json::Map::new();
        for seed in 0..u32::try_from(c["seeds"].as_u64().unwrap()).unwrap() {
            let got: Value = serde_json::from_str(&draw(c, &slots, seed).unwrap()).unwrap();
            let id = got["slots"][0][0]["promoId"].as_str().unwrap().to_string();
            let n = counts.get(&id).and_then(Value::as_u64).unwrap_or(0);
            counts.insert(id, (n + 1).into());
        }
        assert_eq!(
            Value::Object(counts),
            c["expected"],
            "frequencies {}",
            c["name"]
        );
    }
    for c in doc["errors"].as_array().unwrap() {
        let c = serde_json::json!({ "items": [], "now": c["now"], "slots": c["slots"],
                                    "name": c["name"], "expectedError": c["expectedError"] });
        let err = draw(&c, &c["slots"].to_string(), 0)
            .unwrap_err()
            .to_string();
        let expected = c["expectedError"].as_str().unwrap();
        assert!(err.contains(expected), "error {}: {err}", c["name"]);
    }
}

#[test]
fn timetable_vectors() {
    use openodeon_core::time;
    use openodeon_core::timetable::{self, Session};
    let doc = vectors("timetable.json");
    let cases = doc["cases"].as_array().unwrap();
    let ms = |v: &Value| {
        time::parse_instant(v.as_str().unwrap())
            .unwrap()
            .as_millisecond()
    };
    for case in cases {
        let name = case["name"].as_str().unwrap();
        let sessions: Vec<Session> = case["sessions"]
            .as_array()
            .unwrap()
            .iter()
            .map(|s| Session {
                starts_at: ms(&s["startsAt"]),
                ends_at: s.get("endsAt").filter(|v| v.is_string()).map(ms),
                place_id: s.get("placeId").and_then(Value::as_str).map(str::to_owned),
            })
            .collect();
        let places: Vec<String> = serde_json::from_value(case["places"].clone()).unwrap();
        let tz = time::time_zone(case["timeZone"].as_str().unwrap()).unwrap();
        let now = case.get("now").map(ms);
        let got = timetable::timetable(&sessions, &places, &tz, now).unwrap();
        let expected = &case["expected"];
        let lanes: Vec<Option<String>> = serde_json::from_value(expected["lanes"].clone()).unwrap();
        assert_eq!(got.lanes, lanes, "{name}: lanes");
        assert_eq!(got.axis_start, ms(&expected["axisStart"]), "{name}: start");
        assert_eq!(got.axis_end, ms(&expected["axisEnd"]), "{name}: end");
        assert_eq!(got.opens_at, ms(&expected["opensAt"]), "{name}: opens");
        for (i, s) in case["sessions"].as_array().unwrap().iter().enumerate() {
            let id = s["id"].as_str().unwrap();
            let row = expected["rows"][id].as_u64().unwrap() as usize;
            assert_eq!(got.row_of[i], row, "{name}: row of {id}");
            assert!(
                row < got.lane_rows[got.lane_of[i]],
                "{name}: rows of a lane"
            );
        }
        // Every session is in the lane of its place, or in the lane of no place.
        for (s, &lane) in sessions.iter().zip(&got.lane_of) {
            let place = s.place_id.as_ref().filter(|id| places.contains(id));
            assert_eq!(got.lanes[lane].as_ref(), place, "{name}: lane of a session");
        }
    }
    assert!(cases.len() >= 8);
    let utc = time::time_zone("UTC").unwrap();
    assert_eq!(
        timetable::timetable(&[], &["a".to_owned()], &utc, None),
        None
    );
}

#[test]
fn filter_vectors() {
    use openodeon_core::filters::{self, Layout, Values};
    let doc = vectors("filters.json");
    let list = |key: &str| doc[key].as_array().unwrap();
    for case in list("layout") {
        let options: Vec<u32> = serde_json::from_value(case["options"].clone()).unwrap();
        let want = match case["expected"].as_str() {
            Some("chips") => Some(Layout::Chips),
            Some("bar") => Some(Layout::Bar),
            _ => None,
        };
        assert_eq!(filters::layout(&options), want, "layout {options:?}");
    }
    for case in list("picks") {
        let options: Vec<String> = serde_json::from_value(case["options"].clone()).unwrap();
        let kept: Vec<String> = serde_json::from_value(case["kept"].clone()).unwrap();
        let got = filters::parse_pick(case["written"].as_str(), &options);
        assert_eq!(got, kept, "pick {}", case["written"]);
        assert_eq!(
            filters::write_pick(&got, &options),
            case["rewritten"].as_str().unwrap()
        );
    }
    for case in list("lists") {
        let name = &case["name"];
        let options: Values = serde_json::from_value(case["options"].clone()).unwrap();
        let picks: Values = serde_json::from_value(case["picks"].clone()).unwrap();
        let items = case["items"].as_array().unwrap();
        let held: Vec<Values> = items
            .iter()
            .map(|i| serde_json::from_value(i["values"].clone()).unwrap())
            .collect();
        let kept: Vec<&str> = items
            .iter()
            .zip(&held)
            .filter(|(_, values)| filters::keeps(values, &picks, None))
            .map(|(i, _)| i["id"].as_str().unwrap())
            .collect();
        let want: Vec<String> = serde_json::from_value(case["expected"]["kept"].clone()).unwrap();
        assert_eq!(kept, want, "kept: {name}");
        let counts = serde_json::to_value(filters::counts(&options, &held, &picks)).unwrap();
        assert_eq!(counts, case["expected"]["counts"], "counts: {name}");
    }
    for case in list("labels") {
        let kind = case["kind"].as_str().unwrap();
        assert_eq!(
            filters::tag_kind_label(kind),
            case["expected"].as_str().unwrap()
        );
    }
    assert!(list("layout").len() >= 9 && list("lists").len() >= 4);
}

#[test]
fn foreground_vectors() {
    use openodeon_core::theme::{self, Palette};
    let doc = vectors("foregrounds.json");
    let cases = doc["cases"].as_array().unwrap();
    for case in cases {
        let color = |key: &str| case["palette"][key].as_str().unwrap().to_owned();
        let got = theme::foregrounds(&Palette {
            background: color("background"),
            surface: color("surface"),
            surface_raised: color("surfaceRaised"),
            text: color("text"),
            primary: color("primary"),
            accent: color("accent"),
        });
        let want = |key: &str| case["expected"][key].as_str().unwrap();
        let name = &case["name"];
        assert_eq!(got.primary_text, want("primaryText"), "{name}");
        assert_eq!(got.primary_icon, want("primaryIcon"), "{name}");
        assert_eq!(got.accent_text, want("accentText"), "{name}");
        assert_eq!(got.accent_icon, want("accentIcon"), "{name}");
    }
    assert!(cases.len() >= 8);
    let black = theme::parse_hex("#000000").unwrap();
    let white = theme::parse_hex("#FFFFFF").unwrap();
    assert!((theme::contrast_ratio(black, white) - 21.0).abs() < 1e-9);
    assert_eq!(theme::parse_hex("#fff"), None);
}

/// A target as the app link vectors write it.
fn app_link_json(target: Option<&openodeon_core::app_link::Target>) -> Value {
    use openodeon_core::app_link::{ClaimKind, Target};
    use serde_json::json;
    let claim = |kind: &ClaimKind| match kind {
        ClaimKind::Order => "order",
        ClaimKind::Ticket => "ticket",
    };
    match target {
        None => Value::Null,
        Some(Target::Home) => json!({ "kind": "home" }),
        Some(Target::Settings) => json!({ "kind": "settings" }),
        Some(Target::Entity { entity, id }) => {
            json!({ "kind": "entity", "entity": entity, "id": id })
        }
        Some(Target::Screen { id }) => json!({ "kind": "screen", "id": id }),
        Some(Target::Collection { key, id }) => {
            json!({ "kind": "collection", "key": key, "id": id })
        }
        Some(Target::Map { map_id, feature }) => {
            json!({ "kind": "map", "mapId": map_id, "feature": feature })
        }
        Some(Target::Claim { kind, token }) => json!({ "kind": claim(kind), "token": token }),
        Some(Target::BadClaim { kind }) => json!({ "kind": "badClaim", "claim": claim(kind) }),
    }
}

#[test]
fn app_link_vectors() {
    use openodeon_core::app_link::{self, AccessKind, Build};
    let doc = vectors("app-links.json");
    let list = |key: &str| doc[key].as_array().unwrap();
    let text = |v: &Value| v.as_str().unwrap().to_owned();
    type Check = fn(&str) -> bool;
    let checks: [(&str, Check); 3] = [
        ("ids", app_link::is_id),
        ("collectionKeys", app_link::is_collection_key),
        ("featureIds", app_link::is_feature_id),
    ];
    for (key, check) in checks {
        for (group, want) in [("valid", true), ("invalid", false)] {
            for value in doc[key][group].as_array().unwrap() {
                assert_eq!(check(value.as_str().unwrap()), want, "{key}: {value}");
            }
        }
    }
    for case in list("tokens") {
        let got = match app_link::access_kind(case["token"].as_str().unwrap()) {
            Some(AccessKind::Order) => Some("order"),
            Some(AccessKind::View) => Some("view"),
            Some(AccessKind::Manage) => Some("manage"),
            None => None,
        };
        assert_eq!(got, case["expected"].as_str(), "token {}", case["token"]);
    }
    for case in list("targets") {
        let target = case["target"].as_str().unwrap();
        let scheme = app_link::parse_scheme_target(target);
        assert_eq!(
            app_link_json(scheme.as_ref()),
            case["scheme"],
            "scheme: {target}"
        );
        let web = app_link::parse_web_target(target);
        assert_eq!(app_link_json(Some(&web)), case["web"], "web: {target}");
    }
    for case in list("addresses") {
        let build = Build {
            scheme: case["build"]["scheme"].as_str().map(str::to_owned),
            hosts: case["build"]["hosts"]
                .as_array()
                .unwrap()
                .iter()
                .map(text)
                .collect(),
            path: text(&case["build"]["path"]),
        };
        let address = case["address"].as_str().unwrap();
        let got = app_link::parse_address(address, &build);
        assert_eq!(
            app_link_json(got.as_ref()),
            case["expected"],
            "address: {address}"
        );
    }
    for case in list("claimed") {
        let target = case["target"].as_str().unwrap();
        let got = app_link::parse_claimed_target(target);
        assert_eq!(
            app_link_json(got.as_ref()),
            case["expected"],
            "claimed: {target}"
        );
    }
    for case in list("written") {
        let written = case["written"].as_str().unwrap();
        // Read back, then written again: the vector's target is what the text reads as.
        let read = match case["target"]["kind"].as_str() {
            Some("home") => app_link::parse_web_target(written),
            _ => app_link::parse_scheme_target(written).unwrap(),
        };
        assert_eq!(
            app_link_json(Some(&read)),
            case["target"],
            "read: {written}"
        );
        assert_eq!(app_link::format_target(&read).as_deref(), Some(written));
    }
    assert!(list("targets").len() >= 80 && list("addresses").len() >= 45);
    // A token never reaches a log.
    let claim = app_link::parse_scheme_target(
        list("targets")
            .iter()
            .find_map(|c| (c["scheme"]["kind"] == "order").then(|| c["target"].as_str().unwrap()))
            .unwrap(),
    );
    assert_eq!(format!("{:?}", claim.unwrap()), "Claim(Order)");
}

#[test]
fn link_logo_vectors() {
    use openodeon_core::{link_logo, theme};
    let doc = vectors("link-logos.json");
    let list = |key: &str| doc[key].as_array().unwrap();
    for case in list("domains") {
        let url = case["url"].as_str().unwrap();
        assert_eq!(
            link_logo::domain(url).as_deref(),
            case["expected"].as_str(),
            "{url}"
        );
    }
    for case in list("urls") {
        let got = link_logo::url(
            case["token"].as_str(),
            case["link"].as_str().unwrap(),
            case["dark"].as_bool().unwrap(),
        );
        assert_eq!(got.as_deref(), case["expected"].as_str(), "{case}");
    }
    for case in list("dark") {
        let background = case["background"].as_str().unwrap();
        assert_eq!(
            theme::is_dark(background),
            case["expected"].as_bool().unwrap(),
            "{background}"
        );
    }
    assert!(list("domains").len() >= 25);
}
