//! The feeds an app snapshot needs: what its screens show, and what the screens those lead to
//! read.
//!
//! A feed is needed when a block names it, and with it every feed [`READS`] says showing its
//! items also reads, and so on. A block names a feed with:
//!
//! - its query: the query's source, `collection:<key>` for a custom collection, none for `pages`
//!   (the apps sync no pages);
//! - a link to an item (`entity`): the item's feed, whose detail screen the link opens;
//! - a link to a form, or being a `form@1` block: `forms`, which says the form is public and
//!   holds its title and its button's label;
//! - being a `map@1` block or the `map` variant of `places@1`: `maps`;
//! - being a `promo@1` block: `promos`, unless a kill switch turns the block off;
//! - being a `tickets@1` block in its `sale` style: `ticket-types`, the types it lists.
//!
//! `ticket-types` is also needed while the event sells (`event.ticketsUrl`) and `sessions` is:
//! a session's screen sells its tickets in a sheet that names the types.
//!
//! `promos` is also needed whenever a feed of [`SLOTS`] is: their lists and their items' screens
//! are slots. `media` always is: every picture resolves through it.

use std::collections::BTreeSet;

use openodeon_core::generated::{
    Block, DataQuery, LayoutSnapshot, LinkTarget, LinkTargetEntity, LinkTargetKind, PromoBlock,
    QuerySource,
};

use super::round::{COLLECTIONS, CUSTOM_PREFIX, is_custom};

const SESSIONS: &str = "sessions";
const PARTICIPANTS: &str = "participants";
const ACTIVITIES: &str = "activities";
const ACTIVITY_TYPES: &str = "activity-types";
const PLACES: &str = "places";
const CATEGORIES: &str = "categories";
const SEASONS: &str = "seasons";
const TAGS: &str = "tags";
const PARTNERS: &str = "partners";
const ARTICLES: &str = "articles";
const FAQS: &str = "faqs";
const TICKET_TYPES: &str = "ticket-types";
const FORMS: &str = "forms";
const PROMOS: &str = "promos";
const MAPS: &str = "maps";
const MAP_FEATURES: &str = "map-features";
const MEDIA: &str = "media";

/// The order a round reads the needed feeds in. What the first screens list comes first, in the
/// order of the bundle's feeds (`packages/schema/src/bundle-feeds.json`) and of
/// [`super::round::EDITION_FEEDS`]; then what a tap opens (forms, promos, the map), the
/// collections' definitions, which a custom item is presented with, and `media`, the largest.
/// Custom collections (`collection:<key>`) follow, by key.
pub const ORDER: [&str; 18] = [
    SESSIONS,
    PARTICIPANTS,
    ACTIVITIES,
    ACTIVITY_TYPES,
    PLACES,
    CATEGORIES,
    SEASONS,
    TAGS,
    PARTNERS,
    ARTICLES,
    FAQS,
    TICKET_TYPES,
    FORMS,
    PROMOS,
    MAPS,
    MAP_FEATURES,
    COLLECTIONS,
    MEDIA,
];

/// What showing an item of a feed, in a block or on its detail screen, also reads. A custom
/// collection's items read `collections`, which holds their schema.
pub const READS: [(&str, &[&str]); 9] = [
    // A session's row and screen name its activities, place, category and participants.
    (
        SESSIONS,
        &[ACTIVITIES, PLACES, CATEGORIES, PARTICIPANTS, TAGS],
    ),
    // An activity's screen: its type's name, fields and roles, its participants, its sessions.
    (ACTIVITIES, &[ACTIVITY_TYPES, SESSIONS, PARTICIPANTS, TAGS]),
    // A participant's screen lists their activities and sessions.
    (PARTICIPANTS, &[SESSIONS, ACTIVITIES, PLACES, TAGS]),
    // A place's screen lists its sessions and shows the place on the map.
    (PLACES, &[SESSIONS, MAPS]),
    (PARTNERS, &[TAGS]),
    (FAQS, &[TAGS]),
    // A map draws its features, the places they stand for and their tags' icons.
    (MAPS, &[MAP_FEATURES, PLACES, TAGS]),
    (MAP_FEATURES, &[MAPS, PLACES, TAGS]),
    // What a promo's link opens: a form, a session, an activity, a participant, a place or an
    // article.
    (
        PROMOS,
        &[FORMS, SESSIONS, ACTIVITIES, PARTICIPANTS, PLACES, ARTICLES],
    ),
];

