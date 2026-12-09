//! The GeoJSON of a style's `features` source, from feed items: `mapFeatureCollection` of
//! `packages/map-style/src/features.ts`, ported rule for rule and tested against
//! `packages/schema/vectors/map.json`. The collection is written as `JSON.stringify` writes the
//! TypeScript's, byte for byte: same features in the same order, same property keys in the same
//! order, same numbers.
//!
//! Rules, in the order they apply:
//!
//! - Without a map, only places are drawn: each place with coordinates, as a point.
//! - With a map, its features (`mapId` is the map's) in `position` order, then `id`. A feature is
//!   left out when its geometry type is not `Point`, `LineString` or `Polygon`, or its target is
//!   not among the items given (not public, or not asked for).
//! - Then each place with coordinates that no drawn feature targets, as a point, in `position`
//!   order, then `id`. The map's own place (`placeId`, the venue it shows) is not drawn on it.
//! - A polygon draws its area and, when it has an icon or a label, a point at
//!   [`ring_label_point`] carrying them. A line draws a path with its label along it. A point
//!   draws an icon.
//!
//! Items are read leniently, as the TypeScript reads them: a field of an unexpected type counts
//! as absent. Where the TypeScript throws (a `color` that is not `#rrggbb`, a polygon without a
//! ring), this returns an error.

use std::borrow::Cow;
use std::cmp::Ordering;
use std::collections::{BTreeSet, HashMap, HashSet};

use serde_json::Value;

use super::js::{self, Obj};
use super::label_point::{Position, ring_label_point, round_coordinate};
use crate::Error;
use crate::collection::present_item;

/// The built-in icons (`MAP_ICONS`), the sprite's image names.
pub const MAP_ICONS: &[&str] = &[
    "pin",
    "venue",
    "stage",
    "room",
    "pitch",
    "booth",
    "info",
    "entrance",
    "exit",
    "tickets",
    "bar",
    "food",
    "water",
    "toilets",
    "firstAid",
    "accessibility",
    "lockers",
    "charging",
    "atm",
    "merch",
    "parking",
    "camping",
    "transport",
];

/// The prefix of an uploaded icon's image name: `media:<mediaId>`.
pub const MEDIA_ICON_PREFIX: &str = "media:";
/// An icon's size when the feature names none (`MAP_FEATURE_SIZE_DEFAULT`).
pub const MAP_FEATURE_SIZE_DEFAULT: &str = "m";
/// A feature's opacity when it has none (`MAP_FEATURE_OPACITY_DEFAULT`).
pub const MAP_FEATURE_OPACITY_DEFAULT: f64 = 0.6;

/// A place's icon when neither its feature nor its tags name one (`placeMapIcon`).
pub fn place_map_icon(kind: Option<&str>) -> &'static str {
    match kind {
        Some("venue") => "venue",
        Some("stage") => "stage",
        Some("room") => "room",
        Some("pitch") => "pitch",
        _ => "pin",
    }
}

/// What a client draws a feature's icon from.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum IconKind {
    /// A built-in icon of the SDF sprite, tinted with the theme's colours.
    Sprite,
    /// An uploaded icon (`media:<mediaId>`), drawn as it is.
    Media,
}

impl IconKind {
    pub fn as_str(self) -> &'static str {
        match self {
            IconKind::Sprite => "sprite",
            IconKind::Media => "media",
        }
    }
}

/// An icon: its image name and kind.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Icon {
    /// A sprite image name (`stage`), or `media:<mediaId>`.
    pub name: String,
    pub kind: IconKind,
}

impl Icon {
    fn sprite(name: &str) -> Icon {
        Icon {
            name: name.to_string(),
            kind: IconKind::Sprite,
        }
    }

    fn media(id: &str) -> Icon {
        Icon {
            name: format!("{MEDIA_ICON_PREFIX}{id}"),
            kind: IconKind::Media,
        }
    }

    /// The media id of an uploaded icon.
    pub fn media_id(&self) -> Option<&str> {
        match self.kind {
            IconKind::Media => self.name.strip_prefix(MEDIA_ICON_PREFIX),
            IconKind::Sprite => None,
        }
    }
}

