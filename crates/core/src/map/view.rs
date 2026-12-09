//! Where a map opens, ported from `@openodeon/map-style`'s
//! `mapOpeningView` so the apps open a map on the area the website does.
//!
//! When no feature is selected (a selected feature, from a shared link, wins), the map opens on:
//! its `view` fitted with no padding; else every drawn feature, fitted with [`FIT_PADDING`]
//! pixels on each side and no closer than zoom [`FIT_MAX_ZOOM`]; else its `bounds` with no
//! padding; else the style's camera. The fit keeps the map's `bearing` and `pitch`, and never
//! shows more than `bounds`.
//!
//! `packages/schema/vectors/map.json`'s `openingViews` fix the results.

use serde_json::Value;

use super::features::{Bounds, MapItem};
use super::js;

/// Pixels on each side when the map opens framed on its features (`MAP_FIT_PADDING`).
pub const FIT_PADDING: f64 = 40.0;
/// The closest zoom a map opens at when framed on its features (`MAP_FIT_MAX_ZOOM`).
pub const FIT_MAX_ZOOM: f64 = 17.0;
/// The closest zoom a map opens at on its `view` or `bounds` (the schema's `MAP_ZOOM_MAX`).
pub const VIEW_MAX_ZOOM: f64 = 22.0;

/// What a map opens on: fit `bounds` with `padding` pixels on each side, no closer than
/// `max_zoom`, turned by `bearing` and tilted by `pitch` (degrees).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct OpeningView {
    pub bounds: Bounds,
    pub padding: f64,
    pub max_zoom: f64,
    pub bearing: f64,
    pub pitch: f64,
}

/// `{ west, south, east, north }` of a JSON object, when all four are numbers.
fn box_of(v: Option<&Value>) -> Option<Bounds> {
    let b = v?;
    let n = |k: &str| b.get(k).and_then(Value::as_f64);
    Some(Bounds {
        west: n("west")?,
        south: n("south")?,
        east: n("east")?,
        north: n("north")?,
    })
}

fn union(a: Option<Bounds>, b: Bounds) -> Option<Bounds> {
    Some(match a {
        None => b,
        Some(a) => Bounds {
            west: a.west.min(b.west),
            south: a.south.min(b.south),
            east: a.east.max(b.east),
            north: a.north.max(b.north),
        },
    })
}

/// `mapFeatureBounds(collection)`: the box around every feature of a GeoJSON
/// `FeatureCollection`; `None` without a coordinate.
pub fn feature_bounds(collection: &Value) -> Option<Bounds> {
    fn walk(v: &Value, acc: &mut Option<Bounds>) {
        let Value::Array(a) = v else { return };
        if let (Some(x), Some(y)) = (
            a.first().and_then(Value::as_f64),
            a.get(1).and_then(Value::as_f64),
        ) {
            *acc = union(
                *acc,
                Bounds {
                    west: x,
                    south: y,
                    east: x,
                    north: y,
                },
            );
            return;
        }
        for x in a {
            walk(x, acc);
        }
    }
    let mut acc = None;
    for f in collection
        .get("features")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        if let Some(c) = f.pointer("/geometry/coordinates") {
            walk(c, &mut acc);
        }
    }
    acc
}

/// The box around the drawn items (each item's `bounds`): what [`feature_bounds`] gives for
/// their collection.
pub fn items_bounds(items: &[MapItem]) -> Option<Bounds> {
    items.iter().filter_map(|i| i.bounds).fold(None, union)
}

