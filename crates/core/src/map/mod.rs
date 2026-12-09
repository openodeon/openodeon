//! The map's client-side logic, ported from `@openodeon/map-style` so the apps share
//! one implementation: the `features` source from feed items ([`map_features`]), the label
//! point of an area ([`ring_label_point`]), the selection filters ([`selection_filters`]), the
//! camera's limit ([`max_bounds`]), where the map opens ([`view`]), the `app` style's
//! placeholder URLs ([`app_style`]) and the style of places drawn without a map
//! ([`places_style`]).
//!
//! `packages/schema/vectors/map.json` fixes the results; `tests/vectors.rs` runs its
//! `collections`, `labelPoints`, `selection` and `appStyles` cases, and the `styles` case without a
//! map. A map's style is built by the
//! server and has no port; the style without a map has, since no server names one.
//!
//! Numbers are written as JavaScript writes them ([`js`]), which only holds if they were read
//! exactly: a binding that calls these functions enables serde_json's `float_roundtrip` (the
//! UniFFI and node ones do; the wasm one exports none of them).

pub mod app_style;
mod features;
pub mod js;
mod label_point;
pub mod places_style;
pub mod view;

pub use features::{
    Bounds, GeometryType, Icon, IconKind, Layer, MAP_FEATURE_OPACITY_DEFAULT,
    MAP_FEATURE_SIZE_DEFAULT, MAP_ICONS, MEDIA_ICON_PREFIX, MapFeatures, MapInput, MapItem,
    SELECTION_LAYER_IDS, filter_json, map_features, max_bounds, media_icons, place_map_icon,
    selection_filters, selection_filters_json, text_on,
};
pub use label_point::{Position, ring_label_point, round_coordinate};
pub use view::{
    OpeningView, clamp_center, feature_bounds, items_bounds, min_zoom, opening_view,
    opening_view_json,
};