/// The layers of `MAP_LAYERS`, bottom to top.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Layer {
    Areas,
    RaisedAreas,
    Paths,
    Icons,
}

impl Layer {
    pub fn as_str(self) -> &'static str {
        match self {
            Layer::Areas => "areas",
            Layer::RaisedAreas => "raisedAreas",
            Layer::Paths => "paths",
            Layer::Icons => "icons",
        }
    }
}

/// A GeoJSON geometry type the map draws.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum GeometryType {
    Point,
    LineString,
    Polygon,
}

impl GeometryType {
    pub fn as_str(self) -> &'static str {
        match self {
            GeometryType::Point => "Point",
            GeometryType::LineString => "LineString",
            GeometryType::Polygon => "Polygon",
        }
    }
}

/// `{ west, south, east, north }` in degrees.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Bounds {
    pub west: f64,
    pub south: f64,
    pub east: f64,
    pub north: f64,
}

/// What a list row, a search hit or a camera move needs of one drawn feature. An area and its
/// label point are one item, as they are one feature to select.
#[derive(Debug, Clone, PartialEq)]
pub struct MapItem {
    /// The `id` property: the map feature's id, or `place:<placeId>` for a place drawn without
    /// one. What selection filters and `?feature=` take.
    pub id: String,
    /// The name of what the feature stands for (its target's, or its own for scenery), even
    /// when the map does not draw it (`showLabel: false`).
    pub name: Option<String>,
    /// The name the map draws, when it draws one.
    pub label: Option<String>,
    /// `place` or `collection:<key>`, and the item's id.
    pub target_entity: Option<String>,
    pub target_id: Option<String>,
    /// The icon drawn: on points, and on areas with an icon. Paths have none.
    pub icon: Option<Icon>,
    /// The icon's badge size (`s`, `m`, `l`), with the icon.
    pub size: Option<String>,
    /// `#rrggbb`, lowercase, when the feature has its own colour.
    pub color: Option<String>,
    /// The layer the feature's shape draws in.
    pub layer: Layer,
    pub geometry: GeometryType,
    pub position: f64,
    pub min_zoom: f64,
    /// A point to fly to: the point itself, an area's label point, the middle of a path along
    /// its length. `None` only for a shape without coordinates.
    pub center: Option<Position>,
    /// The shape's bounding box (a point's is the point). `None` as `center`.
    pub bounds: Option<Bounds>,
}

/// The `features` source and what the UI needs from it.
#[derive(Debug, Clone, PartialEq)]
pub struct MapFeatures {
    /// The GeoJSON `FeatureCollection`, as `JSON.stringify(mapFeatureCollection(input))`.
    pub collection: String,
    /// One per drawn feature, in draw order.
    pub items: Vec<MapItem>,
    /// `mapMediaIcons`: the media ids of the uploaded icons the collection draws, sorted.
    pub media_icons: Vec<String>,
}

/// `MapFeatureCollectionInput`: feed items, as feeds serve them (flattened to one locale).
#[derive(Debug, Clone, Default)]
pub struct MapInput<'a> {
    /// The map drawn (an `EventMapItem`, of which `id` and `placeId` are read); `None`: the
    /// places alone.
    pub map: Option<&'a Value>,
    /// `map-features` items; those of other maps are left out.
    pub features: Vec<&'a Value>,
    /// `places` items: the targets of features, and the places drawn as points.
    pub places: Vec<&'a Value>,
    /// `tags` items: a place's icon falls back to its first tag's.
    pub tags: Vec<&'a Value>,
    /// Items of custom collections that features target, by feed name (`collection:<key>`).
    pub collections: HashMap<&'a str, Vec<&'a Value>>,
    /// The JSON Schema of each of those collections, by the same feed name (the `collections`
    /// feed's `jsonSchema`): a custom item is named by [`present_item`]'s title.
    pub collection_schemas: HashMap<&'a str, &'a Value>,
}

fn items(v: Option<&Value>) -> Vec<&Value> {
    v.and_then(Value::as_array)
        .map(|a| a.iter().collect())
        .unwrap_or_default()
}

