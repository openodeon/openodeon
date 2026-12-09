//! Layout snapshots, one per locale.
//!
//! A downloaded snapshot replaces the stored one only once its bytes hash to its name (the
//! server names snapshots by the sha256 of their canonical JSON) and it parses as a snapshot of
//! that locale; otherwise the stored one, the last good one, stays.
//!
//! A locale's feeds belong to the editions its stored snapshot reads: the one it is of
//! (`event.editionId`), under their own names, and the others its blocks name (`event.editions`),
//! each under `<feed>@<edition id>` (`openodeon_sync::editions`). A feed page for any other
//! edition is ignored (`feeds.rs`). Storing a snapshot keeps that true, in the same transaction:
//! - a snapshot of another edition than the stored one clears the feeds held under their own
//!   names: their records belong to the old edition, and the next sync fills them from scratch;
//! - the feeds of an edition the new snapshot does not list are dropped, and those of one it
//!   still lists are kept;
//! - an edition that was listed and is now the snapshot's, or the reverse, is read again under
//!   its new names: what was held under the old ones is dropped by the two rules above.

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;
use sha2::{Digest, Sha256};

use std::collections::HashSet;
use std::sync::Arc;

use openodeon_core::generated::protocol::PROTOCOL_CURRENT;
use openodeon_sync::editions::split_edition_feed;

use crate::feeds::hex;
use crate::{Error, Result, Store, feed_key, lock, search, snapshot_key, stats};

/// `source` of a snapshot seeded from the app bundle.
pub const BUNDLE: &str = "bundle";
/// `source` of a downloaded snapshot.
pub const REMOTE: &str = "remote";

/// A stored snapshot.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct StoredSnapshot {
    /// The sha256 of `data`, hex.
    pub name: String,
    /// The snapshot as served.
    pub data: Vec<u8>,
    /// `bundle` or `remote`.
    pub source: String,
}

/// A snapshot of `locale`, parsed: [`Error::Rejected`] when it is not a JSON object, states
/// another protocol than this build's ([`PROTOCOL_CURRENT`]) or is for another locale.
pub(crate) fn parse(locale: &str, data: &[u8]) -> Result<Value> {
    let doc: Value = serde_json::from_slice(data)
        .map_err(|e| Error::Rejected(format!("snapshot is not JSON: {e}")))?;
    if !doc.is_object() {
        return Err(Error::Rejected("snapshot is not a JSON object".into()));
    }
    if let Some(p) = doc.get("proto")
        && p.as_u64() != Some(u64::from(PROTOCOL_CURRENT))
    {
        return Err(Error::Rejected(format!(
            "snapshot is in protocol {p}, this build speaks {PROTOCOL_CURRENT}"
        )));
    }
    if let Some(l) = doc.get("locale").and_then(Value::as_str)
        && l != locale
    {
        return Err(Error::Rejected(format!(
            "snapshot is for locale {l}, not {locale}"
        )));
    }
    Ok(doc)
}

/// The edition whose feeds a snapshot reads (`event.editionId`), `None` before the event has one.
pub(crate) fn edition(doc: &Value) -> Option<String> {
    doc.pointer("/event/editionId")
        .and_then(Value::as_str)
        .map(str::to_string)
}

/// Another edition of the event that the stored snapshot lists (`event.editions`): one a block's
/// query names.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Edition {
    pub id: String,
    /// Its name in the snapshot's locale.
    pub name: Option<String>,
    /// The IANA zone its days and local times are in.
    pub time_zone: String,
    /// Local time (`HH:MM`) at which its festival days start.
    pub day_starts_at: String,
    pub starts_on: Option<String>,
    pub ends_on: Option<String>,
}

/// The other editions a snapshot lists, the latest first: by first day, one without dates last,
/// then by id. The order an item is looked for in ([`Store::find_item`]), and the website's
/// (`listedEditions`).
pub(crate) fn listed(doc: &Value) -> Vec<Edition> {
    let text = |v: &Value, key: &str| v.get(key).and_then(Value::as_str).map(str::to_string);
    let mut out: Vec<Edition> = doc
        .pointer("/event/editions")
        .and_then(Value::as_object)
        .into_iter()
        .flatten()
        .map(|(id, e)| Edition {
            id: id.clone(),
            name: text(e, "name"),
            time_zone: text(e, "timeZone").unwrap_or_else(|| "UTC".into()),
            day_starts_at: text(e, "dayStartsAt").unwrap_or_else(|| "00:00".into()),
            starts_on: text(e, "startsOn"),
            ends_on: text(e, "endsOn"),
        })
        .collect();
    out.sort_by(|a, b| b.starts_on.cmp(&a.starts_on).then_with(|| a.id.cmp(&b.id)));
    out
}

