//! Full-text search over the stored items of one locale, in the edition its snapshot is of.
//!
//! Each live item of a searchable feed has one row in the FTS5 table `search`, at the rowid of
//! its `items` row, with two columns: `title` (what names the item) and `body` (its longer
//! text). The tokenizer is `unicode61 remove_diacritics 2`, so case and accents are ignored on
//! both sides. Matching follows the server's list search: every word must match, the
//! last one as a prefix, so results narrow as the user types. Hits rank by bm25 with `title`
//! weighted ten times `body`.
//!
//! The generated Rust types carry no field metadata, so which fields are searched is the table
//! in [`fields`]. Changing it means raising [`FIELDS_VERSION`], which rebuilds the index when a
//! store is opened.

use openodeon_sync::editions::split_edition_feed;
use rusqlite::{Connection, Statement, params};
use serde_json::Value;

/// Version of [`fields`]. A store indexed under another version is reindexed on open.
pub const FIELDS_VERSION: &str = "3";

/// The `title` and `body` fields of a feed's items, or `None` when the feed is not searched.
/// A session is found by its served `title`, derived from its label, its first activity or its
/// headliners; what it presents is found in its own feed. Custom collection items
/// (`collection:<key>`) are searched by the top-level strings of `data`, as `title`. The feeds of
/// another edition than the snapshot's (`<feed>@<edition>`) are not searched: search finds what
/// the app shows now.
fn fields(collection: &str) -> Option<(&'static [&'static str], &'static [&'static str])> {
    if split_edition_feed(collection).1.is_some() {
        return None;
    }
    Some(match collection {
        "sessions" => (&["title"], &[]),
        "activities" => (&["title"], &["description"]),
        "participants" => (&["name", "sortName"], &["bio"]),
        "places" => (&["name"], &["description"]),
        "articles" => (&["title"], &["body"]),
        "faqs" => (&["question"], &["answer"]),
        // Scenery (a feature without a target) has its own name; a feature with a target has
        // none, and its target is found in its own feed.
        "map-features" => (&["name"], &[]),
        c if c.starts_with("collection:") => (&[], &[]),
        _ => return None,
    })
}

fn join(item: &Value, keys: &[&str]) -> String {
    keys.iter()
        .filter_map(|k| item.get(*k).and_then(Value::as_str))
        .collect::<Vec<_>>()
        .join(" ")
}

/// The `(title, body)` an item is indexed under, or `None` when its feed is not searched.
pub fn text(collection: &str, item: &Value) -> Option<(String, String)> {
    let (title, body) = fields(collection)?;
    if collection.starts_with("collection:") {
        let data = item.get("data").and_then(Value::as_object)?;
        let strings: Vec<&str> = data.values().filter_map(Value::as_str).collect();
        return Some((strings.join(" "), String::new()));
    }
    Some((join(item, title), join(item, body)))
}

/// Writes index rows of one feed, with its statements prepared once for all of them.
pub struct Indexer<'c> {
    /// `None` when the feed is not searched: it never has a row.
    statements: Option<(Statement<'c>, Statement<'c>)>,
    collection: &'c str,
}

impl<'c> Indexer<'c> {
    pub fn new(conn: &'c Connection, collection: &'c str) -> rusqlite::Result<Self> {
        let statements = match fields(collection) {
            None => None,
            Some(_) => Some((
                conn.prepare("DELETE FROM search WHERE rowid = ?1")?,
                conn.prepare("INSERT INTO search (rowid, title, body) VALUES (?1, ?2, ?3)")?,
            )),
        };
        Ok(Self {
            statements,
            collection,
        })
    }

    /// Replace the index row of an item: remove it, and add the live item's text.
    pub fn index(&mut self, rowid: i64, item: Option<&Value>) -> rusqlite::Result<()> {
        let Some((delete, insert)) = &mut self.statements else {
            return Ok(());
        };
        delete.execute([rowid])?;
        if let Some((title, body)) = item.and_then(|i| text(self.collection, i)) {
            insert.execute(params![rowid, title, body])?;
        }
        Ok(())
    }
}

