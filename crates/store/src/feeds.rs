//! Feed pages: applying them, refilling a feed, and seeding from the app bundle.
//!
//! A page is merged by `openodeon-sync`'s rules: the store reads the current records of the ids
//! the page names, lets [`CollectionState::merge`] decide the new records and cursor, writes
//! those in one transaction with the search index, and then applies the same merge to the held
//! handle. The result is the state `applyFeed` gives for the same pages.
//!
//! A refill replaces a feed's records with a fresh full sync, atomically: pages go to `staged`
//! while the old records stay readable, and the last page (the first without `more`) swaps
//! them in. A refill starts when a full sync arrives from a newer feed
//! epoch (the server was restored: what the store holds may include records the restored server
//! no longer has, and a merge would keep them forever, since no tombstone ever comes for them),
//! or when the app asks for one ([`Store::start_refill`]).
//!
//! Cursors are opaque: the store compares them only in the order the server promises (length,
//! then bytes) and reads the epoch and whether a page is a full sync from the page's `epoch` and
//! `full`. It keeps the epoch each stored cursor came with.
//!
//! A page does not say which request it answers, so the app passes the edition and the `since`
//! it sent. A locale's feeds belong to the editions its stored snapshot reads. A page requested
//! for the edition the snapshot is of is applied under the page's feed name. One requested for
//! another edition the snapshot lists (`event.editions`) is applied under `<feed>@<edition>`,
//! unless its feed serves the same items in every edition (`openodeon_sync::editions`): that one
//! is held once, from the snapshot's edition, and the page is ignored. A page requested for any
//! other edition (one in flight when a new snapshot dropped the feeds, or a bundle's built for
//! another edition than the downloaded snapshot's) is ignored, as is any page before a snapshot
//! is stored. For the others, [`step`] decides what the page may do. Pages
//! that would break the store's invariant (its records are everything the server served up to
//! its cursor) are ignored: one from before a restore, a delta from beyond the cursor, or during
//! a refill a page that does not continue it. The property tests in `tests/props.rs` found each
//! of these cases.

use openodeon_sync::collection::Collection;
use openodeon_sync::editions::{edition_feed, is_wide_feed, split_edition_feed};
use openodeon_sync::feed::{CollectionState, Cursor, FeedResponse, Merge, Record};
use rusqlite::{Connection, OptionalExtension, params};
use sha2::{Digest, Sha256};

use crate::{Error, Result, Store, feed_key, lock, meta, search, set_meta, snapshot};

/// What [`Store::apply_feed`] did.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FeedApplied {
    /// The name the page's feed is held under: the page's own, or `<feed>@<edition>` for a page
    /// of another edition the snapshot lists.
    pub collection: String,
    /// The cursor to send as `since` for the next page (see [`Store::since`]).
    pub since: Option<String>,
    /// Records in the page.
    pub records: u32,
    /// Whether the feed's readable items changed.
    pub changed: bool,
    /// The feed is caught up: the page was the last one (it did not say `more`). False for an
    /// ignored page.
    pub done: bool,
    /// A refill is in progress after this page.
    pub refilling: bool,
    /// The page was not applied: it was requested for an edition the stored snapshot does not
    /// read, or answers an outdated request (see the module docs).
    pub ignored: bool,
}

/// A feed's row in `feeds`.
#[derive(Default)]
struct FeedRow {
    cursor: Option<Cursor>,
    epoch: Option<u64>,
    refilling: bool,
    staged: Option<Cursor>,
    staged_epoch: Option<u64>,
}

fn feed_row(conn: &Connection, locale: &str, collection: &str) -> Result<Option<FeedRow>> {
    Ok(conn
        .query_row(
            "SELECT cursor, epoch, refilling, staged_cursor, staged_epoch FROM feeds
             WHERE locale = ?1 AND collection = ?2",
            params![locale, collection],
            |r| {
                Ok(FeedRow {
                    cursor: r.get::<_, Option<String>>(0)?.map(Cursor),
                    epoch: r.get::<_, Option<i64>>(1)?.map(|e| e as u64),
                    refilling: r.get(2)?,
                    staged: r.get::<_, Option<String>>(3)?.map(Cursor),
                    staged_epoch: r.get::<_, Option<i64>>(4)?.map(|e| e as u64),
                })
            },
        )
        .optional()?)
}