/// The editions the stored snapshot of a locale reads, kept parsed: queries and feed pages ask
/// for them, and parsing the snapshot each time would cost more than the call.
#[derive(Debug)]
pub(crate) struct Editions {
    /// The snapshot they were read from.
    snapshot: String,
    /// The edition the snapshot is of.
    pub shown: Option<String>,
    pub listed: Vec<Edition>,
}

impl Editions {
    fn of(snapshot: &str, doc: &Value) -> Editions {
        Editions {
            snapshot: snapshot.to_string(),
            shown: edition(doc),
            listed: listed(doc),
        }
    }

    pub fn find(&self, id: &str) -> Option<&Edition> {
        self.listed.iter().find(|e| e.id == id)
    }
}

/// The edition of the snapshot stored for `locale`: `None` when none is stored, `Some(None)`
/// when it names no edition.
pub(crate) fn stored_edition(conn: &Connection, locale: &str) -> Result<Option<Option<String>>> {
    Ok(conn
        .query_row(
            "SELECT edition_id FROM snapshots WHERE locale = ?1",
            [locale],
            |r| r.get(0),
        )
        .optional()?)
}

impl Store {
    /// The editions the snapshot stored for `locale` reads, as `conn` sees it now; `None` before
    /// one is stored. Parsed once per snapshot.
    pub(crate) fn editions_in(
        &self,
        conn: &Connection,
        locale: &str,
    ) -> Result<Option<Arc<Editions>>> {
        let name: Option<String> = conn
            .query_row(
                "SELECT name FROM snapshots WHERE locale = ?1",
                [locale],
                |r| r.get(0),
            )
            .optional()?;
        let Some(name) = name else {
            return Ok(None);
        };
        if let Some(held) = self.held_editions(locale)
            && held.snapshot == name
        {
            return Ok(Some(held));
        }
        let data: Vec<u8> = conn.query_row(
            "SELECT data FROM snapshots WHERE locale = ?1",
            [locale],
            |r| r.get(0),
        )?;
        let doc: Value = serde_json::from_slice(&data).unwrap_or(Value::Null);
        Ok(Some(self.hold_editions(locale, Editions::of(&name, &doc))))
    }

    fn held_editions(&self, locale: &str) -> Option<Arc<Editions>> {
        self.editions
            .read()
            .unwrap_or_else(|e| e.into_inner())
            .get(locale)
            .cloned()
    }

    fn hold_editions(&self, locale: &str, editions: Editions) -> Arc<Editions> {
        let held = Arc::new(editions);
        self.editions
            .write()
            .unwrap_or_else(|e| e.into_inner())
            .insert(locale.to_string(), held.clone());
        held
    }

    /// The editions the stored snapshot of `locale` reads, for a query: those held, else read.
    pub(crate) fn editions_of(&self, locale: &str) -> Result<Option<Arc<Editions>>> {
        match self.held_editions(locale) {
            Some(held) => Ok(Some(held)),
            None => self.read(|c| self.editions_in(c, locale)),
        }
    }

    /// The other editions the stored snapshot of `locale` lists (`event.editions`), the latest
    /// first: those whose feeds a round also reads, each under `<feed>@<id>`. Empty before a
    /// snapshot is stored, and when no block names another edition.
    pub fn editions(&self, locale: &str) -> Result<Vec<Edition>> {
        Ok(self
            .editions_of(locale)?
            .map(|e| e.listed.clone())
            .unwrap_or_default())
    }

    /// The edition whose feeds the stored snapshot of `locale` reads (its `event.editionId`):
    /// what to send as `edition` for its feeds, and to pass to [`Store::apply_feed`]. `None`
    /// before a snapshot is stored or while it names no edition.
    pub fn edition(&self, locale: &str) -> Result<Option<String>> {
        self.read(|c| Ok(stored_edition(c, locale)?.flatten()))
    }

