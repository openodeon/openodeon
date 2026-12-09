//! The install's claimed tickets (G3): what `GET /v1/devices/{id}/tickets` answers, kept so the
//! app shows each ticket and draws its QR code without a connection.
//!
//! A ticket is stored as the server's JSON object, as it came, so a field the server adds reaches
//! the app without a change here. The store reads only `id` (required), `sessionId` (or
//! `session.id`) and `state` out of it, to list a session's tickets, and `updatedAt` when present,
//! so an older copy never replaces a newer one. Tickets keep the server's order.
//!
//! Feed resets and refills leave the tickets alone. A file the store rebuilt (see
//! [`Store::recovery`]) starts without them: the app restores them from the server.

use rusqlite::{Connection, OptionalExtension, params};
use serde_json::Value;

use crate::{Error, Result, Store, lock};

const TICKETS_KEY: &str = "tickets";

/// One claimed ticket.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ClaimedTicket {
    pub id: String,
    pub session_id: Option<String>,
    pub state: Option<String>,
    /// The server's JSON object for it.
    pub data: String,
}

struct Parsed {
    id: String,
    session_id: Option<String>,
    state: Option<String>,
    updated_at: Option<String>,
    data: String,
}

fn parse_one(v: &Value) -> Result<Parsed> {
    let o = v
        .as_object()
        .ok_or_else(|| Error::InvalidInput("a ticket is a JSON object".into()))?;
    let id = o
        .get("id")
        .and_then(Value::as_str)
        .filter(|s| !s.is_empty())
        .ok_or_else(|| Error::InvalidInput("a ticket has a string `id`".into()))?;
    let session_id = o
        .get("sessionId")
        .and_then(Value::as_str)
        .or_else(|| o.get("session")?.get("id")?.as_str());
    let text = |k: &str| o.get(k).and_then(Value::as_str).map(str::to_string);
    Ok(Parsed {
        id: id.to_string(),
        session_id: session_id.map(str::to_string),
        state: text("state"),
        updated_at: text("updatedAt"),
        data: openodeon_core::json::to_string(v),
    })
}

/// The tickets of an answer: a JSON array, or an object holding one as `tickets` or `items`.
fn parse_all(json: &str) -> Result<Vec<Parsed>> {
    let v: Value =
        serde_json::from_str(json).map_err(|e| Error::InvalidInput(format!("tickets: {e}")))?;
    let list = match &v {
        Value::Array(a) => a,
        Value::Object(o) => match o.get("tickets").or_else(|| o.get("items")) {
            Some(Value::Array(a)) => a,
            _ => {
                return Err(Error::InvalidInput(
                    "tickets: an array, or an object with `tickets` or `items`".into(),
                ));
            }
        },
        _ => return Err(Error::InvalidInput("tickets: not an array".into())),
    };
    list.iter().map(parse_one).collect()
}

fn insert(conn: &Connection, t: &Parsed, position: i64) -> Result<()> {
    conn.execute(
        "INSERT INTO tickets (id, session_id, state, position, data) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (id) DO UPDATE SET session_id = excluded.session_id,
           state = excluded.state, data = excluded.data",
        params![t.id, t.session_id, t.state, position, t.data],
    )?;
    Ok(())
}

fn rows(conn: &Connection, session_id: Option<&str>) -> Result<Vec<ClaimedTicket>> {
    let map = |r: &rusqlite::Row<'_>| {
        Ok(ClaimedTicket {
            id: r.get(0)?,
            session_id: r.get(1)?,
            state: r.get(2)?,
            data: r.get(3)?,
        })
    };
    let out = match session_id {
        Some(s) => conn
            .prepare(
                "SELECT id, session_id, state, data FROM tickets WHERE session_id = ?1
                 ORDER BY position, id",
            )?
            .query_map([s], map)?
            .collect::<rusqlite::Result<_>>()?,
        None => conn
            .prepare("SELECT id, session_id, state, data FROM tickets ORDER BY position, id")?
            .query_map([], map)?
            .collect::<rusqlite::Result<_>>()?,
    };
    Ok(out)
}

impl Store {
    /// Replace every claimed ticket with the server's answer (`GET /v1/devices/{id}/tickets`: a
    /// JSON array of tickets, or an object holding it as `tickets` or `items`). Each ticket is a
    /// JSON object with a string `id`. Returns how many are held. Throws `InvalidInput`, keeping
    /// what is held, for anything else.
    pub fn replace_tickets(&self, answer: &str) -> Result<u32> {
        let all = parse_all(answer)?;
        let mut conn = lock(&self.writer);
        let tx = conn.transaction()?;
        tx.execute("DELETE FROM tickets", [])?;
        for (i, t) in all.iter().enumerate() {
            insert(&tx, t, i as i64)?;
        }
        tx.commit()?;
        drop(conn);
        self.bump(&[TICKETS_KEY.to_string()]);
        Ok(all.len() as u32)
    }

    /// Add or replace one ticket (a claim's or a booking's answer), a JSON object with a string
    /// `id`. A ticket held with a later `updatedAt` is kept. A new one goes last. Returns whether
    /// anything changed.
    pub fn upsert_ticket(&self, ticket: &str) -> Result<bool> {
        let v: Value = serde_json::from_str(ticket)
            .map_err(|e| Error::InvalidInput(format!("ticket: {e}")))?;
        let t = parse_one(&v)?;
        let mut conn = lock(&self.writer);
        let tx = conn.transaction()?;
        let held: Option<(String, i64)> = tx
            .query_row(
                "SELECT data, position FROM tickets WHERE id = ?1",
                [&t.id],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()?;
        let position = match &held {
            Some((data, position)) => {
                let held_at = serde_json::from_str::<Value>(data)
                    .ok()
                    .and_then(|v| v.get("updatedAt")?.as_str().map(str::to_string));
                if *data == t.data
                    || matches!((&held_at, &t.updated_at), (Some(h), Some(n)) if h > n)
                {
                    return Ok(false);
                }
                *position
            }
            None => tx.query_row(
                "SELECT coalesce(max(position) + 1, 0) FROM tickets",
                [],
                |r| r.get(0),
            )?,
        };
        insert(&tx, &t, position)?;
        tx.commit()?;
        drop(conn);
        self.bump(&[TICKETS_KEY.to_string()]);
        Ok(true)
    }

    /// Every claimed ticket, in the server's order.
    pub fn tickets(&self) -> Result<Vec<ClaimedTicket>> {
        self.read(|c| rows(c, None))
    }

    /// The claimed tickets of one session, in the server's order.
    pub fn session_tickets(&self, session_id: &str) -> Result<Vec<ClaimedTicket>> {
        self.read(|c| rows(c, Some(session_id)))
    }

    /// Forget every claimed ticket.
    pub fn clear_tickets(&self) -> Result<()> {
        lock(&self.writer).execute("DELETE FROM tickets", [])?;
        self.bump(&[TICKETS_KEY.to_string()]);
        Ok(())
    }

    /// Raised when the claimed tickets change.
    pub fn tickets_revision(&self) -> u64 {
        self.revision_of(TICKETS_KEY)
    }
}
