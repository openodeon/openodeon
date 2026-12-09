//! Custom collection items and activity fields for Swift and Kotlin: what a card or a detail
//! screen shows of an item, from its collection's JSON Schema (`x-odeon-role`, `title`
//! annotations, property order), and the fields of an activity, from its type's. Ported from
//! `presentCollectionItem` and `presentActivityFields` of `@openodeon/schema` and held to
//! `packages/schema/vectors/collections.json`, so both apps show what the website shows.

use openodeon_core::collection::{self as core, Field, FieldValue, ScalarValue};
use serde_json::Number;

use crate::Result;

/// One value of a field, typed so the app formats it in the user's locale.
#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
pub enum CollectionScalarValue {
    /// Plain text.
    Text {
        value: String,
    },
    Integer {
        value: i64,
    },
    Number {
        value: f64,
    },
    Boolean {
        value: bool,
    },
    /// `YYYY-MM-DD`, a calendar date (no time zone).
    Date {
        value: String,
    },
    /// A UTC instant ending in `Z` (RFC 3339): show it in the edition's time zone.
    DateTime {
        value: String,
    },
    /// An http(s) URL.
    Url {
        value: String,
    },
    /// One of the property's `enum` values, as stored (the schema has no labels for them).
    /// `enum` in the TypeScript, which is a keyword in Swift and a type in Kotlin.
    EnumValue {
        value: String,
    },
    /// The uuid of an item of `target`: `participant`, `place`, `session`, `activity`, `media`,
    /// or `collection:<key>`. Resolve it against that feed; a link opens its detail.
    Ref {
        target: String,
        id: String,
    },
}

/// A field's value: one scalar, the scalars of an array property in order (`list` in the
/// TypeScript; `Multiple` here, since a Kotlin variant named `List` would hide `kotlin.List`; a
/// multi-value choice is a `Multiple` of `EnumValue`), or the credits of a credits property.
#[derive(Debug, Clone, PartialEq, uniffi::Enum)]
pub enum CollectionFieldValue {
    Single { value: CollectionScalarValue },
    Multiple { items: Vec<CollectionScalarValue> },
    Credits { credits: Vec<Credit> },
}

/// One credit of a credits field: a role and the names credited for it, in order, none empty.
/// People named in text, such as a film's crew, who are not participants.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct Credit {
    pub role: String,
    pub names: Vec<String>,
}

/// One labelled value: a property of an item without a role, or of an activity.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct CollectionField {
    /// The property's name.
    pub name: String,
    /// The property's `title` annotation, else its name. In the schema's one language.
    pub label: String,
    pub value: CollectionFieldValue,
}

/// What every renderer shows of a custom item: a card's title, subtitle, image, text and link,
/// and the item's other values as fields in the schema's order.
#[derive(Debug, Clone, PartialEq, uniffi::Record)]
pub struct CollectionItemPresentation {
    /// The `title` role's value, else the item's `name`, else its `title`; empty when none.
    pub title: String,
    pub subtitle: Option<String>,
    /// A media id (the `image` role): show it as `media` feed items are shown.
    pub image_id: Option<String>,
    /// Plain text, not markdown: show it as paragraphs, split on blank lines.
    pub text: Option<String>,
    /// An http(s) URL (the `link` role).
    pub link: Option<String>,
    /// The other properties the item has a value for, in the schema's order. Nested objects and
    /// arrays of objects other than credits are left out.
    pub fields: Vec<CollectionField>,
}

fn integer(n: &Number) -> i64 {
    n.as_i64()
        .or_else(|| n.as_u64().map(|u| i64::try_from(u).unwrap_or(i64::MAX)))
        .unwrap_or_else(|| n.as_f64().unwrap_or(0.0) as i64)
}

impl From<ScalarValue> for CollectionScalarValue {
    fn from(v: ScalarValue) -> Self {
        match v {
            ScalarValue::Text { value } => Self::Text { value },
            ScalarValue::Integer { value } => Self::Integer {
                value: integer(&value),
            },
            ScalarValue::Number { value } => Self::Number {
                value: value.as_f64().unwrap_or(0.0),
            },
            ScalarValue::Boolean { value } => Self::Boolean { value },
            ScalarValue::Date { value } => Self::Date { value },
            ScalarValue::DateTime { value } => Self::DateTime { value },
            ScalarValue::Url { value } => Self::Url { value },
            ScalarValue::Enum { value } => Self::EnumValue { value },
            ScalarValue::Ref { target, id } => Self::Ref { target, id },
        }
    }
}

impl From<Field> for CollectionField {
    fn from(f: Field) -> Self {
        CollectionField {
            name: f.name,
            label: f.label,
            value: match f.value {
                FieldValue::Scalar(v) => CollectionFieldValue::Single { value: v.into() },
                FieldValue::List(l) => CollectionFieldValue::Multiple {
                    items: l.items.into_iter().map(Into::into).collect(),
                },
                FieldValue::Credits(c) => CollectionFieldValue::Credits {
                    credits: c
                        .credits
                        .into_iter()
                        .map(|c| Credit {
                            role: c.role,
                            names: c.names,
                        })
                        .collect(),
                },
            },
        }
    }
}

