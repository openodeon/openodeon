//! Apply feed responses to local state.
//!
//! A response is `{ proto, collection, cursor, epoch, full, more, upserts, tombstones }`. Upserts
//! are items with an `id` and an `updatedAt` instant. Tombstones are `{ id, deletedAt }`. The
//! cursor is opaque: nothing is read out of it. `epoch` and `full` state what a client needs to
//! know about a restore (CONTRACT.md). `more` says the feed holds records after this page, however
//! many the page holds. `proto` is the protocol the response is in: a client asks in
//! [`PROTOCOL_CURRENT`] and refuses a response in any other ([`FeedResponse::check_proto`]).
//!
//! Per id, the state keeps the newest record seen, upsert or tombstone, ordered by:
//! 1. its time (`updatedAt` or `deletedAt`; a missing or unparseable time is oldest),
//! 2. then a tombstone beats an upsert at the same time,
//! 3. then, between two upserts at the same time, the greater canonical JSON wins (so the
//!    result never depends on arrival order).
//!
//! Tombstones are kept, so an older upsert arriving late cannot bring a deleted item back.
//! The cursor only moves forward: cursors compare by length, then byte by byte, the order the
//! server promises for the tokens it issues. A response with an older cursor
//! (late or duplicated) still merges its records but leaves the cursor alone.
//!
//! [`CollectionState::merge`] works out what a response would change without changing the
//! state, so a caller that keeps a durable copy (the offline store) can write the changes and
//! then [`CollectionState::apply_merge`] them; the result is the state [`CollectionState::apply`]
//! gives.

use std::cmp::Ordering;
use std::collections::BTreeMap;

use openodeon_core::Error;
use openodeon_core::generated::protocol::PROTOCOL_CURRENT;
use openodeon_core::time::{self, Timestamp};
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

/// An opaque feed position issued by the server. JSON string or non-negative integer.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(transparent)]
pub struct Cursor(pub String);

impl<'de> Deserialize<'de> for Cursor {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        #[derive(Deserialize)]
        #[serde(untagged)]
        enum Raw {
            S(String),
            N(u64),
        }
        Ok(Cursor(match Raw::deserialize(d)? {
            Raw::S(s) => s,
            Raw::N(n) => n.to_string(),
        }))
    }
}

impl Ord for Cursor {
    fn cmp(&self, other: &Self) -> Ordering {
        self.0
            .len()
            .cmp(&other.0.len())
            .then_with(|| self.0.as_bytes().cmp(other.0.as_bytes()))
    }
}

impl PartialOrd for Cursor {
    fn partial_cmp(&self, other: &Self) -> Option<Ordering> {
        Some(self.cmp(other))
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Tombstone {
    pub id: String,
    pub deleted_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FeedResponse {
    pub proto: u32,
    pub collection: String,
    pub cursor: Cursor,
    /// The feed epoch the cursor belongs to, which `odeon restore` raises. Absent from a
    /// response that does not state it, which then never starts a refill in the offline store.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub epoch: Option<u64>,
    /// The response reads the feed from the start: the request had no cursor, or one of another
    /// epoch.
    #[serde(default)]
    pub full: bool,
    /// The feed holds records after this page: ask again from `cursor`. False on the last page,
    /// whatever its size.
    #[serde(default)]
    pub more: bool,
    #[serde(default)]
    pub upserts: Vec<Value>,
    #[serde(default)]
    pub tombstones: Vec<Tombstone>,
}

/// One collection's local copy: live items and tombstones by id, and the feed cursor.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct CollectionState {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cursor: Option<Cursor>,
    #[serde(default)]
    pub items: BTreeMap<String, Value>,
    /// Deleted ids and their `deletedAt`.
    #[serde(default)]
    pub tombstones: BTreeMap<String, String>,
}

/// The record an id holds: a live item, or the `deletedAt` of its tombstone.
#[derive(Debug, Clone, PartialEq)]
pub enum Record {
    Live(Value),
    Deleted(String),
}

/// What merging one response changes in a collection: the new record of each id whose record
/// changes, and the cursor afterwards.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Merge {
    pub records: BTreeMap<String, Record>,
    pub cursor: Option<Cursor>,
}

/// Local state of every synced collection.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct SyncState {
    #[serde(default)]
    pub collections: BTreeMap<String, CollectionState>,
}

/// Version of one record, ordered as described in the module docs.
#[derive(PartialEq, Eq, PartialOrd, Ord)]
struct Version {
    at: Option<Timestamp>,
    tombstone: bool,
    canonical: String,
}

fn upsert_version(item: &Value) -> Version {
    Version {
        at: item
            .get("updatedAt")
            .and_then(Value::as_str)
            .and_then(time::parse_instant),
        tombstone: false,
        canonical: serde_json::to_string(item).unwrap_or_default(),
    }
}