impl<'a> MapInput<'a> {
    /// Read `{ map?, features?, places?, tags?, collections?, collectionSchemas? }`, the
    /// TypeScript's input.
    pub fn from_json(v: &'a Value) -> MapInput<'a> {
        MapInput {
            map: v.get("map").filter(|m| m.is_object()),
            features: items(v.get("features")),
            places: items(v.get("places")),
            tags: items(v.get("tags")),
            collections: v
                .get("collections")
                .and_then(Value::as_object)
                .map(|o| {
                    o.iter()
                        .map(|(k, v)| (k.as_str(), items(Some(v))))
                        .collect()
                })
                .unwrap_or_default(),
            collection_schemas: v
                .get("collectionSchemas")
                .and_then(Value::as_object)
                .map(|o| o.iter().map(|(k, v)| (k.as_str(), v)).collect())
                .unwrap_or_default(),
        }
    }
}

fn str_of<'v>(v: &'v Value, key: &str) -> Option<&'v str> {
    v.get(key).and_then(Value::as_str)
}

/// A non-empty string: what JavaScript's truthiness lets through for a string field.
fn text_of<'v>(v: &'v Value, key: &str) -> Option<&'v str> {
    str_of(v, key).filter(|s| !s.is_empty())
}

/// `x ?? fallback`: the value unless absent or `null`.
fn or(v: &Value, key: &str, fallback: Value) -> Value {
    match v.get(key) {
        None | Some(Value::Null) => fallback,
        Some(x) => x.clone(),
    }
}

/// `a.position - b.position || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)`.
fn by_position_then_id(a: &Value, b: &Value) -> Ordering {
    let pa = a
        .get("position")
        .and_then(Value::as_f64)
        .unwrap_or(f64::NAN);
    let pb = b
        .get("position")
        .and_then(Value::as_f64)
        .unwrap_or(f64::NAN);
    let d = pa - pb;
    if d != 0.0 && !d.is_nan() {
        return if d < 0.0 {
            Ordering::Less
        } else {
            Ordering::Greater
        };
    }
    str_of(a, "id")
        .unwrap_or("")
        .cmp(str_of(b, "id").unwrap_or(""))
}

// Colours: `textOn` of `colors.ts` over `contrastRatio` of `@openodeon/schema`.

fn relative_luminance(hex: &str) -> Option<f64> {
    let digits = hex.strip_prefix('#')?;
    if digits.len() != 6 || !digits.bytes().all(|b| b.is_ascii_hexdigit()) {
        return None;
    }
    let n = u32::from_str_radix(digits, 16).ok()?;
    let channel = |v: u32| {
        let c = v as f64 / 255.0;
        if c <= 0.03928 {
            c / 12.92
        } else {
            ((c + 0.055) / 1.055).powf(2.4)
        }
    };
    Some(0.2126 * channel(n >> 16) + 0.7152 * channel((n >> 8) & 0xff) + 0.0722 * channel(n & 0xff))
}

fn contrast(a: f64, b: f64) -> f64 {
    let (light, dark) = if a > b { (a, b) } else { (b, a) };
    (light + 0.05) / (dark + 0.05)
}

/// The text colour that reads best on `hex`: white or near-black. `None` when `hex` is not
/// `#rrggbb` (the TypeScript throws).
pub fn text_on(hex: &str) -> Option<&'static str> {
    let l = relative_luminance(hex)?;
    let white = 1.0;
    let ink = relative_luminance("#111111")?;
    Some(if contrast(l, white) >= contrast(l, ink) {
        "#ffffff"
    } else {
        "#111111"
    })
}

// Geometry

fn position_of(v: &Value) -> Position {
    let at = |i: usize| v.get(i).and_then(Value::as_f64).unwrap_or(f64::NAN);
    [at(0), at(1)]
}

/// Every position of a geometry's coordinates, at any depth.
fn positions(v: &Value, out: &mut Vec<Position>) {
    if let Some(a) = v.as_array() {
        if a.first().is_some_and(Value::is_number) {
            let p = position_of(v);
            if p[0].is_finite() && p[1].is_finite() {
                out.push(p);
            }
        } else {
            for x in a {
                positions(x, out);
            }
        }
    }
}

