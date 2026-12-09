//! What a block names beyond its own text: the query a data block shows and the links a block
//! holds.

use crate::generated::{Block, DataQuery, LinkTarget};

impl Block {
    /// The query of a data block; none for a block that shows no items.
    pub fn query(&self) -> Option<&DataQuery> {
        match self {
            Self::Activities(b) => Some(&b.props.query),
            Self::Collection(b) => Some(&b.props.query),
            Self::Faq(b) => Some(&b.props.query),
            Self::Lineup(b) => Some(&b.props.query),
            Self::News(b) => Some(&b.props.query),
            Self::Places(b) => Some(&b.props.query),
            Self::Schedule(b) => Some(&b.props.query),
            Self::Sponsors(b) => Some(&b.props.query),
            _ => None,
        }
    }

    /// Every link the block holds: its own, then its items' in their order. A section's children
    /// are blocks of their own and are not looked into.
    pub fn links(&self) -> Vec<&LinkTarget> {
        match self {
            Self::Activities(b) => b.props.link.iter().collect(),
            Self::Button(b) => vec![&b.props.link],
            Self::Cards(b) => b
                .props
                .items
                .iter()
                .filter_map(|i| i.link.as_ref())
                .collect(),
            Self::Hero(b) => b.props.link.iter().collect(),
            Self::LinkList(b) => b.props.items.iter().map(|i| &i.link).collect(),
            Self::Tickets(b) => b
                .props
                .link
                .iter()
                .chain(b.props.items.iter().filter_map(|i| i.link.as_ref()))
                .collect(),
            _ => Vec::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::generated::QuerySource;
    use serde_json::json;

    fn block(value: serde_json::Value) -> Block {
        Block::from_value(value).unwrap()
    }

    #[test]
    fn a_data_block_has_its_query() {
        for kind in [
            "activities",
            "collection",
            "faq",
            "lineup",
            "news",
            "places",
            "schedule",
            "sponsors",
        ] {
            let b = block(json!({
                "id": "b", "type": format!("{kind}@1"), "props": { "query": { "source": "tags" } },
            }));
            assert_eq!(
                b.query().map(|q| &q.source),
                Some(&QuerySource::Tags),
                "{kind}"
            );
            assert!(b.links().is_empty(), "{kind}");
        }
        let text = block(json!({ "id": "t", "type": "richText@1", "props": { "body": "Hi" } }));
        assert!(text.query().is_none());
        assert!(text.links().is_empty());
    }

    #[test]
    fn a_block_lists_its_own_link_and_its_items() {
        let url = |u: &str| json!({ "kind": "url", "url": u });
        let urls =
            |b: &Block| -> Vec<String> { b.links().iter().filter_map(|l| l.url.clone()).collect() };
        let cases = [
            (
                json!({ "id": "b", "type": "button@1", "props": { "link": url("a") } }),
                vec!["a"],
            ),
            (
                json!({ "id": "b", "type": "hero@1", "props": { "link": url("a") } }),
                vec!["a"],
            ),
            (json!({ "id": "b", "type": "hero@1", "props": {} }), vec![]),
            (
                json!({ "id": "b", "type": "cards@1", "props": { "items": [
                    { "id": "1", "link": url("a") }, { "id": "2" }, { "id": "3", "link": url("b") },
                ] } }),
                vec!["a", "b"],
            ),
            (
                json!({ "id": "b", "type": "linkList@1", "props": { "items": [
                    { "id": "1", "link": url("a") }, { "id": "2", "link": url("b") },
                ] } }),
                vec!["a", "b"],
            ),
            (
                json!({ "id": "b", "type": "tickets@1", "props": { "link": url("a"), "items": [
                    { "id": "1" }, { "id": "2", "link": url("b") },
                ] } }),
                vec!["a", "b"],
            ),
            (
                json!({ "id": "b", "type": "activities@1", "props": {
                    "query": { "source": "activities" }, "link": url("a"),
                } }),
                vec!["a"],
            ),
        ];
        for (value, expected) in cases {
            assert_eq!(urls(&block(value.clone())), expected, "{value}");
        }
    }
}
