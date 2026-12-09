//! The style of places drawn without a map: the theme's background and the
//! feature layers, as `buildMapStyle({ colors, map: null, urls })` builds it. The server names a
//! style only for a stored map, so an app that draws a `places@1` block's `map` variant for an
//! edition without one builds this style itself, from its palette (`appMapColors`).
//!
//! The `styles` case "no map" of `packages/schema/vectors/map.json` fixes the layers, and its
//! `colors` cases of surface `app` fix [`app_colors`].

use serde_json::{Map, Value, json};

use super::app_style::ASSETS_PREFIX;
use super::features::selection_filters;
use super::js::js_round;

/// The ten theme tokens of a palette, in the schema's order (`THEME_COLOR_KEYS`).
pub const THEME_COLOR_KEYS: &[&str] = &[
    "background",
    "surface",
    "surfaceRaised",
    "border",
    "text",
    "muted",
    "primary",
    "onPrimary",
    "accent",
    "onAccent",
];

/// `APP_COLOR_PRESETS.light`: what an app's palette falls back to, token by token.
const APP_LIGHT: &[&str] = &[
    "#ffffff", "#f4f4f5", "#ffffff", "#e4e4e7", "#18181b", "#52525b", "#4f46e5", "#ffffff",
    "#4338ca", "#ffffff",
];

/// The fontstack the style's labels use (`MAP_FONTSTACK`).
pub const MAP_FONTSTACK: &str = "Space Grotesk Medium";
/// The diameter of a badge in the sprite, in logical pixels (`SPRITE_BADGE_SIZE`).
const SPRITE_BADGE_SIZE: f64 = 32.0;
/// On-screen badge diameters by size (`MAP_ICON_SIZES`), label sizes (`MAP_LABEL_SIZES`), and how
/// much larger the selected icon is (`MAP_SELECTED_SCALE`).
const ICON_SIZES: [f64; 3] = [20.0, 26.0, 34.0];
const LABEL_SIZES: [f64; 3] = [12.0, 13.0, 14.0];
const SELECTED_SCALE: f64 = 1.3;

/// The sprite and glyphs of an `app` style: the bundled assets, which `map_app_style` rewrites.
pub const APP_SPRITE: &str = "odeon://map/sprite/sprite";
pub const APP_GLYPHS: &str = "odeon://map/glyphs/{fontstack}/{range}.pbf";

/// `appMapColors(theme)`: each token of `colors` (a JSON object, `AppTheme.colors`) that is
/// `#rrggbb`, lowercased, over the light preset. Keyed in [`THEME_COLOR_KEYS`] order.
pub fn app_colors(colors: &Value) -> Map<String, Value> {
    let mut out = Map::new();
    for (key, fallback) in THEME_COLOR_KEYS.iter().zip(APP_LIGHT) {
        let c = colors
            .get(*key)
            .and_then(Value::as_str)
            .filter(|c| is_hex(c))
            .unwrap_or(fallback);
        out.insert((*key).into(), Value::String(c.to_ascii_lowercase()));
    }
    out
}

fn is_hex(c: &str) -> bool {
    c.len() == 7 && c.starts_with('#') && c[1..].chars().all(|ch| ch.is_ascii_hexdigit())
}

/// A number as JSON reads it back: integral values as integers, as `JSON.parse` gives them.
fn num(x: f64) -> Value {
    if x.fract() == 0.0 && x.abs() < 1e15 {
        json!(x as i64)
    } else {
        json!(x)
    }
}

fn round3(x: f64) -> f64 {
    js_round(x * 1000.0) / 1000.0
}

/// `["match", ["get", "size"], "s", s, "l", l, m]`.
fn by_size(v: [f64; 3]) -> Value {
    json!([
        "match",
        ["get", "size"],
        "s",
        num(v[0]),
        "l",
        num(v[2]),
        num(v[1])
    ])
}

fn icon_scale(k: f64) -> Value {
    by_size(ICON_SIZES.map(|s| round3(s / SPRITE_BADGE_SIZE * k)))
}

fn label_offset(k: f64) -> Value {
    let mut v = [0.0; 3];
    for i in 0..3 {
        v[i] = round3((ICON_SIZES[i] * k / 2.0 + 2.0) / LABEL_SIZES[i]);
    }
    by_size(v)
}

fn color_of(colors: &Map<String, Value>, key: &str) -> Value {
    colors.get(key).cloned().unwrap_or(Value::Null)
}