#[derive(Clone, Copy, PartialEq)]
enum Table {
    Items,
    Staged,
}

impl Table {
    fn name(self) -> &'static str {
        match self {
            Table::Items => "items",
            Table::Staged => "staged",
        }
    }
}

fn record_of(data: Option<String>, deleted_at: Option<String>) -> Option<Record> {
    match (data, deleted_at) {
        (Some(d), _) => serde_json::from_str(&d).ok().map(Record::Live),
        (None, Some(at)) => Some(Record::Deleted(at)),
        (None, None) => None,
    }
}

/// The merge of `response` into the records `table` holds, from `cursor`.
fn plan(
    conn: &Connection,
    table: Table,
    locale: &str,
    collection: &str,
    cursor: Option<Cursor>,
    response: &FeedResponse,
) -> Result<Merge> {
    let mut current = CollectionState {
        cursor,
        ..CollectionState::default()
    };
    let mut stmt = conn.prepare(&format!(
        "SELECT data, deleted_at FROM {} WHERE locale = ?1 AND collection = ?2 AND id = ?3",
        table.name()
    ))?;
    for id in response.ids() {
        let row = stmt
            .query_row(params![locale, collection, id], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()?;
        if let Some(record) = row.and_then(|(d, t)| record_of(d, t)) {
            current.set_record(id.to_string(), record);
        }
    }
    Ok(current.merge(response))
}

/// Write a merge's records into `table`, and into the search index for `items`.
fn write(
    conn: &Connection,
    table: Table,
    locale: &str,
    collection: &str,
    merge: &Merge,
) -> Result<()> {
    let mut stmt = conn.prepare(&format!(
        "INSERT INTO {} (locale, collection, id, data, deleted_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (locale, collection, id)
         DO UPDATE SET data = excluded.data, deleted_at = excluded.deleted_at
         RETURNING {}",
        table.name(),
        if table == Table::Items { "rowid" } else { "0" }
    ))?;
    let mut indexer = match table {
        Table::Items => Some(search::Indexer::new(conn, collection)?),
        _ => None,
    };
    for (id, record) in &merge.records {
        let (data, deleted_at, item) = match record {
            Record::Live(item) => (Some(item.to_string()), None, Some(item)),
            Record::Deleted(at) => (None, Some(at.as_str()), None),
        };
        let rowid: i64 = stmt
            .query_row(params![locale, collection, id, data, deleted_at], |r| {
                r.get(0)
            })?;
        if let Some(indexer) = &mut indexer {
            indexer.index(rowid, item)?;
        }
    }
    Ok(())
}

/// Move a feed's staged records into `items`, replacing what it held.
fn swap(
    conn: &Connection,
    locale: &str,
    collection: &str,
    cursor: Option<&Cursor>,
    epoch: Option<u64>,
) -> Result<()> {
    search::unindex(conn, locale, Some(collection))?;
    let lc = params![locale, collection];
    conn.execute(
        "DELETE FROM items WHERE locale = ?1 AND collection = ?2",
        lc,
    )?;
    conn.execute(
        "INSERT INTO items (locale, collection, id, data, deleted_at)
         SELECT locale, collection, id, data, deleted_at FROM staged
         WHERE locale = ?1 AND collection = ?2",
        lc,
    )?;
    conn.execute(
        "DELETE FROM staged WHERE locale = ?1 AND collection = ?2",
        lc,
    )?;
    conn.execute(
        "UPDATE feeds SET cursor = ?3, epoch = ?4, refilling = 0, staged_cursor = NULL,
           staged_epoch = NULL
         WHERE locale = ?1 AND collection = ?2",
        params![
            locale,
            collection,
            cursor.map(|c| c.0.as_str()),
            epoch.map(|e| e as i64)
        ],
    )?;
    search::index_feed(conn, locale, collection)?;
    Ok(())
}

/// A feed's handle, from its stored records. A feed with no row is a fresh handle. The handle of
/// another edition's feed (`<feed>@<edition>`) is one of the feed itself: its queries name the
/// feed, and the store picks the edition.
pub(crate) fn load(conn: &Connection, locale: &str, collection: &str) -> Result<Collection> {
    let Some(row) = feed_row(conn, locale, collection)? else {
        return Ok(Collection::new());
    };
    let mut state = CollectionState {
        cursor: row.cursor,
        ..CollectionState::default()
    };
    let mut stmt = conn
        .prepare("SELECT id, data, deleted_at FROM items WHERE locale = ?1 AND collection = ?2")?;
    let rows = stmt.query_map(params![locale, collection], |r| {
        Ok((r.get::<_, String>(0)?, r.get(1)?, r.get(2)?))
    })?;
    for row in rows {
        let (id, data, deleted_at) = row?;
        if let Some(record) = record_of(data, deleted_at) {
            state.set_record(id, record);
        }
    }
    Ok(Collection::from_state(
        split_edition_feed(collection).0.to_string(),
        state,
    ))
}

/// Compare two epochs; `None` when either is unknown.
fn epoch_cmp(a: Option<u64>, b: Option<u64>) -> Option<std::cmp::Ordering> {
    Some(a?.cmp(&b?))
}

/// The epoch to keep with a merge's cursor: the page's when the cursor is the page's, else the
/// one held.
fn epoch_after(merge: &Merge, page: &FeedResponse, held: Option<u64>) -> Option<u64> {
    if merge.cursor.as_ref() == Some(&page.cursor) {
        page.epoch.or(held)
    } else {
        held
    }
}

/// What to do with a page.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Step {
    /// Merge into the feed's items.
    Merge,
    /// Merge into the refill in progress.
    Stage,
    /// Start the refill again with this page.
    StartRefill,
    Ignore,
}

