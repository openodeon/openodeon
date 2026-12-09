//! Locale fallback chain, `pick` and feed flattening.
//!
//! Translatable fields hold `{locale: value}` maps. A lookup walks the fallback chain of the
//! requested BCP 47 tag and returns the first present, non-empty value. A value is a string, or
//! a whole list for an entity's `links` and `details`.

use serde_json::{Map, Value};

/// The fallback chain for `requested`: the tag itself, then progressively shorter prefixes
/// (`zh-Hant-TW`, `zh-Hant`, `zh`), then `default_locale`. No tag appears twice, and the chain
/// always ends with `default_locale`: if a prefix equals it, the chain stops there
/// (`pt-BR` with default `pt-BR` gives just `pt-BR`), since the default locale is the one the
/// organizer must fill.
///
/// Truncation follows the RFC 4647 lookup rule: a single-character subtag (an extension or
/// private-use singleton such as `u` or `x`) left at the end is removed with the subtag after
/// it, so `de-DE-u-co-phonebk` gives `de-DE-u-co-phonebk`, `de-DE-u-co`, `de-DE`, `de`.
///
/// Tags are compared as given (no case folding), because they are used as map keys. Empty
/// subtags and empty input are skipped. An empty `default_locale` is left out.
pub fn chain(requested: &str, default_locale: &str) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut subtags: Vec<&str> = requested
        .trim()
        .split('-')
        .filter(|s| !s.is_empty())
        .collect();
    let default_locale = default_locale.trim();
    while !subtags.is_empty() {
        let tag = subtags.join("-");
        if tag == default_locale {
            break;
        }
        if !out.contains(&tag) {
            out.push(tag);
        }
        subtags.pop();
        while subtags.last().is_some_and(|s| s.len() == 1) {
            subtags.pop();
        }
    }
    if !default_locale.is_empty() {
        out.push(default_locale.to_string());
    }
    out
}

/// The first value in `map` that is a non-empty string, trying the locales of `chain` in order.
pub fn pick<'a>(map: &'a Map<String, Value>, chain: &[String]) -> Option<&'a str> {
    chain.iter().find_map(|locale| match map.get(locale) {
        Some(Value::String(s)) if !s.is_empty() => Some(s.as_str()),
        _ => None,
    })
}

/// The first value in `map` that is a non-empty string or a non-empty list, trying the locales
/// of `chain` in order. A list is taken whole: the lists of two locales are never merged.
pub fn pick_value<'a>(map: &'a Map<String, Value>, chain: &[String]) -> Option<&'a Value> {
    chain.iter().find_map(|locale| match map.get(locale) {
        Some(v @ Value::String(s)) if !s.is_empty() => Some(v),
        Some(v @ Value::Array(a)) if !a.is_empty() => Some(v),
        _ => None,
    })
}

/// Flatten one item for a locale: each field named in `fields` that holds a `{locale: value}`
/// map is replaced by the value `pick_value` finds. When it finds nothing, the field is removed.
/// Fields that are already flat, fields not listed and non-object items are left as is.
pub fn flatten(item: &Value, fields: &[String], chain: &[String]) -> Value {
    let Value::Object(obj) = item else {
        return item.clone();
    };
    let mut out = obj.clone();
    for field in fields {
        if let Some(Value::Object(map)) = obj.get(field) {
            match pick_value(map, chain) {
                Some(v) => {
                    out.insert(field.clone(), v.clone());
                }
                None => {
                    out.remove(field);
                }
            }
        }
    }
    Value::Object(out)
}

/// Flatten the translatable values of `value` at `paths` for a locale, in place.
///
/// A path is dot-separated: an object key per part, and `*` for every element of a list
/// (`heading`, `link.label`, `items.*.caption`, `navigation.*.children.*.link.label`). Where a
/// path ends on a `{locale: value}` map, the map is replaced by the value `pick_value` finds; when
/// it finds nothing, the key is removed (or the element, for a path that ends with `*`).
/// A path that leads nowhere, or to a value that is not a map (a string already flattened, a
/// number), changes nothing, so flattening twice gives the same result as once.
pub fn flatten_paths<S: AsRef<str>>(value: &mut Value, paths: &[S], chain: &[String]) {
    for path in paths {
        let parts: Vec<&str> = path.as_ref().split('.').collect();
        flatten_at(value, &parts, chain);
    }
}

fn picked(value: &Value, chain: &[String]) -> Option<Option<Value>> {
    match value {
        Value::Object(map) => Some(pick_value(map, chain).cloned()),
        _ => None,
    }
}

fn flatten_at(value: &mut Value, parts: &[&str], chain: &[String]) {
    let Some((&part, rest)) = parts.split_first() else {
        return;
    };
    match value {
        Value::Array(list) if part == "*" => {
            if rest.is_empty() {
                let old = std::mem::take(list);
                list.extend(old.into_iter().filter_map(|v| match picked(&v, chain) {
                    Some(found) => found,
                    None => Some(v),
                }));
            } else {
                list.iter_mut().for_each(|v| flatten_at(v, rest, chain));
            }
        }
        Value::Object(obj) if rest.is_empty() => {
            match obj.get(part).and_then(|v| picked(v, chain)) {
                Some(Some(found)) => {
                    obj.insert(part.to_string(), found);
                }
                Some(None) => {
                    obj.remove(part);
                }
                None => {}
            }
        }
        Value::Object(obj) => {
            if let Some(v) = obj.get_mut(part) {
                flatten_at(v, rest, chain);
            }
        }
        _ => {}
    }
}

/// Block type to the translatable paths of its props.
pub type BlockPaths = std::collections::HashMap<String, Vec<String>>;

/// Flatten the translatable props of every block of a layout for a locale, in place.
///
/// Walks the `blocks` of each entry of `pages` and of `screens` (each an array or an object of
/// entries) and the `children` of every block. For a block whose `type` is a key of `paths`,
/// the paths are flattened inside its `props` as [`flatten_paths`] does. A block of any other
/// type is left as it is, but its children are still visited. Everything else in the layout is
/// untouched.
pub fn flatten_blocks(layout: &mut Value, paths: &BlockPaths, chain: &[String]) {
    for key in ["pages", "screens"] {
        let holders: Vec<&mut Value> = match layout.get_mut(key) {
            Some(Value::Array(list)) => list.iter_mut().collect(),
            Some(Value::Object(map)) => map.values_mut().collect(),
            _ => Vec::new(),
        };
        for holder in holders {
            if let Some(Value::Array(blocks)) = holder.get_mut("blocks") {
                flatten_block_list(blocks, paths, chain);
            }
        }
    }
}

fn flatten_block_list(blocks: &mut [Value], paths: &BlockPaths, chain: &[String]) {
    for block in blocks {
        let Value::Object(obj) = block else { continue };
        let known = obj
            .get("type")
            .and_then(Value::as_str)
            .and_then(|t| paths.get(t));
        if let Some(known) = known
            && let Some(props) = obj.get_mut("props")
        {
            flatten_paths(props, known, chain);
        }
        if let Some(Value::Array(children)) = obj.get_mut("children") {
            flatten_block_list(children, paths, chain);
        }
    }
}
