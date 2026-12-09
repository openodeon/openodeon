//! A stateful handle on one synced collection, for callers that resolve many queries over the
//! same items.
//!
//! The stateless entry points take the whole item list as JSON on every call, and parsing it
//! is most of the cost of a `resolveQuery`. A [`Collection`] keeps the collection's sync state
//! parsed between calls, along with the fields the resolver reads ([`ItemKeys`]). Applying a
//! feed response parses only that response.
//!
//! Semantics are those of the stateless functions:
//! - [`Collection::apply_feed`] merges a response exactly as [`CollectionState::apply`] does,
//!   and [`Collection::state_json`] is what `applyFeed` returns for the same responses.
//! - [`Collection::resolve`] returns what `resolveQuery` returns over the live items in
//!   **ascending id order** (ids compared as UTF-8 bytes, the order of the state's `items`
//!   map). That is the array apps build from an `applyFeed` state today: the iOS app sorts the
//!   ids, and the website takes `Object.values` of the parsed map, which keeps that order for
//!   ids that are not array indices (decimal integers below 2^32 - 1; JavaScript lists those
//!   first). Server ids are UUIDs.
//!
//! A handle holds one collection. Its name comes from the persisted state or from the first
//! response applied, and a response for another collection is an error. A query resolves only
//! against the handle of its source's feed (`sessions` for `source: "sessions"`,
//! `collection:<key>` for `source: "custom", collection: "<key>"`); against any other handle it
//! resolves to an empty list, as an unknown source does. An app keeps one handle per feed.

use std::collections::BTreeMap;

use openodeon_core::Error;
use openodeon_core::json::{parse, to_string};
use openodeon_core::query::{self, DataQuery, ItemKeys, ResolveContext, Source};
use serde::Serialize;

use crate::feed::{CollectionState, FeedResponse, Merge, SyncState};

/// One collection's sync state, kept parsed, with each live item's [`ItemKeys`].
#[derive(Debug, Clone, Default)]
pub struct Collection {
    name: Option<String>,
    state: CollectionState,
    /// Same ids as `state.items`, so the two maps iterate in step.
    keys: BTreeMap<String, ItemKeys>,
}

/// Serializes like a [`SyncState`] holding this one collection, without cloning it.
#[derive(Serialize)]
struct StateRef<'a> {
    collections: BTreeMap<&'a str, &'a CollectionState>,
}

fn invalid_json(what: &str, e: serde_json::Error) -> Error {
    Error::InvalidJson(format!("{what}: {e}"))
}

/// An item's resolver keys. A handle for a feed that is no known source never resolves, so its
/// keys are never read; they are computed as for sessions.
fn keys_of(item: &serde_json::Value, source: Option<&Source>) -> ItemKeys {
    ItemKeys::for_source(item, source.unwrap_or(&Source::Sessions))
}

impl Collection {
    /// An empty collection, as on a fresh install.
    pub fn new() -> Collection {
        Collection::default()
    }

    /// Load a state returned by `applyFeed` or [`Collection::state_json`]. An empty string is a
    /// fresh state. A state holding more than one collection is an error.
    pub fn from_state_json(json: &str) -> Result<Collection, Error> {
        if json.trim().is_empty() {
            return Ok(Collection::new());
        }
        let state: SyncState = serde_json::from_str(json).map_err(|e| invalid_json("state", e))?;
        if state.collections.len() > 1 {
            return Err(Error::InvalidInput(
                "state holds more than one collection".into(),
            ));
        }
        let Some((name, state)) = state.collections.into_iter().next() else {
            return Ok(Collection::new());
        };
        Ok(Collection::from_state(name, state))
    }

    /// A handle on the state of the feed `name`, read from elsewhere (the offline store).
    pub fn from_state(name: String, state: CollectionState) -> Collection {
        let source = Source::from_feed_name(&name);
        let keys = state
            .items
            .iter()
            .map(|(id, item)| (id.clone(), keys_of(item, source.as_ref())))
            .collect();
        Collection {
            name: Some(name),
            state,
            keys,
        }
    }