fn bounds_of(points: &[Position]) -> Option<Bounds> {
    let first = points.first()?;
    let mut b = Bounds {
        west: first[0],
        south: first[1],
        east: first[0],
        north: first[1],
    };
    for p in &points[1..] {
        b.west = b.west.min(p[0]);
        b.east = b.east.max(p[0]);
        b.south = b.south.min(p[1]);
        b.north = b.north.max(p[1]);
    }
    Some(b)
}

/// The point halfway along a line, measured in degrees as the map's planar arithmetic does.
fn line_middle(points: &[Position]) -> Option<Position> {
    let first = *points.first()?;
    let length: f64 = points
        .windows(2)
        .map(|w| (w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1]))
        .sum();
    if length == 0.0 {
        return Some(first);
    }
    let mut left = length / 2.0;
    for w in points.windows(2) {
        let d = (w[1][0] - w[0][0]).hypot(w[1][1] - w[0][1]);
        if d >= left && d > 0.0 {
            let t = left / d;
            return Some([
                round_coordinate(w[0][0] + (w[1][0] - w[0][0]) * t),
                round_coordinate(w[0][1] + (w[1][1] - w[0][1]) * t),
            ]);
        }
        left -= d;
    }
    points.last().copied()
}

fn ring_of(v: &Value) -> Option<Vec<Position>> {
    Some(v.as_array()?.iter().map(position_of).collect())
}

struct Target<'v> {
    entity: String,
    id: &'v str,
    name: Option<Cow<'v, str>>,
    icon: Icon,
}

fn place_target<'v>(place: &'v Value, tags: &HashMap<&str, &'v Value>) -> Target<'v> {
    let tag_icon = place
        .get("tagIds")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(Value::as_str)
        .find_map(|id| tags.get(id).and_then(|t| text_of(t, "iconId")));
    Target {
        entity: "place".into(),
        id: str_of(place, "id").unwrap_or(""),
        name: str_of(place, "name").map(Cow::Borrowed),
        icon: match tag_icon {
            Some(id) => Icon::media(id),
            None => Icon::sprite(place_map_icon(str_of(place, "kind"))),
        },
    }
}