    /// The stored snapshot of `locale`, or `None` before one is seeded or downloaded.
    pub fn snapshot(&self, locale: &str) -> Result<Option<StoredSnapshot>> {
        self.read(|c| {
            Ok(c.query_row(
                "SELECT name, data, source FROM snapshots WHERE locale = ?1",
                [locale],
                |r| {
                    Ok(StoredSnapshot {
                        name: r.get(0)?,
                        data: r.get(1)?,
                        source: r.get(2)?,
                    })
                },
            )
            .optional()?)
        })
    }

    /// The name of the stored snapshot of `locale`, to compare with the pointer's.
    pub fn snapshot_name(&self, locale: &str) -> Result<Option<String>> {
        self.read(|c| {
            Ok(c.query_row(
                "SELECT name FROM snapshots WHERE locale = ?1",
                [locale],
                |r| r.get(0),
            )
            .optional()?)
        })
    }

    /// Store a downloaded snapshot of `locale` named `name`. Fails with [`Error::Rejected`],
    /// keeping the stored snapshot, when the bytes do not hash to `name`, are not a JSON object,
    /// are in another protocol than this build's, or are for another locale. Returns whether the edition changed, which cleared the
    /// locale's feeds. The feeds of another edition are dropped when the snapshot no longer
    /// lists it, whatever is returned.
    pub fn put_snapshot(&self, locale: &str, name: &str, data: &[u8]) -> Result<bool> {
        let got = hex(&Sha256::digest(data));
        if !got.eq_ignore_ascii_case(name) {
            return Err(Error::Rejected(format!(
                "snapshot bytes hash to {got}, not {name}"
            )));
        }
        self.store_snapshot(locale, &got, data, REMOTE)
    }

    pub(crate) fn store_snapshot(
        &self,
        locale: &str,
        name: &str,
        data: &[u8],
        source: &str,
    ) -> Result<bool> {
        let doc = parse(locale, data)?;
        let edition = edition(&doc);
        let mut conn = lock(&self.writer);
        let tx = conn.transaction()?;
        let stored: Option<(String, Option<String>)> = tx
            .query_row(
                "SELECT name, edition_id FROM snapshots WHERE locale = ?1",
                [locale],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let edition_changed = stored.as_ref().is_some_and(|(_, e)| *e != edition);
        let editions = Editions::of(name, &doc);
        // What the new snapshot does not read: every feed held under its own name when the
        // edition changed, and the feeds of an edition it does not list.
        let cleared: Vec<String> = {
            let mut stmt = tx.prepare("SELECT collection FROM feeds WHERE locale = ?1")?;
            let held = stmt
                .query_map([locale], |r| r.get::<_, String>(0))?
                .collect::<rusqlite::Result<Vec<_>>>()?;
            held.into_iter()
                .filter(|c| match split_edition_feed(c).1 {
                    Some(id) => editions.find(id).is_none(),
                    None => edition_changed,
                })
                .collect()
        };
        for collection in &cleared {
            search::unindex(&tx, locale, Some(collection))?;
            for table in ["items", "staged", "feeds"] {
                tx.execute(
                    &format!("DELETE FROM {table} WHERE locale = ?1 AND collection = ?2"),
                    params![locale, collection],
                )?;
            }
        }
        tx.execute(
            "INSERT INTO snapshots (locale, name, data, edition_id, source)
             VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (locale) DO UPDATE SET name = excluded.name, data = excluded.data,
               edition_id = excluded.edition_id, source = excluded.source",
            params![locale, name, data, edition, source],
        )?;
        stats::snapshot_stored(&tx, &doc)?;
        tx.commit()?;
        self.hold_editions(locale, editions);
        if !cleared.is_empty() {
            let gone: HashSet<&str> = cleared.iter().map(String::as_str).collect();
            self.evict(|(l, c)| l != locale || !gone.contains(c.as_str()));
        }
        drop(conn);
        let changed = stored.is_none_or(|(n, _)| n != name);
        if changed || !cleared.is_empty() {
            let mut keys = vec![snapshot_key(locale)];
            keys.extend(cleared.iter().map(|c| feed_key(locale, c)));
            self.bump(&keys);
        }
        Ok(edition_changed)
    }
}
