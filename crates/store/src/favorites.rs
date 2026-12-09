//! Favorites: one entry per item, merged last-writer-wins by `openodeon-sync`. An item is named
//! `<kind>:<id>` (`session:<id>`, `activity:<id>`, `participant:<id>`, `place:<id>`, ...); the
//! store reads no kind, so a kind it does not know is kept and sent like any other.
//!
//! A local change is stored at `max(now, previous + 1)` so the item's clock never goes back,
//! with this install's device id, and stays pending until the server has it: until a merged
//! server response holds the same entry, or [`Store::ack_favorites`] confirms it was sent and
//! not changed since.

use std::collections::BTreeMap;

use openodeon_core::json::to_string;
use openodeon_sync::favorites::{self, Favorite};
use rusqlite::{Connection, OptionalExtension, params};

use crate::{Error, FAVORITES_KEY, Result, Store, lock, meta};

fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Favorite> {
    Ok(Favorite {
        item_id: r.get(0)?,
        favorite: r.get(1)?,
        updated_at: r.get(2)?,
        device_id: r.get(3)?,
    })
}

fn get(conn: &Connection, item_id: &str) -> Result<Option<Favorite>> {
    Ok(conn
        .query_row(
            "SELECT item_id, favorite, updated_at, device_id FROM favorites WHERE item_id = ?1",
            [item_id],
            row,
        )
        .optional()?)
}

fn put(conn: &Connection, f: &Favorite, pending: bool) -> Result<()> {
    conn.execute(
        "INSERT INTO favorites (item_id, favorite, updated_at, device_id, pending)
         VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (item_id) DO UPDATE SET favorite = excluded.favorite,
           updated_at = excluded.updated_at, device_id = excluded.device_id,
           pending = excluded.pending",
        params![f.item_id, f.favorite, f.updated_at, f.device_id, pending],
    )?;
    Ok(())
}

/// The greatest `updatedAt` the server accepts and serves: 2^53 - 1, the last integer a
/// JavaScript number holds exactly.
const MAX_UPDATED_AT: i64 = (1 << 53) - 1;

fn parse(json: &str, what: &str) -> Result<Vec<Favorite>> {
    serde_json::from_str(json).map_err(|e| Error::InvalidInput(format!("{what}: {e}")))
}

impl Store {
    /// Whether an item is a favorite.
    pub fn is_favorite(&self, item_id: &str) -> Result<bool> {
        self.read(|c| Ok(get(c, item_id)?.is_some_and(|f| f.favorite)))
    }

