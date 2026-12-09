//! The map on the phone: what a map screen draws, from the stored feeds, and the files
//! a map needs offline.
//!
//! `maps` and `map-features` are feeds like any other. [`Store::map_data`] reads them with
//! `places`, `tags`, the custom collections features target and their definitions
//! (`collections`), and runs the core's `map_features` over them.
//!
//! "The style, the tile file, the glyphs and the overlay images are files of the offline store:
//! fetched after the first sync, kept by name, replaced when the feed names another." The glyphs
//! and sprite are the app's own (`odeon://map/`, CONTRACT.md), so the store keeps the rest:
//!
//! - `map_styles`: each `app` style a stored `maps` item names (`styles.app`), as downloaded from
//!   `/v1/map-styles/<name>` and checked against its name (the sha256 of its bytes).
//! - `map_files`: the tile files and overlay images the app has written under its file directory,
//!   by path (`map-tiles/<org>/<name>.pmtiles`, `media/<org>/<media>/<signature>/<variant>`).
//!
//! The app does the networking and the file writes. [`Store::map_files`] says what to fetch and
//! what to delete; [`Store::record_map_file`] and [`Store::forget_map_files`] tell the store what
//! the app did; [`Store::map_style_json`] gives a style ready for MapLibre, drawn from the files
//! once all are there.

use std::collections::{BTreeMap, BTreeSet, HashSet};

use openodeon_core::map::{self, Bounds, MapFeatures, MapInput, app_style};
use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;
use sha2::{Digest, Sha256};

use crate::feeds::hex;
use crate::{Error, Result, Store, lock};

/// The feed of maps.
pub const MAPS: &str = "maps";
/// The feed of map features.
pub const MAP_FEATURES: &str = "map-features";
/// The feed of the event's custom collections, whose `jsonSchema` names their items.
pub const COLLECTIONS: &str = "collections";

/// What a map screen draws.
#[derive(Debug, Clone, PartialEq)]
pub struct MapData {
    /// The `maps` item drawn, as JSON; `None` when there is none (no public map, or not the one
    /// asked for): the places alone, on the theme's background.
    pub map: Option<String>,
    /// Its id.
    pub map_id: Option<String>,
    /// Its `styles.app`, the name of the style to draw it with.
    pub style: Option<String>,
    /// `mapMaxBounds`: the camera's limit.
    pub max_bounds: Option<Bounds>,
    /// `mapOpeningView`: where the map opens when no feature is selected; `None`: the style's
    /// camera.
    pub opening: Option<map::OpeningView>,
    /// The `features` source and its items.
    pub features: MapFeatures,
}

/// What the app does next for the maps' files.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MapFilesPlan {
    /// Styles the stored maps name and the store lacks: fetch `/v1/map-styles/<name>`, then
    /// [`Store::put_map_style`].
    pub styles: Vec<String>,
    /// Files the stored styles name that the app has not recorded: download each `url` to
    /// `<files>/<path>`, then [`Store::record_map_file`].
    pub download: Vec<app_style::StyleFile>,
    /// Recorded files no stored map needs any more: delete `<files>/<path>`, then
    /// [`Store::forget_map_files`]. Empty while `styles` is not, since a style not yet fetched
    /// may name them.
    pub stale: Vec<String>,
}

/// A style ready for MapLibre.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MapStyleJson {
    /// The style with its `odeon://` URLs rewritten.
    pub json: String,
    /// Drawn from the offline store's files (all of them are there), else from the API.
    pub offline: bool,
}

/// The stored `maps` items of every locale. Through `feeds` (a row per locale and feed; every
/// stored item's feed has one), so each locale's lookup uses the items' (locale, collection, id)
/// index instead of scanning every item. CROSS JOIN keeps that order: without statistics SQLite
/// would scan `items`.
const MAPS_ITEMS: &str = "SELECT i.data FROM feeds f
     CROSS JOIN items i ON i.locale = f.locale AND i.collection = f.collection
     WHERE f.collection = ?1 AND i.data IS NOT NULL";