    /// The held state.
    pub fn state(&self) -> &CollectionState {
        &self.state
    }

    /// Apply a [`Merge`] worked out (by [`CollectionState::merge`]) from this handle's state for
    /// a response of the feed `name`. A handle holding another feed is left unchanged and the
    /// call is an error.
    pub fn apply_merge(&mut self, name: &str, merge: Merge) -> Result<(), Error> {
        self.check_name(name)?;
        let ids: Vec<String> = merge.records.keys().cloned().collect();
        self.state.apply_merge(merge);
        self.refresh_keys(ids.iter().map(String::as_str));
        Ok(())
    }

    fn check_name(&mut self, collection: &str) -> Result<(), Error> {
        match &self.name {
            Some(name) if name != collection => Err(Error::InvalidInput(format!(
                "response is for collection `{collection}`, this handle holds `{name}`"
            ))),
            Some(_) => Ok(()),
            None => {
                self.name = Some(collection.to_string());
                Ok(())
            }
        }
    }

    /// Recompute the keys of `ids` from the held items.
    fn refresh_keys<'a>(&mut self, ids: impl Iterator<Item = &'a str>) {
        let source = self.source();
        for id in ids {
            match self.state.items.get(id) {
                Some(item) => {
                    self.keys
                        .insert(id.to_string(), keys_of(item, source.as_ref()));
                }
                None => {
                    self.keys.remove(id);
                }
            }
        }
    }

    /// The state in `applyFeed`'s format, to persist and load back with
    /// [`Collection::from_state_json`] (or pass to `applyFeed`).
    pub fn state_json(&self) -> String {
        let collections = self
            .name
            .as_deref()
            .map(|n| (n, &self.state))
            .into_iter()
            .collect();
        to_string(&StateRef { collections })
    }

    /// Merge one feed response, as `applyFeed` does. Returns the cursor after the merge, which
    /// stays the held one when the response's cursor is older. A response in another protocol
    /// than this build's ([`FeedResponse::check_proto`]) is an error and changes nothing.
    pub fn apply_feed(&mut self, response: &str) -> Result<String, Error> {
        let response: FeedResponse =
            serde_json::from_str(response).map_err(|e| invalid_json("response", e))?;
        response.check_proto()?;
        self.check_name(&response.collection)?;
        self.state.apply(&response);
        self.refresh_keys(response.ids().into_iter());
        // `apply` always leaves a cursor: the response's, or a newer one already held.
        Ok(self.cursor().unwrap_or_default().to_string())
    }

    /// `resolveQuery(query, items, context)` over the live items in ascending id order, when
    /// the query's source is this handle's collection; an empty list otherwise.
    pub fn resolve(&self, query: &str, context: &str) -> Result<String, Error> {
        let q = DataQuery::from_json(&parse(query)?);
        let ctx = ResolveContext::from_json(&parse(context)?)?;
        if q.source.is_none() || q.source != self.source() {
            return Ok("[]".into());
        }
        let items = self.state.items.iter().zip(&self.keys).map(|(item, keys)| {
            debug_assert_eq!(item.0, keys.0);
            (item.1, keys.1)
        });
        Ok(to_string(&query::resolve_keyed(&q, items, &ctx)))
    }

    /// The feed this handle holds (`sessions`, `collection:<key>`), or `None` before the first
    /// response.
    pub fn name(&self) -> Option<&str> {
        self.name.as_deref()
    }

    fn source(&self) -> Option<Source> {
        self.name.as_deref().and_then(Source::from_feed_name)
    }

    /// Number of live items.
    pub fn len(&self) -> usize {
        self.state.items.len()
    }

    pub fn is_empty(&self) -> bool {
        self.state.items.is_empty()
    }

    /// The cursor to send as `since`, or `None` before the first response.
    pub fn cursor(&self) -> Option<&str> {
        self.state.cursor.as_ref().map(|c| c.0.as_str())
    }
}