/// The feeds whose lists and items' screens are promo slots.
pub const SLOTS: [&str; 4] = [SESSIONS, ACTIVITIES, PARTICIPANTS, PLACES];

/// The kill switch of a block type: `block:<type>@<major>`.
const KILL_BLOCK: &str = "block:";

/// The feed a query reads: none for a source the apps do not sync, or a custom collection
/// without a key.
fn query_feed(query: &DataQuery) -> Option<String> {
    match &query.source {
        QuerySource::Custom => query
            .collection
            .as_deref()
            .filter(|key| !key.trim().is_empty())
            .map(|key| format!("{CUSTOM_PREFIX}{key}")),
        QuerySource::Pages | QuerySource::Unknown(_) => None,
        source => Some(source.as_str().to_string()),
    }
}

/// The feed a link's target is in: an item's, or `forms` for a link that names a form.
fn link_feed(link: &LinkTarget) -> Option<&'static str> {
    match link.kind {
        LinkTargetKind::Form => link
            .form_id
            .as_deref()
            .filter(|id| !id.is_empty())
            .map(|_| FORMS),
        LinkTargetKind::Entity => match link.entity.as_ref()? {
            LinkTargetEntity::Session => Some(SESSIONS),
            LinkTargetEntity::Activity => Some(ACTIVITIES),
            LinkTargetEntity::Participant => Some(PARTICIPANTS),
            LinkTargetEntity::Place => Some(PLACES),
            LinkTargetEntity::Article => Some(ARTICLES),
            LinkTargetEntity::Unknown(_) => None,
        },
        _ => None,
    }
}

/// Adds `feed` and everything showing its items reads.
fn add(out: &mut BTreeSet<String>, feed: &str) {
    if !out.insert(feed.to_string()) {
        return;
    }
    if let Some((_, reads)) = READS.iter().find(|(of, _)| *of == feed) {
        for read in *reads {
            add(out, read);
        }
    }
    if is_custom(feed) {
        add(out, COLLECTIONS);
    }
}

/// The feeds `snapshot` needs, in the order a round reads them ([`ORDER`]).
///
/// `map_targets`: the custom collections the stored map features stand for (`collection:<key>`;
/// any other name is ignored). They are needed while the snapshot needs `maps`: a map draws their
/// items. `linked`: the custom collections a link opened an item of, needed whatever the
/// snapshot shows.
pub fn needed_feeds(
    snapshot: &LayoutSnapshot,
    map_targets: &[String],
    linked: &[String],
) -> Vec<String> {
    let mut out = BTreeSet::new();
    add(&mut out, MEDIA);
    let promo_off = snapshot.kill_switches.iter().flatten().any(|k| {
        k.strip_prefix(KILL_BLOCK)
            .is_some_and(|t| t == PromoBlock::TYPE)
    });
    for block in snapshot.screens.iter().flat_map(|s| &s.blocks) {
        if let Some(feed) = block.query().and_then(query_feed) {
            add(&mut out, &feed);
        }
        for feed in block.links().into_iter().filter_map(link_feed) {
            add(&mut out, feed);
        }
        match block {
            Block::Map(_) => add(&mut out, MAPS),
            Block::Places(b) if b.variant.as_deref() == Some("map") => add(&mut out, MAPS),
            Block::Form(_) => add(&mut out, FORMS),
            Block::Promo(_) if !promo_off => add(&mut out, PROMOS),
            Block::Tickets(b) if b.variant.as_deref() == Some("sale") => {
                add(&mut out, TICKET_TYPES)
            }
            _ => {}
        }
    }
    if snapshot.event.tickets_url.is_some() && out.contains(SESSIONS) {
        add(&mut out, TICKET_TYPES);
    }
    if SLOTS.iter().any(|slot| out.contains(*slot)) {
        add(&mut out, PROMOS);
    }
    let draws_maps = out.contains(MAPS);
    let targets = map_targets.iter().filter(|_| draws_maps);
    for feed in targets.chain(linked).filter(|f| is_custom(f)) {
        add(&mut out, feed);
    }
    let rank = |feed: &str| ORDER.iter().position(|o| *o == feed).unwrap_or(ORDER.len());
    let mut feeds: Vec<String> = out.into_iter().collect();
    // The set is sorted by name, and the sort is stable: custom collections stay by key.
    feeds.sort_by_key(|feed| rank(feed));
    feeds
}
