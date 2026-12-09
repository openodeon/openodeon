//! The map for Swift and Kotlin: the `features` source a MapLibre style reads, what
//! the sheet and the camera need of each feature, selection, the camera's limit, and the `app`
//! style's URLs online and offline. Ported from `@openodeon/map-style` and held to
//! `packages/schema/vectors/map.json`, so both apps draw exactly what the website draws.
//!
//! Most apps read a map through `Store::map_data` (in `store.rs`), which calls `map_features` on
//! the stored feeds; the free functions here serve the same logic for items the app holds itself.

use openodeon_core::map::{self, app_style};

use crate::Result;

/// `[longitude, latitude]` in WGS 84, as GeoJSON orders them.
#[derive(Debug, Clone, Copy, PartialEq, uniffi::Record)]
pub struct MapLngLat {
    pub longitude: f64,
    pub latitude: f64,
}

impl From<map::Position> for MapLngLat {
    fn from(p: map::Position) -> Self {
        MapLngLat {
            longitude: p[0],
            latitude: p[1],
        }
    }
}

/// A box in degrees: MapLibre's `LatLngBounds` (south-west, north-east).
#[derive(Debug, Clone, Copy, PartialEq, uniffi::Record)]
pub struct MapLngLatBounds {
    pub west: f64,
    pub south: f64,
    pub east: f64,
    pub north: f64,
}

impl From<map::Bounds> for MapLngLatBounds {
    fn from(b: map::Bounds) -> Self {
        MapLngLatBounds {
            west: b.west,
            south: b.south,
            east: b.east,
            north: b.north,
        }
    }
}

/// Where a map opens when no feature is selected: fit `bounds`
/// into the map's view with `padding` points on each side, no closer than `max_zoom`, with the
/// camera turned by `bearing` and tilted by `pitch` (degrees), then zoom out until the four
/// corners of `bounds` are on screen under the tilt, and never further out than the zoom at which
/// the map's `max_bounds` covers the view. A selected feature (`?feature=`) is framed instead.
#[derive(Debug, Clone, Copy, PartialEq, uniffi::Record)]
pub struct MapOpeningView {
    pub bounds: MapLngLatBounds,
    pub padding: f64,
    pub max_zoom: f64,
    pub bearing: f64,
    pub pitch: f64,
}

impl From<map::OpeningView> for MapOpeningView {
    fn from(v: map::OpeningView) -> Self {
        MapOpeningView {
            bounds: v.bounds.into(),
            padding: v.padding,
            max_zoom: v.max_zoom,
            bearing: v.bearing,
            pitch: v.pitch,
        }
    }
}

/// How a feature's icon is drawn.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum MapIconKind {
    /// A built-in icon of the bundled SDF sprite (`icon` is its image name, a `MapIcon`), tinted
    /// with the theme's colours.
    Sprite,
    /// An uploaded icon: `icon` is `media:<mediaId>`, an image the app adds to the style (64 × 64
    /// at pixel ratio 2, from the media variant `w128-h128-cover.png`).
    Media,
}

/// The layer a feature's shape is drawn in, bottom to top.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum MapLayer {
    Areas,
    RaisedAreas,
    Paths,
    Icons,
}

/// A feature's shape.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum MapShape {
    Point,
    Line,
    Area,
}