/// `mapOpeningView(map, collection)`, with the features' box already taken (`features`, from
/// [`feature_bounds`] or [`items_bounds`]). `map` is the `maps` item; `None` without one. `None`:
/// keep the style's camera.
pub fn opening_view(map: Option<&Value>, features: Option<Bounds>) -> Option<OpeningView> {
    let num = |k: &str| map.and_then(|m| m.get(k)).and_then(Value::as_f64);
    let (bearing, pitch) = (num("bearing").unwrap_or(0.0), num("pitch").unwrap_or(0.0));
    let at = |bounds: Bounds, padding: f64, max_zoom: f64| OpeningView {
        bounds,
        padding,
        max_zoom,
        bearing,
        pitch,
    };
    if let Some(view) = box_of(map.and_then(|m| m.get("view"))) {
        return Some(at(view, 0.0, VIEW_MAX_ZOOM));
    }
    if let Some(f) = features {
        return Some(at(f, FIT_PADDING, FIT_MAX_ZOOM));
    }
    box_of(map.and_then(|m| m.get("bounds"))).map(|b| at(b, 0.0, VIEW_MAX_ZOOM))
}

/// An opening view as `JSON.stringify` writes `mapOpeningView`'s result (`null` for none).
pub fn opening_view_json(view: Option<&OpeningView>) -> String {
    let Some(v) = view else {
        return "null".into();
    };
    let b = &v.bounds;
    let mut o = js::Obj::default();
    o.set(
        "bounds",
        serde_json::json!([[b.west, b.south], [b.east, b.north]]),
    );
    o.set("padding", v.padding);
    o.set("maxZoom", v.max_zoom);
    o.set("bearing", v.bearing);
    o.set("pitch", v.pitch);
    let mut s = String::new();
    o.write(&mut s);
    s
}

const TILE_SIZE: f64 = 512.0;
const MAX_LATITUDE: f64 = 85.051129;

/// `mapMinZoom(bounds, viewport)`: the camera's limit keeps its centre inside the
/// map's `bounds` ([`clamp_center`]) and zooms out no further than this, the zoom at which the
/// whole of `bounds` fits a `width` × `height` view (in the renderer's points, 512-point tiles).
/// 0 for an empty box or view.
pub fn min_zoom(bounds: Bounds, width: f64, height: f64) -> f64 {
    let y = |lat: f64| {
        let sin = lat.clamp(-MAX_LATITUDE, MAX_LATITUDE).to_radians().sin();
        0.5 - ((1.0 + sin) / (1.0 - sin)).ln() / (4.0 * std::f64::consts::PI)
    };
    let dx = (bounds.east - bounds.west) / 360.0;
    let dy = y(bounds.south) - y(bounds.north);
    if dx.is_nan() || dy.is_nan() || dx <= 0.0 || dy <= 0.0 || width <= 0.0 || height <= 0.0 {
        return 0.0;
    }
    (width / (TILE_SIZE * dx))
        .min(height / (TILE_SIZE * dy))
        .log2()
        .max(0.0)
}

/// `mapClampCenter(bounds, center)`: `[longitude, latitude]` moved inside `bounds`.
pub fn clamp_center(bounds: Bounds, center: [f64; 2]) -> [f64; 2] {
    [
        center[0].clamp(bounds.west, bounds.east),
        center[1].clamp(bounds.south, bounds.north),
    ]
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn view_wins_then_features_then_bounds() {
        let bounds = json!({ "west": 1, "south": 2, "east": 3, "north": 4 });
        let view = json!({ "west": 1.5, "south": 2.5, "east": 2.5, "north": 3.5 });
        let f = Some(Bounds {
            west: 2.0,
            south: 3.0,
            east: 2.0,
            north: 3.0,
        });
        let map = json!({ "bounds": bounds, "view": view, "bearing": 12, "pitch": 30 });
        let v = opening_view(Some(&map), f).unwrap();
        assert_eq!((v.bounds.west, v.padding, v.bearing), (1.5, 0.0, 12.0));
        let map = json!({ "bounds": bounds });
        let v = opening_view(Some(&map), f).unwrap();
        assert_eq!((v.bounds.west, v.padding, v.max_zoom), (2.0, 40.0, 17.0));
        let v = opening_view(Some(&map), None).unwrap();
        assert_eq!((v.bounds.west, v.padding), (1.0, 0.0));
        assert_eq!(opening_view(None, None), None);
        assert_eq!(opening_view_json(None), "null");
    }
}
