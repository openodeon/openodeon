//! The `app` style's placeholder URLs (CONTRACT.md, "The map"): what an app rewrites before it
//! hands a stored style to MapLibre, and which files it downloads to draw it offline. The stored
//! style never changes; it is kept by its name.
//!
//! - `odeon://map/` is the sprite and glyphs the app bundles (a copy of
//!   `packages/map-style/assets/`): always the bundled directory.
//! - `odeon://map-tiles/<org>/<name>.pmtiles`, inside `pmtiles://`, is the map's tile file:
//!   `<API base>/v1/map-tiles/…` online, `<files>/map-tiles/…` offline.
//! - `odeon://media/<org>/<media>/<signature>/<variant>` is an overlay image:
//!   `<API base>/v1/media-files/…` online, `<files>/media/…` offline.
//!
//! URLs are read where a style holds them: `sprite` (a string, or a list of `{ id, url }`),
//! `glyphs`, and each source's `url`, `tiles` and `urls`. Nothing else in the style is touched.
//! `@openodeon/map-style`'s `mapAppStyle` and `mapAppStyleFiles` do the same, against the
//! `appStyles` cases of `packages/schema/vectors/map.json`.

use std::collections::BTreeMap;

use serde_json::Value;

/// The placeholder of the bundled sprite and glyphs.
pub const ASSETS_PREFIX: &str = "odeon://map/";
/// The placeholder of tile files.
pub const TILES_PREFIX: &str = "odeon://map-tiles/";
/// The placeholder of media variants (overlay images).
pub const MEDIA_PREFIX: &str = "odeon://media/";
/// MapLibre's PMTiles protocol, around a tile file's URL.
pub const PMTILES_SCHEME: &str = "pmtiles://";

/// Where an app's map files are.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Locations {
    /// The URL of the app's copy of `packages/map-style/assets/` (`file:///…/map/` or an
    /// `asset://` URL): replaces `odeon://map/`.
    pub assets: String,
    /// The API's base URL (`https://api.example.org`, everything before `/v1/`).
    pub api_base: String,
    /// The `file://` URL of the offline store's file directory, under which `map-tiles/` and
    /// `media/` hold the downloaded files; `None` to draw from the API.
    pub files: Option<String>,
}

/// A file a style needs offline.
#[derive(Debug, Clone, PartialEq, Eq, PartialOrd, Ord)]
pub struct StyleFile {
    /// Its path below the store's file directory: `map-tiles/<org>/<name>.pmtiles` or
    /// `media/<org>/<media>/<signature>/<variant>`, the same path as below the placeholder.
    pub path: String,
    /// Where to download it: under `<API base>/v1/map-tiles/` or `<API base>/v1/media-files/`.
    pub url: String,
}

/// `base` with exactly one trailing slash.
fn dir(base: &str) -> String {
    format!("{}/", base.trim_end_matches('/'))
}

/// A path below a placeholder that can be a file of the store: relative, with no empty, `.` or
/// `..` segment, no query, fragment or backslash. Anything else is drawn from the API only.
pub fn is_file_path(path: &str) -> bool {
    !path.is_empty()
        && !path.contains(['?', '#', '\\'])
        && path
            .split('/')
            .all(|s| !s.is_empty() && s != "." && s != "..")
}

/// One URL of a style, rewritten.
pub fn rewrite_url(url: &str, at: &Locations) -> String {
    if let Some(inner) = url.strip_prefix(PMTILES_SCHEME) {
        return format!("{PMTILES_SCHEME}{}", rewrite_url(inner, at));
    }
    if let Some(rest) = url.strip_prefix(ASSETS_PREFIX) {
        return format!("{}{rest}", dir(&at.assets));
    }
    let api = |path: &str, rest: &str| format!("{}v1/{path}/{rest}", dir(&at.api_base));
    let offline = |sub: &str, rest: &str| {
        at.files
            .as_deref()
            .filter(|_| is_file_path(rest))
            .map(|files| format!("{}{sub}/{rest}", dir(files)))
    };
    if let Some(rest) = url.strip_prefix(TILES_PREFIX) {
        return offline("map-tiles", rest).unwrap_or_else(|| api("map-tiles", rest));
    }
    if let Some(rest) = url.strip_prefix(MEDIA_PREFIX) {
        return offline("media", rest).unwrap_or_else(|| api("media-files", rest));
    }
    url.to_string()
}