    /// The ids of favorite items, in id order.
    pub fn favorite_ids(&self) -> Result<Vec<String>> {
        self.read(|c| {
            let mut stmt =
                c.prepare("SELECT item_id FROM favorites WHERE favorite = 1 ORDER BY item_id")?;
            let ids = stmt
                .query_map([], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            Ok(ids)
        })
    }

    /// Every entry, un-favorites included, as a JSON array of `{ itemId, favorite, updatedAt,
    /// deviceId }` in id order.
    pub fn favorites(&self) -> Result<String> {
        self.read(|c| {
            let mut stmt = c.prepare(
                "SELECT item_id, favorite, updated_at, device_id FROM favorites ORDER BY item_id",
            )?;
            let all: Vec<Favorite> = stmt.query_map([], row)?.collect::<rusqlite::Result<_>>()?;
            Ok(to_string(&all))
        })
    }

    /// Mark an item as a favorite or not at `now_ms` (epoch ms, device clock). Needs a device id
    /// ([`Store::set_device_id`]).
    pub fn set_favorite(&self, item_id: &str, favorite: bool, now_ms: i64) -> Result<()> {
        let mut conn = lock(&self.writer);
        let tx = conn.transaction()?;
        let device_id = meta(&tx, "deviceId")?
            .ok_or_else(|| Error::InvalidInput("no device id: call set_device_id first".into()))?;
        let updated_at = match get(&tx, item_id)? {
            Some(prev) => now_ms.max(prev.updated_at.saturating_add(1)),
            None => now_ms,
        };
        let f = Favorite {
            item_id: item_id.to_string(),
            favorite,
            updated_at,
            device_id,
        };
        put(&tx, &f, true)?;
        tx.commit()?;
        drop(conn);
        self.bump(&[FAVORITES_KEY.to_string()]);
        Ok(())
    }

    /// Flip an item's favorite state. Returns the new state.
    pub fn toggle_favorite(&self, item_id: &str, now_ms: i64) -> Result<bool> {
        let favorite = !self.is_favorite(item_id)?;
        self.set_favorite(item_id, favorite, now_ms)?;
        Ok(favorite)
    }

    /// The pending entries, oldest change first, at most `limit`, as a JSON array to upload.
    pub fn pending_favorites(&self, limit: u32) -> Result<String> {
        self.read(|c| {
            let mut stmt = c.prepare(
                "SELECT item_id, favorite, updated_at, device_id FROM favorites
                 WHERE pending = 1 ORDER BY updated_at, item_id LIMIT ?1",
            )?;
            let all: Vec<Favorite> = stmt
                .query_map([limit], row)?
                .collect::<rusqlite::Result<_>>()?;
            Ok(to_string(&all))
        })
    }

    /// Mark sent entries (a JSON array as returned by [`Store::pending_favorites`]) as no longer
    /// pending, unless they changed since.
    pub fn ack_favorites(&self, sent: &str) -> Result<()> {
        let sent = parse(sent, "sent")?;
        let mut conn = lock(&self.writer);
        let tx = conn.transaction()?;
        for f in &sent {
            tx.execute(
                "UPDATE favorites SET pending = 0 WHERE item_id = ?1 AND favorite = ?2
                 AND updated_at = ?3 AND device_id = ?4",
                params![f.item_id, f.favorite, f.updated_at, f.device_id],
            )?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Merge the server's favorites (a JSON array of `{ itemId, favorite, updatedAt, deviceId }`)
    /// last-writer-wins. A local entry the server holds as is stops being pending; one that
    /// loses is replaced. Returns whether any item's state changed. An `updatedAt` above 2^53 - 1,
    /// which the server never serves, is [`Error::InvalidInput`] and nothing is merged.
    pub fn merge_favorites(&self, remote: &str) -> Result<bool> {
        let remote = parse(remote, "remote")?;
        if let Some(f) = remote.iter().find(|f| f.updated_at > MAX_UPDATED_AT) {
            return Err(Error::InvalidInput(format!(
                "remote: updatedAt {} of {} is above 2^53 - 1",
                f.updated_at, f.item_id
            )));
        }
        let mut conn = lock(&self.writer);
        let tx = conn.transaction()?;
        let local: BTreeMap<String, Favorite> = {
            let mut stmt =
                tx.prepare("SELECT item_id, favorite, updated_at, device_id FROM favorites")?;
            stmt.query_map([], row)?
                .map(|f| f.map(|f| (f.item_id.clone(), f)))
                .collect::<rusqlite::Result<_>>()?
        };
        let local_list: Vec<Favorite> = local.values().cloned().collect();
        let mut changed = false;
        for f in favorites::merge(&local_list, &remote) {
            match local.get(&f.item_id) {
                Some(l) if *l == f => {
                    if remote.contains(&f) {
                        tx.execute(
                            "UPDATE favorites SET pending = 0 WHERE item_id = ?1",
                            [&f.item_id],
                        )?;
                    }
                }
                l => {
                    changed |= l.map_or(f.favorite, |l| l.favorite != f.favorite);
                    put(&tx, &f, false)?;
                }
            }
        }
        tx.commit()?;
        drop(conn);
        if changed {
            self.bump(&[FAVORITES_KEY.to_string()]);
        }
        Ok(changed)
    }
}