/// The step for `page`, requested with `since`, given the feed's row.
///
/// The server answers a request without a cursor, or with one of another epoch, with a full
/// sync of its current epoch, and says so in `full`. So a page from a newer epoch than the store's is applied only if
/// it is such a full sync, and then starts a refill; a page from an older epoch than the store's
/// is from before a restore and is ignored. During a refill, the page that continues it
/// (requested from its cursor) is staged; any other answers an older request and is ignored,
/// unless it is a full sync of a newer epoch than the refill's.
fn step(row: &FeedRow, since: Option<&Cursor>, page: &FeedResponse) -> Step {
    use std::cmp::Ordering::{Greater, Less};
    let full_sync = since.is_none() || page.full;
    if epoch_cmp(page.epoch, row.epoch) == Some(Less) {
        return Step::Ignore;
    }
    if row.refilling {
        let held = if row.staged.is_some() {
            row.staged_epoch
        } else {
            row.epoch
        };
        return match epoch_cmp(page.epoch, row.staged_epoch) {
            Some(Less) => Step::Ignore,
            _ if full_sync && epoch_cmp(page.epoch, held) == Some(Greater) => Step::StartRefill,
            _ if since == row.staged.as_ref() => Step::Stage,
            _ => Step::Ignore,
        };
    }
    match epoch_cmp(page.epoch, row.epoch) {
        Some(Greater) if full_sync => Step::StartRefill,
        Some(Greater) => Step::Ignore,
        // A delta from beyond the feed's cursor would leave a gap: the cursor went back when a
        // refill swapped in a full sync older than what the feed held.
        _ if !full_sync && since > row.cursor.as_ref() => Step::Ignore,
        _ => Step::Merge,
    }
}

impl Store {
    /// The cursor to send as `since` for a feed: the refill's during a refill, else the feed's.
    /// `None` asks for a full sync.
    pub fn since(&self, locale: &str, collection: &str) -> Result<Option<String>> {
        let conn = lock(&self.writer);
        let row = feed_row(&conn, locale, collection)?.unwrap_or_default();
        let c = if row.refilling {
            row.staged
        } else {
            row.cursor
        };
        Ok(c.map(|c| c.0))
    }

