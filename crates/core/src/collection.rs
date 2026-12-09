//! What every renderer shows of a custom collection item: `presentCollectionItem` of
//! `packages/schema/src/collection-present.ts`, ported rule for rule and tested against
//! `packages/schema/vectors/collections.json`.
//!
//! - `title`: the string of the property whose `x-odeon-role` is `title`, when not empty. Else
//!   the item's `name`, else its `title`, when a string (and that property carries no role); else
//!   `""`.
//! - `subtitle`, `image_id`, `text`, `link`: the non-empty string of the property with that role.
//! - `fields`: every other property of the root object the item has a value for, in property
//!   order (`x-odeon-order`, then by name). A property with a role, and the property the title
//!   fell back to, are left out. A field's label is the property's `title` annotation, else its
//!   name.
//! - A field's value is typed by its schema node; an array of scalars is a list (a multi-value
//!   choice is a list of enum values). A credits array (`x-odeon-credits: true`) is credits: each
//!   item with a non-empty `role` and at least one non-empty name, its names kept in order without
//!   the empty ones. An empty string, an empty list, credits with no such item, a value of another
//!   type than its node's, an object and any other array of objects or arrays are left out.
//!
//! An activity's fields ([`present_activity_fields`], `presentActivityFields`) follow the rules of
//! `fields` over every property of its type's schema: no property is taken for a title or a role.
//!
//! Items and activities are as feeds serve them (translatable values flattened, a translatable
//! credits list to the list of one locale). The schema is read leniently.

use std::collections::BTreeSet;

use serde::Serialize;
use serde_json::{Map, Number, Value};

const REF_KEYWORD: &str = "x-odeon-ref";
const ROLE_KEYWORD: &str = "x-odeon-role";
const ORDER_KEYWORD: &str = "x-odeon-order";
const CREDITS_KEYWORD: &str = "x-odeon-credits";

/// A single value of a field, typed for local formatting. Serialized as the TypeScript's
/// `CollectionScalarValue`: `{ kind, value }` or `{ kind: "ref", target, id }`.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum ScalarValue {
    Text {
        value: String,
    },
    /// A JSON number with no fraction: the property's `type` is `integer`.
    Integer {
        value: Number,
    },
    Number {
        value: Number,
    },
    Boolean {
        value: bool,
    },
    /// `YYYY-MM-DD`.
    Date {
        value: String,
    },
    /// A UTC instant ending in `Z`.
    DateTime {
        value: String,
    },
    /// An http(s) URL.
    Url {
        value: String,
    },
    /// One of the property's `enum` values, as stored.
    Enum {
        value: String,
    },
    /// `x-odeon-ref`: `participant`, `place`, `session`, `activity`, `media` or
    /// `collection:<key>`, and a uuid.
    Ref {
        target: String,
        id: String,
    },
}

/// A field's value: a scalar, a list of scalars (an array property), or credits (an
/// `x-odeon-credits` property).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(untagged)]
pub enum FieldValue {
    Scalar(ScalarValue),
    List(List),
    Credits(Credits),
}

/// One credit: a role and the names credited for it, in order.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Credit {
    pub role: String,
    pub names: Vec<String>,
}

/// `{ kind: "credits", credits }`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Credits {
    kind: CreditsKind,
    pub credits: Vec<Credit>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum CreditsKind {
    Credits,
}

/// `{ kind: "list", items }`.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct List {
    kind: ListKind,
    pub items: Vec<ScalarValue>,
}

#[derive(Debug, Clone, Copy, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
enum ListKind {
    List,
}

impl FieldValue {
    fn list(items: Vec<ScalarValue>) -> FieldValue {
        FieldValue::List(List {
            kind: ListKind::List,
            items,
        })
    }

    fn credits(credits: Vec<Credit>) -> FieldValue {
        FieldValue::Credits(Credits {
            kind: CreditsKind::Credits,
            credits,
        })
    }
}

/// One labelled value.
#[derive(Debug, Clone, PartialEq, Serialize)]
pub struct Field {
    /// The property's name.
    pub name: String,
    /// The property's `title` annotation, else its name.
    pub label: String,
    pub value: FieldValue,
}

/// What renderers show of an item.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Presentation {
    /// `""` when the item has nothing to be named by.
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    /// A media id.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub image_id: Option<String>,
    /// Plain text, shown as paragraphs, not markdown.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    /// An http(s) URL.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub link: Option<String>,
    pub fields: Vec<Field>,
}

fn non_empty(v: Option<&Value>) -> Option<&str> {
    v.and_then(Value::as_str).filter(|s| !s.is_empty())
}

/// `collectionPropertyOrder`: the names `x-odeon-order` lists (each once, each a property), then
/// the others sorted.
pub fn property_order(schema: &Value) -> Vec<String> {
    let Some(props) = schema.get("properties").and_then(Value::as_object) else {
        return Vec::new();
    };
    let mut seen = BTreeSet::new();
    let mut out = Vec::new();
    if let Some(order) = schema.get(ORDER_KEYWORD).and_then(Value::as_array) {
        for name in order.iter().filter_map(Value::as_str) {
            if props.contains_key(name) && seen.insert(name.to_string()) {
                out.push(name.to_string());
            }
        }
    }
    let mut rest: Vec<String> = props
        .keys()
        .filter(|k| !seen.contains(*k))
        .cloned()
        .collect();
    rest.sort();
    out.extend(rest);
    out
}

