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