impl From<core::Presentation> for CollectionItemPresentation {
    fn from(p: core::Presentation) -> Self {
        CollectionItemPresentation {
            title: p.title,
            subtitle: p.subtitle,
            image_id: p.image_id,
            text: p.text,
            link: p.link,
            fields: p.fields.into_iter().map(Into::into).collect(),
        }
    }
}

/// What to show of a custom item. `json_schema` is the collection's `jsonSchema` (from the
/// `collections` feed item whose `key` the item's feed `collection:<key>` names), `item` the item
/// as its feed serves it (JSON). Throws only for input that is not JSON.
#[uniffi::export]
pub fn present_collection_item(
    json_schema: String,
    item: String,
) -> Result<CollectionItemPresentation> {
    let schema = openodeon_core::json::parse(&json_schema)?;
    let item = openodeon_core::json::parse(&item)?;
    Ok(core::present_item(&schema, &item).into())
}

/// The fields of an activity, in its type's order. `json_schema` is the type's `jsonSchema` (from
/// the `activity-types` feed item its `activityTypeId` names; pass `null` when it has no type or
/// the type no schema, which gives none), `data` the activity's `data` as its feed serves it (JSON;
/// `null` when absent). Its title, picture and text are the activity's own, so every property with
/// a value is a field. Throws only for input that is not JSON.
#[uniffi::export]
pub fn present_activity_fields(json_schema: String, data: String) -> Result<Vec<CollectionField>> {
    let schema = openodeon_core::json::parse(&json_schema)?;
    let data = openodeon_core::json::parse(&data)?;
    Ok(core::present_activity_fields(&schema, &data)
        .into_iter()
        .map(Into::into)
        .collect())
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    fn scalar(v: &CollectionScalarValue) -> Value {
        match v {
            CollectionScalarValue::Text { value } => json!({ "kind": "text", "value": value }),
            CollectionScalarValue::Integer { value } => {
                json!({ "kind": "integer", "value": value })
            }
            // A whole number reads back as the vectors write it.
            CollectionScalarValue::Number { value } if value.fract() == 0.0 => {
                json!({ "kind": "number", "value": *value as i64 })
            }
            CollectionScalarValue::Number { value } => json!({ "kind": "number", "value": value }),
            CollectionScalarValue::Boolean { value } => {
                json!({ "kind": "boolean", "value": value })
            }
            CollectionScalarValue::Date { value } => json!({ "kind": "date", "value": value }),
            CollectionScalarValue::DateTime { value } => {
                json!({ "kind": "dateTime", "value": value })
            }
            CollectionScalarValue::Url { value } => json!({ "kind": "url", "value": value }),
            CollectionScalarValue::EnumValue { value } => json!({ "kind": "enum", "value": value }),
            CollectionScalarValue::Ref { target, id } => {
                json!({ "kind": "ref", "target": target, "id": id })
            }
        }
    }

    fn field_json(f: &CollectionField) -> Value {
        let value = match &f.value {
            CollectionFieldValue::Single { value } => scalar(value),
            CollectionFieldValue::Multiple { items } => {
                json!({ "kind": "list", "items": items.iter().map(scalar).collect::<Vec<_>>() })
            }
            CollectionFieldValue::Credits { credits } => json!({
                "kind": "credits",
                "credits": credits
                    .iter()
                    .map(|c| json!({ "role": c.role, "names": c.names }))
                    .collect::<Vec<_>>(),
            }),
        };
        json!({ "name": f.name, "label": f.label, "value": value })
    }

    /// The record written back as the vectors' JSON: absent optionals left out.
    fn as_json(p: &CollectionItemPresentation) -> Value {
        let mut out = json!({ "title": p.title });
        for (key, v) in [
            ("subtitle", &p.subtitle),
            ("imageId", &p.image_id),
            ("text", &p.text),
            ("link", &p.link),
        ] {
            if let Some(v) = v {
                out[key] = json!(v);
            }
        }
        out["fields"] = p.fields.iter().map(field_json).collect();
        out
    }

    #[test]
    fn the_records_hold_the_collection_vectors() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../packages/schema/vectors/collections.json"
        );
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let cases = doc["present"].as_array().unwrap();
        for c in cases {
            let got =
                present_collection_item(c["schema"].to_string(), c["item"].to_string()).unwrap();
            assert_eq!(as_json(&got), c["expected"], "{}", c["name"]);
        }
        assert!(!cases.is_empty());
        assert!(present_collection_item("{".into(), "{}".into()).is_err());
        let cases = doc["activityFields"].as_array().unwrap();
        for c in cases {
            let got =
                present_activity_fields(c["schema"].to_string(), c["data"].to_string()).unwrap();
            let got: Vec<Value> = got.iter().map(field_json).collect();
            assert_eq!(Value::Array(got), c["expected"], "{}", c["name"]);
        }
        assert!(!cases.is_empty());
        assert!(present_activity_fields("null".into(), "{".into()).is_err());
    }
}