    /// The feeds stored for a locale.
    pub fn collections(&self, locale: &str) -> Result<Vec<String>> {
        self.read(|c| {
            let mut stmt =
                c.prepare("SELECT collection FROM feeds WHERE locale = ?1 ORDER BY collection")?;
            let names = stmt
                .query_map([locale], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            Ok(names)
        })
    }

    /// Apply one feed page for `locale`: the response to a request for `edition` (the
    /// `edition` sent: [`Store::edition`], or the id of one of [`Store::editions`]) with `since`
    /// (as returned by [`Store::since`] for the name the feed is held under when the request was
    /// made); the page is the last one unless it says `more`. One transaction: records, search
    /// index and cursor, or nothing.
    /// A page that is not JSON or not a feed response is [`Error::InvalidInput`]; one in another
    /// protocol than this build's is [`Error::Protocol`].
    ///
    /// An ignored page (see the module docs) changes nothing and is not `done`: the app asks
    /// again from [`Store::since`], for an edition the stored snapshot still reads.
    pub fn apply_feed(
        &self,
        locale: &str,
        edition: Option<&str>,
        since: Option<&str>,
        page: &[u8],
    ) -> Result<FeedApplied> {
        let response: FeedResponse = serde_json::from_slice(page)
            .map_err(|e| Error::InvalidInput(format!("feed page: {e}")))?;
        response
            .check_proto()
            .map_err(|e| Error::Protocol(e.to_string()))?;
        let feed = response.collection.clone();
        let records = response.len() as u32;
        let last = !response.more;
        let mut conn = lock(&self.writer);
        let tx = conn.transaction()?;
        // Where the page goes: under its own name for the snapshot's edition, under
        // `<feed>@<edition>` for one the snapshot lists, nowhere for any other.
        let reads = self.editions_in(&tx, locale)?;
        let shown = reads
            .as_ref()
            .is_some_and(|e| e.shown.as_deref() == edition);
        let listed = !shown
            && !is_wide_feed(&feed)
            && edition.is_some_and(|id| reads.as_ref().is_some_and(|e| e.find(id).is_some()));
        let collection = if shown || reads.is_none() {
            feed.clone()
        } else {
            edition_feed(&feed, edition)
        };
        let row = feed_row(&tx, locale, &collection)?;
        let exists = row.is_some();
        let row = row.unwrap_or_default();
        let since = since.map(|s| Cursor(s.to_string()));
        let step = if shown || listed {
            step(&row, since.as_ref(), &response)
        } else {
            Step::Ignore
        };
        let ignored = step == Step::Ignore;
        let mut out = FeedApplied {
            collection: collection.clone(),
            since: None,
            records,
            changed: false,
            done: false,
            refilling: row.refilling,
            ignored,
        };
        if ignored {
            out.since = if row.refilling {
                row.staged
            } else {
                row.cursor
            }
            .map(|c| c.0);
            return Ok(out);
        }
        if !exists {
            tx.execute(
                "INSERT INTO feeds (locale, collection) VALUES (?1, ?2)",
                params![locale, collection],
            )?;
        }
        let mut handle_merge = None;
        if step != Step::Merge {
            let (staged, staged_epoch) = if step == Step::StartRefill {
                tx.execute(
                    "DELETE FROM staged WHERE locale = ?1 AND collection = ?2",
                    params![locale, collection],
                )?;
                (None, None)
            } else {
                (row.staged, row.staged_epoch)
            };
            let merge = plan(&tx, Table::Staged, locale, &collection, staged, &response)?;
            write(&tx, Table::Staged, locale, &collection, &merge)?;
            let epoch = epoch_after(&merge, &response, staged_epoch);
            if last {
                swap(&tx, locale, &collection, merge.cursor.as_ref(), epoch)?;
                out.changed = true;
            } else {
                tx.execute(
                    "UPDATE feeds SET refilling = 1, staged_cursor = ?3, staged_epoch = ?4
                     WHERE locale = ?1 AND collection = ?2",
                    params![
                        locale,
                        collection,
                        merge.cursor.as_ref().map(|c| c.0.as_str()),
                        epoch.map(|e| e as i64)
                    ],
                )?;
            }
            out.refilling = !last;
            out.since = merge.cursor.map(|c| c.0);
        } else {
            let merge = plan(
                &tx,
                Table::Items,
                locale,
                &collection,
                row.cursor,
                &response,
            )?;
            write(&tx, Table::Items, locale, &collection, &merge)?;
            let epoch = epoch_after(&merge, &response, row.epoch);
            tx.execute(
                "UPDATE feeds SET cursor = ?3, epoch = ?4 WHERE locale = ?1 AND collection = ?2",
                params![
                    locale,
                    collection,
                    merge.cursor.as_ref().map(|c| c.0.as_str()),
                    epoch.map(|e| e as i64)
                ],
            )?;
            out.changed = !merge.records.is_empty();
            out.since = merge.cursor.as_ref().map(|c| c.0.clone());
            handle_merge = Some(merge);
        }
        tx.commit()?;
        out.done = last;
        // The handle follows the committed state: the same merge, or a reload after a swap.
        match handle_merge {
            Some(merge) => {
                if let Some(h) = self.cached(locale, &collection) {
                    h.write()
                        .unwrap_or_else(|e| e.into_inner())
                        .apply_merge(&feed, merge)
                        .map_err(Error::from)?;
                }
            }
            None if out.changed => {
                let key = (locale.to_string(), collection.clone());
                self.evict(|k| *k != key);
            }
            None => {}
        }
        drop(conn);
        if out.changed {
            self.bump(&[feed_key(locale, &collection)]);
        }
        Ok(out)
    }

    /// Refill a feed of `locale` from a full sync, or every feed of the locale with `None`,
    /// those of the other editions the snapshot lists included (`<feed>@<edition>`).
    /// Its items stay readable until the refill completes. Not for the live channel's `resync`,
    /// which every reconnecting client receives and which means reading each feed from its cursor:
    /// a refill there would have a whole audience download full feeds at once instead of deltas.
    pub fn start_refill(&self, locale: &str, collection: Option<&str>) -> Result<()> {
        let mut conn = lock(&self.writer);
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM staged WHERE locale = ?1 AND (?2 IS NULL OR collection = ?2)",
            params![locale, collection],
        )?;
        tx.execute(
            "UPDATE feeds SET refilling = 1, staged_cursor = NULL, staged_epoch = NULL
             WHERE locale = ?1 AND (?2 IS NULL OR collection = ?2)",
            params![locale, collection],
        )?;
        tx.commit()?;
        Ok(())
    }