/// `buildMapStyle({ colors, map: null, urls: { glyphs, sprite } })`: the background and the
/// feature layers, with an empty `features` source. `colors` is a complete palette
/// ([`app_colors`]).
pub fn places_style(colors: &Map<String, Value>, glyphs: &str, sprite: &str) -> Value {
    let c = |k: &str| color_of(colors, k);
    let color = json!(["coalesce", ["get", "color"], c("primary")]);
    let on_color = json!(["coalesce", ["get", "onColor"], c("onPrimary")]);
    let position = json!(["get", "position"]);
    let shown = |filters: Vec<Value>| {
        let mut all = vec![json!("all")];
        all.extend(filters);
        all.push(json!([">=", ["zoom"], ["get", "minZoom"]]));
        Value::Array(all)
    };
    let in_layer = |layer: &str| json!(["==", ["get", "layer"], layer]);
    let filters: Map<String, Value> = selection_filters(None)
        .into_iter()
        .map(|(id, f)| (id.to_string(), f))
        .collect();
    let path_width = |extra: f64| {
        json!([
            "interpolate",
            ["exponential", 1.5],
            ["zoom"],
            14,
            num(2.0 + extra),
            20,
            num(8.0 + extra)
        ])
    };
    let text_paint = || {
        let mut p = Map::new();
        p.insert("text-color".into(), c("text"));
        p.insert("text-halo-color".into(), c("background"));
        p.insert("text-halo-width".into(), json!(1.5));
        p
    };
    let icons = |k: f64| {
        let mut l = Map::new();
        l.insert(
            "icon-image".into(),
            json!(["coalesce", ["get", "icon"], ""]),
        );
        l.insert("icon-size".into(), icon_scale(k));
        l.insert(
            "text-field".into(),
            json!(["coalesce", ["get", "label"], ""]),
        );
        l.insert("text-font".into(), json!([MAP_FONTSTACK]));
        l.insert("text-size".into(), by_size(LABEL_SIZES));
        l.insert("text-max-width".into(), json!(8));
        l.insert(
            "text-anchor".into(),
            json!(["case", ["has", "icon"], "top", "center"]),
        );
        l.insert(
            "text-radial-offset".into(),
            json!(["case", ["has", "icon"], label_offset(k), 0]),
        );
        l
    };
    let merge = |mut a: Map<String, Value>, b: Value| {
        if let Value::Object(b) = b {
            a.extend(b);
        }
        Value::Object(a)
    };

    let layers = vec![
        json!({ "id": "background", "type": "background", "paint": { "background-color": c("background") } }),
        json!({
            "id": "feature-areas", "type": "fill", "source": "features",
            "filter": shown(vec![in_layer("areas")]),
            "layout": { "fill-sort-key": position },
            "paint": { "fill-color": color, "fill-opacity": ["get", "opacity"] },
        }),
        json!({
            "id": "feature-area-outlines", "type": "line", "source": "features",
            "filter": shown(vec![in_layer("areas")]),
            "layout": { "line-sort-key": position, "line-join": "round" },
            "paint": {
                "line-color": color, "line-width": 1.5,
                "line-opacity": ["min", 1, ["+", ["get", "opacity"], 0.3]],
            },
        }),
        json!({
            "id": "feature-raised-areas", "type": "fill-extrusion", "source": "features",
            "filter": shown(vec![in_layer("raisedAreas")]),
            "paint": {
                "fill-extrusion-color": ["interpolate", ["linear"], ["get", "opacity"], 0, c("background"), 1, color],
                "fill-extrusion-height": ["get", "height"],
                "fill-extrusion-base": ["get", "base"],
            },
        }),
        json!({
            "id": "feature-selected-area", "type": "line", "source": "features",
            "filter": filters["feature-selected-area"],
            "layout": { "line-join": "round" },
            "paint": { "line-color": c("text"), "line-width": 3 },
        }),
        json!({
            "id": "feature-selected-path", "type": "line", "source": "features",
            "filter": filters["feature-selected-path"],
            "layout": { "line-cap": "round", "line-join": "round" },
            "paint": { "line-color": c("text"), "line-width": path_width(4.0) },
        }),
        json!({
            "id": "feature-paths", "type": "line", "source": "features",
            "filter": shown(vec![in_layer("paths")]),
            "layout": { "line-sort-key": position, "line-cap": "round", "line-join": "round" },
            "paint": { "line-color": color, "line-opacity": ["get", "opacity"], "line-width": path_width(0.0) },
        }),
        json!({
            "id": "feature-path-labels", "type": "symbol", "source": "features",
            "filter": shown(vec![in_layer("paths"), json!(["has", "label"])]),
            "layout": {
                "symbol-placement": "line", "symbol-sort-key": position,
                "text-field": ["get", "label"], "text-font": [MAP_FONTSTACK], "text-size": 12,
            },
            "paint": Value::Object(text_paint()),
        }),
        json!({
            "id": "feature-icons", "type": "symbol", "source": "features",
            "filter": filters["feature-icons"],
            "layout": merge(icons(1.0), json!({ "symbol-sort-key": position, "text-optional": true })),
            "paint": merge(text_paint(), json!({ "icon-color": color, "icon-halo-color": on_color, "icon-halo-width": 1.5 })),
        }),
        json!({
            "id": "feature-media-icons", "type": "symbol", "source": "features",
            "filter": filters["feature-media-icons"],
            "layout": merge(icons(1.0), json!({ "symbol-sort-key": position, "text-optional": true })),
            "paint": Value::Object(text_paint()),
        }),
        json!({
            "id": "feature-selected-icon", "type": "symbol", "source": "features",
            "filter": filters["feature-selected-icon"],
            "layout": merge(icons(SELECTED_SCALE), json!({ "icon-allow-overlap": true, "text-allow-overlap": true })),
            "paint": merge(text_paint(), json!({ "icon-color": color, "icon-halo-color": on_color, "icon-halo-width": 2 })),
        }),
    ];
    json!({
        "version": 8,
        "glyphs": glyphs,
        "sprite": sprite,
        "sources": { "features": { "type": "geojson", "data": { "type": "FeatureCollection", "features": [] } } },
        "layers": layers,
    })
}

/// [`places_style`] for an app: the palette of `AppTheme.colors` (JSON object) over the light
/// preset, with the bundled sprite and glyphs as `odeon://map/` URLs.
pub fn app_places_style(theme_colors: &Value) -> Value {
    debug_assert!(APP_SPRITE.starts_with(ASSETS_PREFIX));
    places_style(&app_colors(theme_colors), APP_GLYPHS, APP_SPRITE)
}