fn is_integer(n: &Number) -> bool {
    n.is_i64()
        || n.is_u64()
        || n.as_f64()
            .is_some_and(|f| f.is_finite() && f.fract() == 0.0)
}

fn scalar(node: &Map<String, Value>, value: &Value) -> Option<ScalarValue> {
    match node.get("type").and_then(Value::as_str)? {
        "string" => {
            let s = non_empty(Some(value))?.to_string();
            if let Some(target) = node.get(REF_KEYWORD).and_then(Value::as_str) {
                return Some(ScalarValue::Ref {
                    target: target.to_string(),
                    id: s,
                });
            }
            if node.get("enum").is_some_and(Value::is_array) {
                return Some(ScalarValue::Enum { value: s });
            }
            Some(match node.get("format").and_then(Value::as_str) {
                Some("date") => ScalarValue::Date { value: s },
                Some("date-time") => ScalarValue::DateTime { value: s },
                Some("uri") => ScalarValue::Url { value: s },
                _ => ScalarValue::Text { value: s },
            })
        }
        "integer" => match value {
            Value::Number(n) if is_integer(n) => Some(ScalarValue::Integer { value: n.clone() }),
            _ => None,
        },
        "number" => match value {
            Value::Number(n) => Some(ScalarValue::Number { value: n.clone() }),
            _ => None,
        },
        "boolean" => value.as_bool().map(|value| ScalarValue::Boolean { value }),
        _ => None,
    }
}

/// The credits of a credits value that have a role and a name, their empty names left out.
fn credits(value: &Value) -> Option<FieldValue> {
    let out: Vec<Credit> = value
        .as_array()?
        .iter()
        .filter_map(|c| {
            let role = non_empty(c.get("role"))?.to_string();
            let names: Vec<String> = c
                .get("names")
                .and_then(Value::as_array)
                .into_iter()
                .flatten()
                .filter_map(|n| non_empty(Some(n)).map(str::to_string))
                .collect();
            (!names.is_empty()).then_some(Credit { role, names })
        })
        .collect();
    (!out.is_empty()).then(|| FieldValue::credits(out))
}

fn field_value(node: &Map<String, Value>, value: &Value) -> Option<FieldValue> {
    if node.get("type").and_then(Value::as_str) != Some("array") {
        return scalar(node, value).map(FieldValue::Scalar);
    }
    if node.get(CREDITS_KEYWORD) == Some(&Value::Bool(true)) {
        return credits(value);
    }
    let items = node.get("items").and_then(Value::as_object)?;
    let list: Vec<ScalarValue> = value
        .as_array()?
        .iter()
        .filter_map(|v| scalar(items, v))
        .collect();
    (!list.is_empty()).then(|| FieldValue::list(list))
}

/// The typed fields of `data` in property order, without those `skip` names.
fn fields(schema: &Value, data: &Map<String, Value>, skip: impl Fn(&str) -> bool) -> Vec<Field> {
    let empty = Map::new();
    let props = schema
        .get("properties")
        .and_then(Value::as_object)
        .unwrap_or(&empty);
    property_order(schema)
        .into_iter()
        .filter(|n| !skip(n))
        .filter_map(|n| {
            let node = props.get(&n).and_then(Value::as_object).unwrap_or(&empty);
            let value = field_value(node, data.get(&n)?)?;
            let label = non_empty(node.get("title")).unwrap_or(&n).to_string();
            Some(Field {
                name: n,
                label,
                value,
            })
        })
        .collect()
}

/// What renderers show of an activity's `data`, as its feed serves it, against its type's
/// `jsonSchema`: every property with a value, in property order, typed as [`present_item`] types
/// its `fields`. No schema, or `data` that is not an object, gives none.
pub fn present_activity_fields(schema: &Value, data: &Value) -> Vec<Field> {
    match data.as_object() {
        Some(data) => fields(schema, data, |_| false),
        None => Vec::new(),
    }
}

/// What renderers show of a custom item (`{ data }`, as its feed serves it); see the module docs.
pub fn present_item(schema: &Value, item: &Value) -> Presentation {
    let empty = Map::new();
    let data = item
        .get("data")
        .and_then(Value::as_object)
        .unwrap_or(&empty);
    let props = schema
        .get("properties")
        .and_then(Value::as_object)
        .unwrap_or(&empty);
    let node = |name: &str| props.get(name).and_then(Value::as_object).unwrap_or(&empty);
    let order = property_order(schema);
    let role_of = |name: &str| node(name).get(ROLE_KEYWORD);
    let by_role = |role: &str| {
        order
            .iter()
            .find(|n| role_of(n).and_then(Value::as_str) == Some(role))
            .and_then(|n| non_empty(data.get(n)))
            .map(str::to_string)
    };

    let mut fallback: Option<&str> = None;
    let title = match by_role("title") {
        Some(t) => t,
        None => {
            fallback = ["name", "title"]
                .into_iter()
                .find(|n| data.get(*n).is_some_and(Value::is_string) && role_of(n).is_none());
            fallback
                .and_then(|n| data.get(n).and_then(Value::as_str))
                .unwrap_or_default()
                .to_string()
        }
    };

    let fields = fields(schema, data, |n| {
        Some(n) == fallback || role_of(n).is_some()
    });

    Presentation {
        title,
        subtitle: by_role("subtitle"),
        image_id: by_role("image"),
        text: by_role("text"),
        link: by_role("link"),
        fields,
    }
}