/// Builds the collection; see the module docs.
pub fn map_features(input: &MapInput) -> Result<MapFeatures, Error> {
    let places: HashMap<&str, &Value> = input
        .places
        .iter()
        .filter_map(|p| Some((str_of(p, "id")?, *p)))
        .collect();
    let tags: HashMap<&str, &Value> = input
        .tags
        .iter()
        .filter_map(|t| Some((str_of(t, "id")?, *t)))
        .collect();

    let mut out = String::from(r#"{"type":"FeatureCollection","features":["#);
    let mut first = true;
    let mut push = |geometry: &str, coordinates: Option<&Value>, props: &Obj| {
        if !first {
            out.push(',');
        }
        first = false;
        out.push_str(r#"{"type":"Feature","geometry":{"type":"#);
        js::string(geometry, &mut out);
        if let Some(c) = coordinates {
            out.push_str(r#","coordinates":"#);
            js::value(c, &mut out);
        }
        out.push_str(r#"},"properties":"#);
        props.write(&mut out);
        out.push('}');
    };
    let mut list: Vec<MapItem> = Vec::new();
    let mut media: BTreeSet<String> = BTreeSet::new();
    let mut drawn: HashSet<&str> = HashSet::new();

    if let Some(map) = input.map {
        let map_id = map.get("id");
        let mut features: Vec<&Value> = input
            .features
            .iter()
            .copied()
            .filter(|f| f.get("mapId") == map_id)
            .collect();
        features.sort_by(|a, b| by_position_then_id(a, b));
        for f in features {
            let Some(geometry) = f.get("geometry") else {
                continue;
            };
            let kind = match str_of(geometry, "type") {
                Some("Point") => GeometryType::Point,
                Some("LineString") => GeometryType::LineString,
                Some("Polygon") => GeometryType::Polygon,
                _ => continue,
            };
            let target_ref = f.get("target").filter(|t| !matches!(t, Value::Null));
            let t: Option<Target> = match target_ref {
                None => None,
                Some(tr) => {
                    let entity = str_of(tr, "entity");
                    let id = str_of(tr, "id");
                    let found = if entity == Some("place") {
                        id.and_then(|id| places.get(id))
                            .map(|p| place_target(p, &tags))
                    } else {
                        entity
                            .and_then(|e| input.collections.get(e))
                            .and_then(|items| items.iter().find(|i| str_of(i, "id") == id))
                            .map(|item| Target {
                                entity: entity.unwrap_or_default().to_string(),
                                id: str_of(item, "id").unwrap_or(""),
                                name: Some(Cow::Owned(
                                    present_item(
                                        entity
                                            .and_then(|e| input.collection_schemas.get(e))
                                            .copied()
                                            .unwrap_or(&Value::Null),
                                        item,
                                    )
                                    .title,
                                )),
                                icon: Icon::sprite("pin"),
                            })
                    };
                    match found {
                        Some(t) => Some(t),
                        None => continue,
                    }
                }
            };
            if let Some(t) = &t
                && t.entity == "place"
            {
                drawn.insert(t.id);
            }

            let name = match &t {
                Some(t) => t.name.as_deref(),
                None => str_of(f, "name"),
            }
            .filter(|n| !n.is_empty());
            let id = str_of(f, "id").unwrap_or_default();
            let mut common = Obj::default();
            // A key whose value is `undefined` is left out by `JSON.stringify`.
            if let Some(v) = f.get("id") {
                common.set("id", v.clone());
            }
            common.set("layer", "icons");
            if let Some(v) = f.get("position") {
                common.set("position", v.clone());
            }
            common.set("minZoom", or(f, "minZoom", 0.into()));
            let color = text_of(f, "color").map(str::to_lowercase);
            if let Some(c) = &color {
                let on = text_on(c)
                    .ok_or_else(|| Error::InvalidInput(format!("feature {id}: color {c}")))?;
                common.set("color", c.as_str());
                common.set("onColor", on);
            }
            if let Some(t) = &t {
                common.set("targetEntity", t.entity.as_str());
                common.set("targetId", t.id);
            }
            if let Some(n) = name {
                common.set("name", n);
            }
            let label = if f.get("showLabel") != Some(&Value::Bool(false)) {
                name
            } else {
                None
            };
            let icon = if let Some(m) = text_of(f, "iconId") {
                Some(Icon::media(m))
            } else if let Some(i) = str_of(f, "icon").filter(|i| MAP_ICONS.contains(i)) {
                Some(Icon::sprite(i))
            } else if let Some(t) = &t {
                Some(t.icon.clone())
            } else if kind == GeometryType::Polygon {
                None
            } else {
                Some(Icon::sprite("pin"))
            };
            let size = or(f, "size", MAP_FEATURE_SIZE_DEFAULT.into());
            let with_icon = |props: &mut Obj| {
                if let Some(icon) = &icon {
                    props.set("icon", icon.name.as_str());
                    props.set("iconKind", icon.kind.as_str());
                    props.set("size", size.clone());
                }
                if let Some(l) = label {
                    props.set("label", l);
                }
            };
            let opacity = or(f, "opacity", MAP_FEATURE_OPACITY_DEFAULT.into());
            let coordinates = geometry.get("coordinates");
            let mut points = Vec::new();
            if let Some(c) = coordinates {
                positions(c, &mut points);
            }

            let (layer, center) = match kind {
                GeometryType::Point => {
                    let mut props = common.clone();
                    with_icon(&mut props);
                    push("Point", coordinates, &props);
                    (Layer::Icons, points.first().copied())
                }
                GeometryType::LineString => {
                    let mut props = common.clone();
                    props.set("layer", "paths");
                    props.set("opacity", opacity);
                    if let Some(l) = label {
                        props.set("label", l);
                    }
                    push("LineString", coordinates, &props);
                    (Layer::Paths, line_middle(&points))
                }
                GeometryType::Polygon => {
                    let raised = f
                        .get("height")
                        .and_then(Value::as_f64)
                        .is_some_and(|h| h > 0.0);
                    let layer = if raised {
                        Layer::RaisedAreas
                    } else {
                        Layer::Areas
                    };
                    let mut props = common.clone();
                    props.set("layer", layer.as_str());
                    props.set("opacity", opacity);
                    if raised {
                        props.set("height", or(f, "height", Value::Null));
                        props.set("base", or(f, "base", 0.into()));
                    }
                    push("Polygon", coordinates, &props);
                    let ring = coordinates.and_then(|c| c.get(0)).and_then(ring_of);
                    let point = ring.as_deref().and_then(ring_label_point);
                    if icon.is_some() || label.is_some() {
                        let point = point.ok_or_else(|| {
                            Error::InvalidInput(format!("feature {id}: a polygon without a ring"))
                        })?;
                        let mut props = common.clone();
                        with_icon(&mut props);
                        let at = Value::Array(point.iter().map(|&x| Value::from(x)).collect());
                        push("Point", Some(&at), &props);
                    }
                    (layer, point)
                }
            };
            if let Some(m) = icon.as_ref().and_then(Icon::media_id) {
                media.insert(m.to_string());
            }
            list.push(MapItem {
                id: id.to_string(),
                name: name.map(str::to_string),
                label: label.map(str::to_string),
                target_entity: t.as_ref().map(|t| t.entity.clone()),
                target_id: t.as_ref().map(|t| t.id.to_string()),
                size: icon
                    .as_ref()
                    .filter(|_| kind != GeometryType::LineString)
                    .and_then(|_| size.as_str().map(str::to_string)),
                icon: icon.filter(|_| kind != GeometryType::LineString),
                color,
                layer,
                geometry: kind,
                position: f.get("position").and_then(Value::as_f64).unwrap_or(0.0),
                min_zoom: f.get("minZoom").and_then(Value::as_f64).unwrap_or(0.0),
                center,
                bounds: bounds_of(&points),
            });
        }
    }

    let map_place = input.map.and_then(|m| str_of(m, "placeId"));
    let mut loose: Vec<&Value> = input
        .places
        .iter()
        .copied()
        .filter(|p| {
            let id = str_of(p, "id");
            !id.is_some_and(|id| drawn.contains(id)) && id != map_place
        })
        .collect();
    loose.sort_by(|a, b| by_position_then_id(a, b));
    for place in loose {
        let (Some(lat), Some(lon)) = (
            place.get("latitude").and_then(Value::as_f64),
            place.get("longitude").and_then(Value::as_f64),
        ) else {
            continue;
        };
        let at = [round_coordinate(lon), round_coordinate(lat)];
        let t = place_target(place, &tags);
        let id = format!("place:{}", t.id);
        let mut props = Obj::default();
        props.set("id", id.as_str());
        props.set("layer", "icons");
        if let Some(p) = place.get("position") {
            props.set("position", p.clone());
        }
        props.set("minZoom", 0);
        props.set("targetEntity", "place");
        props.set("targetId", t.id);
        props.set("icon", t.icon.name.as_str());
        props.set("iconKind", t.icon.kind.as_str());
        props.set("size", MAP_FEATURE_SIZE_DEFAULT);
        let name = t.name.as_deref().filter(|n| !n.is_empty());
        if let Some(n) = name {
            props.set("name", n);
            props.set("label", n);
        }
        let coordinates = Value::Array(at.iter().map(|&x| Value::from(x)).collect());
        push("Point", Some(&coordinates), &props);
        if let Some(m) = t.icon.media_id() {
            media.insert(m.to_string());
        }
        list.push(MapItem {
            id,
            name: name.map(str::to_string),
            label: name.map(str::to_string),
            target_entity: Some("place".into()),
            target_id: Some(t.id.to_string()),
            icon: Some(t.icon),
            size: Some(MAP_FEATURE_SIZE_DEFAULT.into()),
            color: None,
            layer: Layer::Icons,
            geometry: GeometryType::Point,
            position: place.get("position").and_then(Value::as_f64).unwrap_or(0.0),
            min_zoom: 0.0,
            center: Some(at),
            bounds: bounds_of(&[at]),
        });
    }
    drop(push);
    out.push_str("]}");

    Ok(MapFeatures {
        collection: out,
        items: list,
        media_icons: media.into_iter().collect(),
    })
}

/// `mapMediaIcons` of a collection as JSON: the media ids of its `iconKind: "media"` features,
/// sorted and without repeats.
pub fn media_icons(collection: &Value) -> Vec<String> {
    let mut ids = BTreeSet::new();
    for f in collection
        .get("features")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
    {
        let Some(p) = f.get("properties") else {
            continue;
        };
        if str_of(p, "iconKind") == Some("media")
            && let Some(id) = str_of(p, "icon").and_then(|i| i.strip_prefix(MEDIA_ICON_PREFIX))
        {
            ids.insert(id.to_string());
        }
    }
    ids.into_iter().collect()
}

/// `mapMaxBounds(map)`: the camera's limit, from the map's `bounds`; `None` without bounds (or
/// with one of its four numbers missing).
pub fn max_bounds(map: &Value) -> Option<Bounds> {
    let b = map.get("bounds")?;
    let n = |k: &str| b.get(k).and_then(Value::as_f64);
    Some(Bounds {
        west: n("west")?,
        south: n("south")?,
        east: n("east")?,
        north: n("north")?,
    })
}

/// The layer ids of the style's feature layers (`MAP_FEATURE_LAYER_IDS`) that depend on the
/// selected feature, in the order `mapSelectionFilters` lists them.
pub const SELECTION_LAYER_IDS: &[&str] = &[
    "feature-selected-area",
    "feature-selected-path",
    "feature-icons",
    "feature-media-icons",
    "feature-selected-icon",
];

/// `mapSelectionFilters(selectedId)`: the filter of each layer that depends on the selection,
/// for the feature whose `id` property is `selected` (`None`: nothing selected). A client sets
/// each with `setFilter`; MapLibre Native has no feature state, so selection is a filter on every
/// surface.
pub fn selection_filters(selected: Option<&str>) -> Vec<(&'static str, Value)> {
    use serde_json::json;
    let id = selected.unwrap_or("");
    let shown = |filters: Vec<Value>| {
        let mut all = vec![json!("all")];
        all.extend(filters);
        all.push(json!([">=", ["zoom"], ["get", "minZoom"]]));
        Value::Array(all)
    };
    let in_layer = |layer: &str| json!(["==", ["get", "layer"], layer]);
    let not_selected = json!(["!=", ["get", "id"], id]);
    let selected = json!(["==", ["get", "id"], id]);
    vec![
        (
            SELECTION_LAYER_IDS[0],
            shown(vec![
                selected.clone(),
                json!(["==", ["geometry-type"], "Polygon"]),
            ]),
        ),
        (
            SELECTION_LAYER_IDS[1],
            shown(vec![selected.clone(), in_layer("paths")]),
        ),
        (
            SELECTION_LAYER_IDS[2],
            shown(vec![
                in_layer("icons"),
                json!(["!=", ["get", "iconKind"], "media"]),
                not_selected.clone(),
            ]),
        ),
        (
            SELECTION_LAYER_IDS[3],
            shown(vec![
                in_layer("icons"),
                json!(["==", ["get", "iconKind"], "media"]),
                not_selected,
            ]),
        ),
        (
            SELECTION_LAYER_IDS[4],
            shown(vec![
                in_layer("icons"),
                json!(["==", ["geometry-type"], "Point"]),
                selected,
            ]),
        ),
    ]
}

/// One filter as JSON, written as `JSON.stringify` writes it.
pub fn filter_json(filter: &Value) -> String {
    let mut s = String::new();
    js::value(filter, &mut s);
    s
}

/// The filters of [`selection_filters`] as one JSON object, by layer id, in that order.
pub fn selection_filters_json(selected: Option<&str>) -> String {
    let mut o = Obj::default();
    for (layer, filter) in selection_filters(selected) {
        o.set(layer, filter);
    }
    let mut s = String::new();
    o.write(&mut s);
    s
}