/// `styles.app` of each live `maps` item of every locale.
fn wanted_styles(conn: &Connection) -> Result<BTreeSet<String>> {
    let mut stmt = conn.prepare(MAPS_ITEMS)?;
    let rows = stmt.query_map([MAPS], |r| r.get::<_, String>(0))?;
    let mut names = BTreeSet::new();
    for row in rows {
        let item: Value = serde_json::from_str(&row?).unwrap_or(Value::Null);
        if let Some(name) = item.pointer("/styles/app").and_then(Value::as_str) {
            names.insert(name.to_string());
        }
    }
    Ok(names)
}

fn stored_style(conn: &Connection, name: &str) -> Result<Option<Value>> {
    let data: Option<Vec<u8>> = conn
        .query_row("SELECT data FROM map_styles WHERE name = ?1", [name], |r| {
            r.get(0)
        })
        .optional()?;
    Ok(data.and_then(|d| serde_json::from_slice(&d).ok()))
}

fn recorded_files(conn: &Connection) -> Result<BTreeSet<String>> {
    let mut stmt = conn.prepare("SELECT path FROM map_files")?;
    let rows = stmt.query_map([], |r| r.get::<_, String>(0))?;
    Ok(rows.collect::<rusqlite::Result<_>>()?)
}

/// Remove the styles no stored map names, but `keep`.
fn prune_styles(conn: &Connection, keep: Option<&str>) -> Result<()> {
    let wanted = wanted_styles(conn)?;
    let mut stmt = conn.prepare("SELECT name FROM map_styles")?;
    let names: Vec<String> = stmt
        .query_map([], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    for name in names {
        if !wanted.contains(&name) && Some(name.as_str()) != keep {
            conn.execute("DELETE FROM map_styles WHERE name = ?1", [&name])?;
        }
    }
    Ok(())
}

fn by_position_then_id(a: &Value, b: &Value) -> std::cmp::Ordering {
    let p = |v: &Value| v.get("position").and_then(Value::as_f64).unwrap_or(0.0);
    let id = |v: &Value| {
        v.get("id")
            .and_then(Value::as_str)
            .unwrap_or("")
            .to_string()
    };
    p(a).total_cmp(&p(b)).then_with(|| id(a).cmp(&id(b)))
}

impl Store {
    /// The live items of a feed, cloned (each read takes and releases one handle's lock, so no
    /// two are held at once).
    pub(crate) fn live_items(&self, locale: &str, collection: &str) -> Result<Vec<Value>> {
        let h = self.handle(locale, collection)?;
        let coll = h.read().unwrap_or_else(|e| e.into_inner());
        Ok(coll.state().items.values().cloned().collect())
    }

    /// The custom collection feeds (`collection:<key>`) the stored `map-features` of `locale`
    /// target, sorted, and `collections` after them when there is any: an app syncs them with the
    /// map's feeds, since `map_data` draws a feature only once its target item is stored, and
    /// names it from its collection's schema.
    pub fn map_target_feeds(&self, locale: &str) -> Result<Vec<String>> {
        let feeds: BTreeSet<String> = self
            .live_items(locale, MAP_FEATURES)?
            .iter()
            .filter_map(|f| f.pointer("/target/entity").and_then(Value::as_str))
            .filter(|e| e.starts_with("collection:") && e.len() > "collection:".len())
            .map(str::to_string)
            .collect();
        let mut feeds: Vec<String> = feeds.into_iter().collect();
        if !feeds.is_empty() {
            feeds.push(COLLECTIONS.to_string());
        }
        Ok(feeds)
    }

    /// What a map screen draws, from the stored feeds of `locale`: the map `map_id`, or without
    /// one the edition's map (the first `maps` item by `position`, then id; the feed holds only
    /// public maps), its features, and the places with coordinates no feature targets. `places`
    /// is a JSON array of the places to draw (a `places@1` block's query results); `None` draws
    /// every stored place. Features of other maps, and those whose target is not stored, are
    /// left out, as `mapFeatureCollection` leaves them out.
    pub fn map_data(
        &self,
        locale: &str,
        map_id: Option<&str>,
        places: Option<&str>,
    ) -> Result<MapData> {
        let maps = self.live_items(locale, MAPS)?;
        let map = match map_id {
            Some(id) => maps
                .into_iter()
                .find(|m| m.get("id").and_then(Value::as_str) == Some(id)),
            None => maps.into_iter().min_by(by_position_then_id),
        };
        let id = map
            .as_ref()
            .and_then(|m| m.get("id").and_then(Value::as_str));
        let features: Vec<Value> = match id {
            Some(id) => self
                .live_items(locale, MAP_FEATURES)?
                .into_iter()
                .filter(|f| f.get("mapId").and_then(Value::as_str) == Some(id))
                .collect(),
            None => Vec::new(),
        };
        let places: Vec<Value> = match places {
            Some(json) => match openodeon_core::json::parse(json)? {
                Value::Array(a) => a,
                _ => {
                    return Err(Error::InvalidInput("places must be a JSON array".into()));
                }
            },
            None => self.live_items(locale, "places")?,
        };
        let tags = self.live_items(locale, "tags")?;
        let mut targets: BTreeMap<String, HashSet<String>> = BTreeMap::new();
        for f in &features {
            let entity = f.pointer("/target/entity").and_then(Value::as_str);
            let target = f.pointer("/target/id").and_then(Value::as_str);
            if let (Some(e), Some(t)) = (entity, target)
                && e.starts_with("collection:")
            {
                targets.entry(e.into()).or_default().insert(t.into());
            }
        }
        let mut collections: BTreeMap<String, Vec<Value>> = BTreeMap::new();
        let schemas: BTreeMap<String, Value> = if targets.is_empty() {
            BTreeMap::new()
        } else {
            self.live_items(locale, COLLECTIONS)?
                .into_iter()
                .filter_map(|c| {
                    let key = c.get("key").and_then(Value::as_str)?;
                    Some((format!("collection:{key}"), c.get("jsonSchema")?.clone()))
                })
                .collect()
        };
        for (entity, ids) in &targets {
            let h = self.handle(locale, entity)?;
            let coll = h.read().unwrap_or_else(|e| e.into_inner());
            let items = ids
                .iter()
                .filter_map(|i| coll.state().items.get(i).cloned())
                .collect();
            collections.insert(entity.clone(), items);
        }

        let input = MapInput {
            map: map.as_ref(),
            features: features.iter().collect(),
            places: places.iter().collect(),
            tags: tags.iter().collect(),
            collections: collections
                .iter()
                .map(|(k, v)| (k.as_str(), v.iter().collect()))
                .collect(),
            collection_schemas: schemas.iter().map(|(k, v)| (k.as_str(), v)).collect(),
        };
        let drawn = map::map_features(&input)?;
        let opening = map::opening_view(map.as_ref(), map::items_bounds(&drawn.items));
        Ok(MapData {
            map_id: id.map(str::to_string),
            style: map
                .as_ref()
                .and_then(|m| m.pointer("/styles/app"))
                .and_then(Value::as_str)
                .map(str::to_string),
            max_bounds: map.as_ref().and_then(map::max_bounds),
            opening,
            map: map.as_ref().map(openodeon_core::json::to_string),
            features: drawn,
        })
    }

    /// Store a downloaded style named `name`. Fails with [`Error::Rejected`] when the bytes do
    /// not hash to `name` or are not a JSON object. Styles no stored map names any more are
    /// removed at the same time: a new name in the feed replaces the old style.
    pub fn put_map_style(&self, name: &str, data: &[u8]) -> Result<()> {
        let got = hex(&Sha256::digest(data));
        if !got.eq_ignore_ascii_case(name) {
            return Err(Error::Rejected(format!(
                "style bytes hash to {got}, not {name}"
            )));
        }
        let doc: Value = serde_json::from_slice(data)
            .map_err(|e| Error::Rejected(format!("style is not JSON: {e}")))?;
        if !doc.is_object() {
            return Err(Error::Rejected("style is not a JSON object".into()));
        }
        let mut conn = lock(&self.writer);
        let tx = conn.transaction()?;
        tx.execute(
            "INSERT INTO map_styles (name, data) VALUES (?1, ?2)
             ON CONFLICT (name) DO UPDATE SET data = excluded.data",
            params![got, data],
        )?;
        prune_styles(&tx, Some(&got))?;
        tx.commit()?;
        drop(conn);
        self.bump(&[]);
        Ok(())
    }

    /// The stored style `name` as served, or `None`.
    pub fn map_style(&self, name: &str) -> Result<Option<String>> {
        self.read(|c| {
            let data: Option<Vec<u8>> = c
                .query_row("SELECT data FROM map_styles WHERE name = ?1", [name], |r| {
                    r.get(0)
                })
                .optional()?;
            Ok(data.map(|d| String::from_utf8_lossy(&d).into_owned()))
        })
    }

    /// The stored style `name`, rewritten for MapLibre (CONTRACT.md, "The map"): from the files
    /// under `at.files` when every file it names is recorded, else from the API. `None` when the
    /// style is not stored: fetch it, or draw `/v1/map-styles/<name>` rewritten online with the
    /// core's `map_app_style`.
    pub fn map_style_json(
        &self,
        name: &str,
        at: &app_style::Locations,
    ) -> Result<Option<MapStyleJson>> {
        self.read(|c| {
            let Some(style) = stored_style(c, name)? else {
                return Ok(None);
            };
            let present = recorded_files(c)?;
            let offline = at.files.is_some()
                && app_style::files(&style, &at.api_base)
                    .iter()
                    .all(|f| present.contains(&f.path));
            let at = app_style::Locations {
                files: at.files.clone().filter(|_| offline),
                ..at.clone()
            };
            Ok(Some(MapStyleJson {
                json: openodeon_core::json::to_string(&app_style::rewrite(&style, &at)),
                offline,
            }))
        })
    }

    /// What to fetch and delete so the maps the store holds, in every locale, draw offline. See
    /// [`MapFilesPlan`]. `api_base` makes the download URLs.
    pub fn map_files(&self, api_base: &str) -> Result<MapFilesPlan> {
        self.read(|c| {
            let wanted = wanted_styles(c)?;
            let present = recorded_files(c)?;
            let mut plan = MapFilesPlan::default();
            let mut needed: BTreeMap<String, app_style::StyleFile> = BTreeMap::new();
            for name in &wanted {
                match stored_style(c, name)? {
                    Some(style) => {
                        for f in app_style::files(&style, api_base) {
                            needed.insert(f.path.clone(), f);
                        }
                    }
                    None => plan.styles.push(name.clone()),
                }
            }
            plan.download = needed
                .values()
                .filter(|f| !present.contains(&f.path))
                .cloned()
                .collect();
            if plan.styles.is_empty() {
                plan.stale = present
                    .into_iter()
                    .filter(|p| !needed.contains_key(p))
                    .collect();
            }
            Ok(plan)
        })
    }

    /// Record that the app wrote `<files>/<path>` completely (write to a temporary name, then
    /// rename, then call this). `path` is a [`MapFilesPlan::download`] path; one that could leave
    /// the directory is refused.
    pub fn record_map_file(&self, path: &str) -> Result<()> {
        let rest = path
            .strip_prefix("map-tiles/")
            .or_else(|| path.strip_prefix("media/"));
        if !rest.is_some_and(app_style::is_file_path) {
            return Err(Error::InvalidInput(format!("not a map file path: {path}")));
        }
        lock(&self.writer).execute(
            "INSERT INTO map_files (path) VALUES (?1) ON CONFLICT (path) DO NOTHING",
            [path],
        )?;
        self.bump(&[]);
        Ok(())
    }

    /// Forget files the app deleted (or lost), and the styles no stored map names any more.
    pub fn forget_map_files(&self, paths: &[String]) -> Result<()> {
        let mut conn = lock(&self.writer);
        let tx = conn.transaction()?;
        for p in paths {
            tx.execute("DELETE FROM map_files WHERE path = ?1", [p])?;
        }
        prune_styles(&tx, None)?;
        tx.commit()?;
        drop(conn);
        self.bump(&[]);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    #[test]
    fn maps_items_are_found_through_the_items_index() {
        let dir = tempfile::tempdir().unwrap();
        let (conn, _) =
            crate::schema::open(&dir.path().join("s.sqlite"), crate::schema::MIGRATIONS).unwrap();
        let mut stmt = conn
            .prepare(&format!("EXPLAIN QUERY PLAN {}", super::MAPS_ITEMS))
            .unwrap();
        let plan: Vec<String> = stmt
            .query_map([super::MAPS], |r| r.get(3))
            .unwrap()
            .collect::<rusqlite::Result<_>>()
            .unwrap();
        assert!(
            plan.iter().any(|p| p.starts_with("SEARCH i USING INDEX")),
            "{plan:?}"
        );
        assert!(!plan.iter().any(|p| p.starts_with("SCAN i")), "{plan:?}");
    }
}
