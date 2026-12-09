//! Favorites, merged last-writer-wins across devices.
//!
//! Each entry records the latest change to one item on one device. Two entries for the same
//! item are ordered by `updatedAt` (epoch ms), then `deviceId`, then `favorite` (true wins), and
//! the greater one is kept. That order is total, so merging is commutative, associative and
//! idempotent: every device ends with the same set, whatever order merges happen in.

use std::collections::BTreeMap;

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Favorite {
    pub item_id: String,
    /// `false` records an un-favorite, so it can win over an older `true` from another device.
    pub favorite: bool,
    /// Milliseconds since the Unix epoch, from the device clock.
    pub updated_at: i64,
    pub device_id: String,
}

impl Favorite {
    fn key(&self) -> (i64, &str, bool) {
        (self.updated_at, &self.device_id, self.favorite)
    }
}

/// Merge two favorite lists. The result holds one entry per item, sorted by `itemId`.
pub fn merge(a: &[Favorite], b: &[Favorite]) -> Vec<Favorite> {
    let mut out: BTreeMap<&str, &Favorite> = BTreeMap::new();
    for f in a.iter().chain(b) {
        out.entry(&f.item_id)
            .and_modify(|cur| {
                if f.key() > cur.key() {
                    *cur = f;
                }
            })
            .or_insert(f);
    }
    out.into_values().cloned().collect()
}