/// Index every live item of one feed and locale (after its rows were replaced).
pub fn index_feed(conn: &Connection, locale: &str, collection: &str) -> rusqlite::Result<()> {
    if fields(collection).is_none() {
        return Ok(());
    }
    let mut indexer = Indexer::new(conn, collection)?;
    let mut stmt = conn.prepare(
        "SELECT rowid, data FROM items
         WHERE locale = ?1 AND collection = ?2 AND data IS NOT NULL",
    )?;
    let rows = stmt.query_map(params![locale, collection], |r| {
        Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?))
    })?;
    for row in rows {
        let (rowid, data) = row?;
        let item: Value = serde_json::from_str(&data).unwrap_or(Value::Null);
        indexer.index(rowid, Some(&item))?;
    }
    Ok(())
}

/// Remove the index rows of one feed and locale, or of every feed of the locale.
pub fn unindex(conn: &Connection, locale: &str, collection: Option<&str>) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM search WHERE rowid IN (
           SELECT rowid FROM items WHERE locale = ?1 AND (?2 IS NULL OR collection = ?2))",
        params![locale, collection],
    )?;
    Ok(())
}

/// Rebuild the whole index.
pub fn reindex(conn: &Connection) -> rusqlite::Result<()> {
    conn.execute("INSERT INTO search (search) VALUES ('delete-all')", [])?;
    let feeds: Vec<(String, String)> = conn
        .prepare("SELECT DISTINCT locale, collection FROM items")?
        .query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<_>>()?;
    for (locale, collection) in feeds {
        index_feed(conn, &locale, &collection)?;
    }
    Ok(())
}

/// The FTS5 query for what the user typed: each word quoted, the last one a prefix. `None` when
/// nothing searchable was typed.
pub fn match_expr(text: &str) -> Option<String> {
    let words: Vec<&str> = text
        .split_whitespace()
        .filter(|w| w.chars().any(char::is_alphanumeric))
        .collect();
    let last = words.len().checked_sub(1)?;
    let terms: Vec<String> = words
        .iter()
        .enumerate()
        .map(|(i, w)| {
            let quoted = format!("\"{}\"", w.replace('"', "\"\""));
            if i == last { quoted + "*" } else { quoted }
        })
        .collect();
    Some(terms.join(" "))
}

/// One search result.
#[derive(Debug, Clone, PartialEq)]
pub struct Hit {
    /// The feed the item is in (`sessions`, `collection:<key>`).
    pub collection: String,
    pub id: String,
    /// bm25 score: lower is a better match. Hits come sorted by it.
    pub rank: f64,
    /// The item JSON.
    pub item: String,
}

/// Search the live items of `locale`: at most `per_collection` hits per feed, best first, ties by
/// feed and id.
pub fn search(
    conn: &Connection,
    locale: &str,
    text: &str,
    per_collection: u32,
) -> rusqlite::Result<Vec<Hit>> {
    let Some(expr) = match_expr(text) else {
        return Ok(Vec::new());
    };
    let mut stmt = conn.prepare(
        "SELECT collection, id, data, rank FROM (
           SELECT i.collection, i.id, i.data, m.rank,
                  row_number() OVER (PARTITION BY i.collection ORDER BY m.rank, i.id) AS n
           FROM (SELECT rowid, bm25(search, 10.0, 1.0) AS rank FROM search
                 WHERE search MATCH ?1) AS m
           JOIN items AS i ON i.rowid = m.rowid
           WHERE i.locale = ?2 AND i.data IS NOT NULL
         ) WHERE n <= ?3
         ORDER BY rank, collection, id",
    )?;
    let rows = stmt.query_map(params![expr, locale, per_collection], |r| {
        Ok(Hit {
            collection: r.get(0)?,
            id: r.get(1)?,
            item: r.get(2)?,
            rank: r.get(3)?,
        })
    });
    match rows.and_then(|rows| rows.collect::<rusqlite::Result<Vec<Hit>>>()) {
        Ok(hits) => Ok(hits),
        // A query FTS5 cannot parse matches nothing rather than failing the search.
        Err(rusqlite::Error::SqliteFailure(_, Some(m))) if m.contains("fts5") => Ok(Vec::new()),
        Err(e) => Err(e),
    }
}