fn tombstone_version(deleted_at: &str) -> Version {
    Version {
        at: time::parse_instant(deleted_at),
        tombstone: true,
        canonical: deleted_at.to_string(),
    }
}

impl CollectionState {
    fn current(&self, id: &str) -> Option<Version> {
        if let Some(d) = self.tombstones.get(id) {
            return Some(tombstone_version(d));
        }
        self.items.get(id).map(upsert_version)
    }

    fn upsert(&mut self, item: &Value) {
        let Some(id) = item.get("id").and_then(Value::as_str) else {
            return;
        };
        if self.current(id).is_some_and(|c| c >= upsert_version(item)) {
            return;
        }
        self.tombstones.remove(id);
        self.items.insert(id.to_string(), item.clone());
    }

    fn tombstone(&mut self, t: &Tombstone) {
        if self
            .current(&t.id)
            .is_some_and(|c| c >= tombstone_version(&t.deleted_at))
        {
            return;
        }
        self.items.remove(&t.id);
        self.tombstones.insert(t.id.clone(), t.deleted_at.clone());
    }

    /// Merge one response for this collection.
    pub fn apply(&mut self, response: &FeedResponse) {
        for item in &response.upserts {
            self.upsert(item);
        }
        for t in &response.tombstones {
            self.tombstone(t);
        }
        if self.cursor.as_ref().is_none_or(|c| *c < response.cursor) {
            self.cursor = Some(response.cursor.clone());
        }
    }

    /// The record `id` holds, if any.
    pub fn record(&self, id: &str) -> Option<Record> {
        if let Some(d) = self.tombstones.get(id) {
            return Some(Record::Deleted(d.clone()));
        }
        self.items.get(id).map(|i| Record::Live(i.clone()))
    }

    /// Set the record of `id`.
    pub fn set_record(&mut self, id: String, record: Record) {
        match record {
            Record::Live(item) => {
                self.tombstones.remove(&id);
                self.items.insert(id, item);
            }
            Record::Deleted(at) => {
                self.items.remove(&id);
                self.tombstones.insert(id, at);
            }
        }
    }

    /// What [`CollectionState::apply`] would change, without changing anything. Only the
    /// records of the ids the response names are read, so a caller holding the rest elsewhere
    /// can pass a state with just those (see [`FeedResponse::ids`]) and the cursor.
    pub fn merge(&self, response: &FeedResponse) -> Merge {
        let mut scratch = CollectionState {
            cursor: self.cursor.clone(),
            ..CollectionState::default()
        };
        let ids = response.ids();
        for id in &ids {
            if let Some(r) = self.record(id) {
                scratch.set_record(id.to_string(), r);
            }
        }
        scratch.apply(response);
        let records = ids
            .into_iter()
            .filter_map(|id| {
                let new = scratch.record(id)?;
                (self.record(id).as_ref() != Some(&new)).then(|| (id.to_string(), new))
            })
            .collect();
        Merge {
            records,
            cursor: scratch.cursor,
        }
    }

    /// Apply a [`Merge`] worked out from this state.
    pub fn apply_merge(&mut self, merge: Merge) {
        for (id, record) in merge.records {
            self.set_record(id, record);
        }
        self.cursor = merge.cursor;
    }
}

impl FeedResponse {
    /// An error unless the response is in the protocol this build speaks, [`PROTOCOL_CURRENT`]:
    /// the one its requests ask for. Records of another protocol may not mean what this build
    /// reads them as.
    pub fn check_proto(&self) -> Result<(), Error> {
        if self.proto == PROTOCOL_CURRENT {
            Ok(())
        } else {
            Err(Error::InvalidInput(format!(
                "response is in protocol {}, this build speaks {PROTOCOL_CURRENT}",
                self.proto
            )))
        }
    }

    /// The ids the response names, each once, in id order.
    pub fn ids(&self) -> std::collections::BTreeSet<&str> {
        self.upserts
            .iter()
            .filter_map(|i| i.get("id").and_then(Value::as_str))
            .chain(self.tombstones.iter().map(|t| t.id.as_str()))
            .collect()
    }

    /// Number of records (upserts and tombstones).
    pub fn len(&self) -> usize {
        self.upserts.len() + self.tombstones.len()
    }

    pub fn is_empty(&self) -> bool {
        self.upserts.is_empty() && self.tombstones.is_empty()
    }
}

impl SyncState {
    /// Merge a response into the state of its collection.
    pub fn apply(&mut self, response: &FeedResponse) {
        self.collections
            .entry(response.collection.clone())
            .or_default()
            .apply(response);
    }

    /// The cursor to send as `since` for a collection.
    pub fn cursor(&self, collection: &str) -> Option<&Cursor> {
        self.collections.get(collection)?.cursor.as_ref()
    }
}