    /// Seed `locale` from the content bundled in the app: its snapshot and full feeds, each a
    /// complete feed response. Does nothing (returns false) if this bundle was already seeded
    /// for the locale. The snapshot replaces the stored one only when that one came from a
    /// bundle too. The feeds are applied as pages for the bundle snapshot's edition: they merge
    /// into what the store holds, so a newer synced record is kept, and are ignored when the
    /// stored snapshot is a downloaded one of another edition.
    pub fn seed(
        &self,
        locale: &str,
        bundle_id: &str,
        snapshot: &[u8],
        feeds: &[Vec<u8>],
    ) -> Result<bool> {
        let key = format!("seed:{locale}");
        if self.read(|c| meta(c, &key))?.as_deref() == Some(bundle_id) {
            return Ok(false);
        }
        let edition = snapshot::edition(&snapshot::parse(locale, snapshot)?);
        let current = self.snapshot(locale)?;
        if current
            .as_ref()
            .is_none_or(|s| s.source == snapshot::BUNDLE)
        {
            let name = hex(&Sha256::digest(snapshot));
            self.store_snapshot(locale, &name, snapshot, snapshot::BUNDLE)?;
        }
        for page in feeds {
            self.apply_feed(locale, edition.as_deref(), None, page)?;
        }
        set_meta(&lock(&self.writer), &key, Some(bundle_id))?;
        Ok(true)
    }

    /// The bundle last seeded for `locale`.
    pub fn seeded_bundle(&self, locale: &str) -> Result<Option<String>> {
        self.read(|c| meta(c, &format!("seed:{locale}")))
    }
}

pub(crate) fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}