/// What the sheet, search and the camera need of one drawn feature. An area and its icon are one
/// item, as they are one feature to select.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct MapFeatureSummary {
    /// The `id` property: the map feature's id, or `place:<placeId>` for a place drawn without a
    /// feature. Select it with `map_selection_filters(id)`; it is `?feature=` in a map link.
    pub id: String,
    /// The name of what the feature stands for (its target's, or its own for scenery), also when
    /// the map does not draw it. Nil for unnamed scenery.
    pub name: Option<String>,
    /// The name the map draws, when it draws one (`showLabel` is not false).
    pub label: Option<String>,
    /// `place` or `collection:<key>`: open this item's detail. Nil for scenery.
    pub target_entity: Option<String>,
    pub target_id: Option<String>,
    /// The image name of the icon drawn: a `MapIcon` (`stage`), or `media:<mediaId>`. Nil for a
    /// path, and for an area without icon.
    pub icon: Option<String>,
    pub icon_kind: Option<MapIconKind>,
    /// The media id of an uploaded icon, for a list row's picture.
    pub icon_media_id: Option<String>,
    /// The icon's size: `s`, `m` or `l`.
    pub size: Option<String>,
    /// The feature's own colour, `#rrggbb` lowercase; nil draws the theme's primary.
    pub color: Option<String>,
    pub layer: MapLayer,
    pub shape: MapShape,
    /// Draw order and collision priority: lower first, and wins.
    pub position: f64,
    /// Hidden below this zoom.
    pub min_zoom: f64,
    /// Where to fly to: the point, an area's icon point, the middle of a path along its length.
    /// Nil only for a shape without coordinates.
    pub center: Option<MapLngLat>,
    /// The shape's bounding box, to fit the camera to an area or a path. Nil as `center`.
    pub bounds: Option<MapLngLatBounds>,
}

impl From<map::MapItem> for MapFeatureSummary {
    fn from(i: map::MapItem) -> Self {
        MapFeatureSummary {
            icon_media_id: i
                .icon
                .as_ref()
                .and_then(|icon| icon.media_id())
                .map(str::to_string),
            icon_kind: i.icon.as_ref().map(|icon| match icon.kind {
                map::IconKind::Sprite => MapIconKind::Sprite,
                map::IconKind::Media => MapIconKind::Media,
            }),
            icon: i.icon.map(|icon| icon.name),
            id: i.id,
            name: i.name,
            label: i.label,
            target_entity: i.target_entity,
            target_id: i.target_id,
            size: i.size,
            color: i.color,
            layer: match i.layer {
                map::Layer::Areas => MapLayer::Areas,
                map::Layer::RaisedAreas => MapLayer::RaisedAreas,
                map::Layer::Paths => MapLayer::Paths,
                map::Layer::Icons => MapLayer::Icons,
            },
            shape: match i.geometry {
                map::GeometryType::Point => MapShape::Point,
                map::GeometryType::LineString => MapShape::Line,
                map::GeometryType::Polygon => MapShape::Area,
            },
            position: i.position,
            min_zoom: i.min_zoom,
            center: i.center.map(Into::into),
            bounds: i.bounds.map(Into::into),
        }
    }
}

/// The `features` source of a map style, and its items.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct MapFeatures {
    /// The GeoJSON `FeatureCollection` to set as the data of the style's `features` source
    /// (iOS: `MLNShapeSource`'s shape from `MLNShape(data:encoding:)`; Android:
    /// `GeoJsonSource.setGeoJson(String)`). Byte for byte what the website computes.
    pub collection: String,
    /// One per drawn feature, in draw order.
    pub items: Vec<MapFeatureSummary>,
    /// The media ids of the uploaded icons the collection draws, sorted: add each as an image
    /// named `map_media_icon_name(id)` before (or as soon as) the source is set.
    pub media_icons: Vec<String>,
}

impl From<map::MapFeatures> for MapFeatures {
    fn from(f: map::MapFeatures) -> Self {
        MapFeatures {
            collection: f.collection,
            items: f.items.into_iter().map(Into::into).collect(),
            media_icons: f.media_icons,
        }
    }
}

/// The filter of one style layer, for MapLibre's `setFilter`.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MapLayerFilter {
    /// The style layer's id (`feature-icons`, ...).
    pub layer_id: String,
    /// The filter expression as JSON (iOS: `NSPredicate(mglJSONObject:)`; Android:
    /// `Expression.Converter.convert(String)`).
    pub filter: String,
}