/// Each URL string of a style, mutably: `sprite`, `glyphs`, and each source's `url`, `tiles`
/// and `urls`.
fn each_url(style: &mut Value, f: &mut impl FnMut(&mut String)) {
    let Some(o) = style.as_object_mut() else {
        return;
    };
    match o.get_mut("sprite") {
        Some(Value::String(s)) => f(s),
        Some(Value::Array(list)) => {
            for e in list {
                if let Some(Value::String(s)) = e.get_mut("url") {
                    f(s);
                }
            }
        }
        _ => {}
    }
    if let Some(Value::String(s)) = o.get_mut("glyphs") {
        f(s);
    }
    if let Some(Value::Object(sources)) = o.get_mut("sources") {
        for source in sources.values_mut() {
            let Some(src) = source.as_object_mut() else {
                continue;
            };
            if let Some(Value::String(s)) = src.get_mut("url") {
                f(s);
            }
            for key in ["tiles", "urls"] {
                if let Some(Value::Array(list)) = src.get_mut(key) {
                    for e in list {
                        if let Value::String(s) = e {
                            f(s);
                        }
                    }
                }
            }
        }
    }
}

/// The style with its placeholders rewritten for `at` (online without `files`, offline with).
pub fn rewrite(style: &Value, at: &Locations) -> Value {
    let mut style = style.clone();
    each_url(&mut style, &mut |s| *s = rewrite_url(s, at));
    style
}

/// The files a style needs offline: each tile file and overlay image it names, by path, sorted
/// and without repeats. The sprite and glyphs are the app's own and not listed.
pub fn files(style: &Value, api_base: &str) -> Vec<StyleFile> {
    let mut style = style.clone();
    let online = Locations {
        assets: String::new(),
        api_base: api_base.to_string(),
        files: None,
    };
    let mut out: BTreeMap<String, String> = BTreeMap::new();
    each_url(&mut style, &mut |s| {
        let url = s.strip_prefix(PMTILES_SCHEME).unwrap_or(s);
        let found = if let Some(rest) = url.strip_prefix(TILES_PREFIX) {
            Some(("map-tiles", rest))
        } else {
            url.strip_prefix(MEDIA_PREFIX).map(|rest| ("media", rest))
        };
        if let Some((sub, rest)) = found
            && is_file_path(rest)
        {
            out.insert(format!("{sub}/{rest}"), rewrite_url(url, &online));
        }
    });
    out.into_iter()
        .map(|(path, url)| StyleFile { path, url })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn paths_that_could_leave_the_directory_are_not_files() {
        assert!(is_file_path("org/abc.pmtiles"));
        assert!(is_file_path("org/m/sig/w2048.webp"));
        for bad in [
            "", "/abs", "a//b", "a/../b", "..", "a/./b", "a?x", "a#x", "a\\b", "a/",
        ] {
            assert!(!is_file_path(bad), "{bad}");
        }
    }

    #[test]
    fn a_path_that_is_not_a_file_stays_online() {
        let at = Locations {
            assets: "file:///app/map".into(),
            api_base: "https://api.example".into(),
            files: Some("file:///store".into()),
        };
        assert_eq!(
            rewrite_url("pmtiles://odeon://map-tiles/../x.pmtiles", &at),
            "pmtiles://https://api.example/v1/map-tiles/../x.pmtiles"
        );
        assert_eq!(
            rewrite_url("odeon://map/sprite/sprite", &at),
            "file:///app/map/sprite/sprite"
        );
        assert_eq!(
            rewrite_url("https://elsewhere/x", &at),
            "https://elsewhere/x"
        );
    }
}