/// Where an app's map files are, to rewrite an `app` style's `odeon://` URLs (CONTRACT.md, "The
/// map").
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MapStyleLocations {
    /// The URL of the app's bundled copy of `packages/map-style/assets/` (`sprite/`, `glyphs/`),
    /// e.g. `file:///…/MapAssets` or `asset://map`: replaces `odeon://map/`.
    pub assets: String,
    /// The API's base URL, everything before `/v1/`.
    pub api_base: String,
    /// The `file://` URL of the directory the app keeps map files in (it holds `map-tiles/` and
    /// `media/`); nil to draw from the API.
    pub files: Option<String>,
}

impl From<MapStyleLocations> for app_style::Locations {
    fn from(l: MapStyleLocations) -> Self {
        app_style::Locations {
            assets: l.assets,
            api_base: l.api_base,
            files: l.files,
        }
    }
}

/// A file a map draws from: a tile file or an overlay image.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct MapFile {
    /// Its path below the map files directory (`map-tiles/<org>/<name>.pmtiles`,
    /// `media/<org>/<media>/<signature>/<variant>`).
    pub path: String,
    /// Where to download it from.
    pub url: String,
}

impl From<app_style::StyleFile> for MapFile {
    fn from(f: app_style::StyleFile) -> Self {
        MapFile {
            path: f.path,
            url: f.url,
        }
    }
}

/// The `features` source of a map and its items, from feed items. `input` is JSON
/// `{ map?, features?, places?, tags?, collections?, collectionSchemas? }`: the `maps` item drawn
/// (nil: places alone), `map-features` items, `places` items, `tags` items, items of custom
/// collections by feed name (`collection:<key>`), and those collections' `jsonSchema` (from the
/// `collections` feed) by the same name, which names their items (`present_collection_item`). Throws for a feature whose `color` is not `#rrggbb` or a polygon
/// without a ring, which the schema refuses.
#[uniffi::export]
pub fn map_features(input: String) -> Result<MapFeatures> {
    let input = openodeon_core::json::parse(&input)?;
    Ok(map::map_features(&map::MapInput::from_json(&input))?.into())
}

/// `map_features(input).collection` alone.
#[uniffi::export]
pub fn map_feature_collection(input: String) -> Result<String> {
    Ok(openodeon_core::json::map_feature_collection(&input)?)
}

/// The media ids of the uploaded icons a `features` collection (JSON) draws, sorted.
#[uniffi::export]
pub fn map_media_icons(collection: String) -> Result<Vec<String>> {
    Ok(openodeon_core::json::map_media_icons(&collection)?)
}

/// The image name an uploaded icon is added to the style under: `media:<mediaId>`.
#[uniffi::export]
pub fn map_media_icon_name(media_id: String) -> String {
    format!("{}{media_id}", map::MEDIA_ICON_PREFIX)
}

/// Where an area's icon and label sit: `ring` is its closed ring (the last point repeats the
/// first). Nil for fewer than two points.
#[uniffi::export]
pub fn ring_label_point(ring: Vec<MapLngLat>) -> Option<MapLngLat> {
    let ring: Vec<map::Position> = ring.iter().map(|p| [p.longitude, p.latitude]).collect();
    map::ring_label_point(&ring).map(Into::into)
}

/// The filters that select the feature whose `id` is `selected_id` (nil: none), for every layer
/// that depends on the selection. Set each with `setFilter` whenever the selection changes; the
/// selected feature's icon is drawn larger and on top, and its area or path outlined.
#[uniffi::export]
pub fn map_selection_filters(selected_id: Option<String>) -> Vec<MapLayerFilter> {
    map::selection_filters(selected_id.as_deref())
        .into_iter()
        .map(|(layer, filter)| MapLayerFilter {
            layer_id: layer.to_string(),
            filter: map::filter_json(&filter),
        })
        .collect()
}

/// The camera's limit: keep the camera's centre inside the map's bounds
/// (`max_bounds`; Android's `setLatLngBoundsForCameraTarget`, on iOS the delegate's
/// `shouldChangeFrom`) and its zoom at or above this, the zoom at which the whole of the bounds
/// fits a view of `width` × `height` points. Recompute it when the view's size changes.
#[uniffi::export]
pub fn map_min_zoom(bounds: MapLngLatBounds, width: f64, height: f64) -> f64 {
    map::min_zoom(
        map::Bounds {
            west: bounds.west,
            south: bounds.south,
            east: bounds.east,
            north: bounds.north,
        },
        width,
        height,
    )
}

/// The camera's limit of a map: its `bounds`, from a `maps` item (JSON). Nil without bounds.
#[uniffi::export]
pub fn map_max_bounds(map: String) -> Result<Option<MapLngLatBounds>> {
    let map = openodeon_core::json::parse(&map)?;
    Ok(map::max_bounds(&map).map(Into::into))
}

/// An `app` style (JSON, as `/v1/map-styles/<name>` serves it) with its `odeon://` URLs
/// rewritten for MapLibre: `odeon://map/` to `at.assets`; tile files and overlay images to the API
/// without `at.files`, to `at.files` with it. Use it with `files` only once every file of
/// `map_app_style_files` is downloaded (`Store::map_style_json` decides that for you).
#[uniffi::export]
pub fn map_app_style(style: String, at: MapStyleLocations) -> Result<String> {
    Ok(openodeon_core::json::map_app_style(
        &style,
        &at.assets,
        &at.api_base,
        at.files.as_deref(),
    )?)
}

/// The `app` style of places drawn without a map (`MapData.style` is nil): the theme's
/// background and the feature layers, from `theme_colors` (`AppTheme.colors` as JSON; a missing
/// or malformed token takes the light preset's). Its sprite and glyphs are `odeon://map/` URLs:
/// draw it through `map_app_style(style, at)`.
#[uniffi::export]
pub fn map_places_style(theme_colors: String) -> Result<String> {
    let colors = openodeon_core::json::parse(&theme_colors)?;
    Ok(openodeon_core::json::to_string(
        &map::places_style::app_places_style(&colors),
    ))
}

/// The files an `app` style needs offline (tile files and overlay images; the sprite and glyphs
/// are bundled), sorted by path, with their URLs on `api_base`.
#[uniffi::export]
pub fn map_app_style_files(style: String, api_base: String) -> Result<Vec<MapFile>> {
    let style = openodeon_core::json::parse(&style)?;
    Ok(app_style::files(&style, &api_base)
        .into_iter()
        .map(Into::into)
        .collect())
}

#[cfg(test)]
mod tests {
    use serde_json::Value;

    use super::*;

    #[test]
    fn summaries_type_the_items_of_the_first_collection_vector() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../packages/schema/vectors/map.json"
        );
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let items = map_features(doc["collections"][0]["input"].to_string())
            .unwrap()
            .items;
        let named = |name: &str| {
            items
                .iter()
                .find(|i| i.name.as_deref() == Some(name))
                .unwrap()
        };

        let path = named("River walk");
        assert_eq!(path.shape, MapShape::Line);
        assert_eq!(path.layer, MapLayer::Paths);
        assert_eq!(path.icon, None);
        assert_eq!(path.min_zoom, 15.0);
        assert_eq!(path.color.as_deref(), Some("#3a7ca5"));

        let stage = named("Main stage");
        assert_eq!(stage.shape, MapShape::Area);
        assert_eq!(stage.layer, MapLayer::RaisedAreas);
        assert_eq!(stage.target_entity.as_deref(), Some("place"));
        assert_eq!(stage.icon.as_deref(), Some("stage"));
        assert_eq!(stage.icon_kind, Some(MapIconKind::Sprite));
        assert_eq!(
            stage.center,
            Some(MapLngLat {
                longitude: 4.8327,
                latitude: 45.7579
            })
        );
        assert_eq!(
            stage.bounds,
            Some(MapLngLatBounds {
                west: 4.8323,
                south: 45.7575,
                east: 4.8331,
                north: 45.7583
            })
        );
        assert_eq!(map_media_icon_name("x".into()), "media:x");
    }
}
