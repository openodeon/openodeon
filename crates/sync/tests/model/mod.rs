//! The model feed server of the sync property tests, shared with the offline store's
//! (`crates/store/tests/props.rs` includes this file).
//!
//! It follows CONTRACT.md: every response, a first sync included, carries
//! the tombstones of the records it covers. Items leave public state and come back: a
//! hidden item is served as a tombstone, and comes back as an upsert with a later `updatedAt`
//! (the write that makes it public again). A restore (`odeon restore`) puts the server back to
//! an earlier state in a new feed epoch; a cursor of another epoch is answered as a full sync.
//!
//! Its cursors are opaque tokens that are not decimal integers, ordered like the server's (by
//! length, then bytes), so a client that parsed them would fail; responses state their `epoch`
//! and whether they are `full`.

#![allow(dead_code)]

use std::collections::BTreeMap;

use openodeon_sync::feed::{FeedResponse, SyncState};
use proptest::prelude::*;
use serde_json::{Value, json};

/// The feeds the model serves. The single-feed properties use the first one.
pub const FEEDS: [&str; 2] = ["sessions", "collection:stands"];
pub const COLLECTION: &str = FEEDS[0];

pub fn at(seq: u64) -> String {
    // One second per change, from 2027-07-01T00:00:00Z.
    let ms = 1_814_745_600_000 + seq as i64 * 1000;
    openodeon_core::time::from_epoch_ms(ms).unwrap().to_string()
}

/// Titles that tie when lowercased, and an empty one, so `sort: title` meets equal keys.
pub const TITLES: [&str; 4] = ["Aurora", "aurora", "Été", ""];

/// Gives a session the fields the resolver reads, chosen by `shape`: start and end on a
/// 30-minute grid over two days (sometimes missing or unparseable), or no time and a `day`;
/// one of two places, categories and tags; and sometimes a position.
pub fn add_session_fields(item: &mut Value, shape: u16) {
    let o = item.as_object_mut().unwrap();
    let start = 1_815_000_000_000i64 + (shape % 16) as i64 * 6 * 1_800_000;
    let time = |ms: i64| openodeon_core::time::from_epoch_ms(ms).unwrap().to_string();
    match shape / 16 % 4 {
        0 if shape & 1024 != 0 => {
            o.insert("day".into(), json!(format!("2027-07-{:02}", 8 + shape % 3)));
        }
        0 => {}
        1 => {
            o.insert("startsAt".into(), json!("not a time"));
            o.insert("endsAt".into(), json!(time(start)));
        }
        2 => {
            o.insert("startsAt".into(), json!(time(start)));
        }
        _ => {
            o.insert("startsAt".into(), json!(time(start)));
            o.insert(
                "endsAt".into(),
                json!(time(start + (1 + (shape % 3) as i64) * 1_800_000)),
            );
        }
    }
    if shape & 64 != 0 {
        o.insert("placeId".into(), json!(format!("pl{}", shape % 2)));
    }
    if shape & 128 != 0 {
        o.insert("categoryId".into(), json!(format!("tr{}", shape % 2)));
    }
    if shape & 256 != 0 {
        o.insert("position".into(), json!(shape % 3));
    }
    if shape & 512 != 0 {
        o.insert("tagIds".into(), json!([format!("tg{}", shape % 2)]));
    }
    // What is on: activities, participants with a billing, both or neither.
    if shape & 2048 != 0 {
        o.insert(
            "activityIds".into(),
            json!([format!("ac{}", shape % 2), "ac2"]),
        );
    }
    if shape & 4096 != 0 {
        let billing = ["headliner", "support"][(shape % 2) as usize];
        o.insert(
            "participants".into(),
            json!([{ "participantId": format!("pa{}", shape % 3), "billing": billing }]),
        );
    }
}

/// A custom collection item: `data` with a hall, a size and a list of days, and a position.
pub fn custom_item(id: &str, shape: u16) -> Value {
    let hall = ["A", "B"][(shape % 2) as usize];
    let days =
        [json!(["fri"]), json!(["sat"]), json!(["fri", "sat"])][(shape % 3) as usize].clone();
    let mut item = json!({
        "id": id,
        "collectionId": "c_stands",
        "data": { "hall": hall, "size": shape % 3, "days": days },
        "status": "published",
    });
    if shape & 256 != 0 {
        item["position"] = json!(shape / 4 % 3);
    }
    item
}

#[derive(Clone, Debug)]
pub enum Record {
    Live(Value),
    Deleted(String),
}

/// The latest record per id, with the change that produced it.
type Records = BTreeMap<String, (u64, Record)>;

/// A feed server for one feed: the latest record per id and the change sequence that produced
/// it, and the content of items that are out of public state.
pub struct Server {
    pub feed: &'static str,
    head: u64,
    records: Records,
    hidden: BTreeMap<String, Value>,
    /// The feed epoch, raised by a restore.
    pub epoch: u64,
    /// `records` and `hidden` after each change, for restores.
    history: Vec<(Records, BTreeMap<String, Value>)>,
}

impl Server {
    pub fn new(feed: &'static str) -> Server {
        Server {
            feed,
            head: 0,
            records: BTreeMap::new(),
            hidden: BTreeMap::new(),
            epoch: 0,
            history: Vec::new(),
        }
    }

    fn record_history(&mut self) {
        self.history
            .push((self.records.clone(), self.hidden.clone()));
    }

    /// Restore the state after an earlier change (or before the first) in a new epoch. Change
    /// numbers go on from the head, as transaction ids go on in the restored cluster.
    pub fn restore(&mut self, to: prop::sample::Index) {
        let i = to.index(self.history.len() + 1);
        (self.records, self.hidden) = match i {
            0 => Default::default(),
            i => self.history[i - 1].clone(),
        };
        self.epoch += 1;
    }

    /// A cursor at change `seq` of the current epoch.
    pub fn cursor(&self, seq: u64) -> String {
        format!("e{:04x}.{seq:012x}", self.epoch)
    }

    /// The change a cursor of the current epoch is at; `None` (a full sync) for none or another
    /// epoch's.
    pub fn seq_of(&self, cursor: Option<&str>) -> Option<u64> {
        let (epoch, seq) = decode(cursor?);
        (epoch == self.epoch).then_some(seq)
    }

    fn item(&self, id: &str, title: &str, shape: u16) -> Value {
        if self.feed == "sessions" {
            let mut item = json!({ "id": id, "title": title });
            add_session_fields(&mut item, shape);
            item
        } else {
            custom_item(id, shape)
        }
    }

    fn write(&mut self, id: &str, mut item: Value) {
        self.head += 1;
        item["updatedAt"] = json!(at(self.head));
        self.records
            .insert(id.into(), (self.head, Record::Live(item)));
        self.record_history();
    }

    fn tombstone(&mut self, id: &str) {
        self.head += 1;
        self.records
            .insert(id.into(), (self.head, Record::Deleted(at(self.head))));
        self.record_history();
    }

    /// A write. An edit to a hidden item keeps it hidden: the feed serves a newer tombstone.
    pub fn upsert(&mut self, id: &str, title: &str, shape: u16) {
        let item = self.item(id, title, shape);
        if self.hidden.contains_key(id) {
            self.hidden.insert(id.into(), item);
            self.tombstone(id);
        } else {
            self.write(id, item);
        }
    }

    pub fn delete(&mut self, id: &str) {
        self.hidden.remove(id);
        self.tombstone(id);
    }

    /// The item leaves public state (back to draft, or rescheduled into the future).
    pub fn hide(&mut self, id: &str) {
        if let Some((_, Record::Live(item))) = self.records.get(id) {
            let mut item = item.clone();
            item.as_object_mut().unwrap().remove("updatedAt");
            self.hidden.insert(id.into(), item);
            self.tombstone(id);
        }
    }

    /// The item is public again (published, or its `publishedAt` passed and the publishing
    /// job wrote the row): the same content as an upsert with a new `updatedAt`.
    pub fn show(&mut self, id: &str) {
        if let Some(item) = self.hidden.remove(id) {
            self.write(id, item);
        }
    }

    /// `GET /v1/feeds/<feed>?since=<cursor>`, at most `limit` records, oldest change first.
    pub fn response_from(&self, since: Option<&str>, limit: usize) -> FeedResponse {
        self.response_at(self.seq_of(since), limit)
    }

    /// The response from change `since` of the current epoch, 0 being the start.
    pub fn response(&self, since: u64, limit: usize) -> FeedResponse {
        self.response_at((since > 0).then_some(since), limit)
    }

    /// The response from change `since` of the current epoch, or a full sync for `None`.
    fn response_at(&self, since: Option<u64>, limit: usize) -> FeedResponse {
        let full = since.is_none();
        let since = since.unwrap_or(0);
        let mut changed: Vec<(&String, &(u64, Record))> = self
            .records
            .iter()
            .filter(|(_, (s, _))| *s > since)
            .collect();
        changed.sort_by_key(|(_, (s, _))| *s);
        let more = changed.len() > limit;
        changed.truncate(limit);
        let cursor = changed.last().map_or(self.head, |(_, (s, _))| *s);
        let mut upserts = Vec::new();
        let mut tombstones = Vec::new();
        for (id, (_, r)) in changed {
            match r {
                Record::Live(item) => upserts.push(item.clone()),
                Record::Deleted(d) => tombstones.push(json!({ "id": id, "deletedAt": d })),
            }
        }
        serde_json::from_value(json!({
            "proto": 1, "collection": self.feed, "cursor": self.cursor(cursor),
            "epoch": self.epoch, "full": full, "more": more,
            "upserts": upserts, "tombstones": tombstones,
        }))
        .unwrap()
    }

    pub fn live(&self) -> BTreeMap<&String, &Value> {
        self.records
            .iter()
            .filter_map(|(id, (_, r))| match r {
                Record::Live(v) => Some((id, v)),
                _ => None,
            })
            .collect()
    }
}

/// The epoch and change of a model cursor.
fn decode(cursor: &str) -> (u64, u64) {
    let (epoch, seq) = cursor[1..].split_once('.').unwrap();
    (
        u64::from_str_radix(epoch, 16).unwrap(),
        u64::from_str_radix(seq, 16).unwrap(),
    )
}

/// The change of a state's cursor, 0 without one. For the properties without restores.
pub fn since_of(state: &SyncState, feed: &str) -> u64 {
    state.cursor(feed).map_or(0, |c| decode(&c.0).1)
}

pub fn since(state: &SyncState) -> u64 {
    since_of(state, COLLECTION)
}

/// Page through the feed from the state's cursor until nothing is left.
pub fn catch_up(state: &mut SyncState, server: &Server, limit: usize) {
    loop {
        let r = server.response(since_of(state, server.feed), limit);
        let done = r.upserts.is_empty() && r.tombstones.is_empty();
        state.apply(&r);
        if done {
            return;
        }
    }
}

#[derive(Clone, Debug)]
pub enum Op {
    Upsert {
        feed: usize,
        id: u8,
        title: u8,
        /// Picks the fields the resolver reads; see `add_session_fields` and `custom_item`.
        shape: u16,
    },
    Delete {
        feed: usize,
        id: u8,
    },
    /// The item leaves public state: a tombstone.
    Hide {
        feed: usize,
        id: u8,
    },
    /// A hidden item is public again: an upsert with a later `updatedAt`.
    Show {
        feed: usize,
        id: u8,
    },
    /// Request from the current cursor, or from an older cursor this client held (a resume
    /// after a crash, or a retry of an earlier request).
    Request {
        feed: usize,
        stale: Option<prop::sample::Index>,
        limit: usize,
    },
    /// Deliver an in-flight response; `keep` leaves it in flight so it can arrive again.
    Deliver {
        which: prop::sample::Index,
        keep: bool,
    },
    /// Lose an in-flight response.
    Lose {
        which: prop::sample::Index,
    },
    /// The server is restored to an earlier state, in a new feed epoch.
    Restore {
        feed: usize,
        to: prop::sample::Index,
    },
    /// The client refills a feed (the live channel's `resync`). Store tests only.
    Refill {
        feed: usize,
    },
    /// The app restarts: the store is closed and opened again. Store tests only.
    Reopen,
}

/// Operations on the first `feeds` feeds.
pub fn op(feeds: usize) -> impl Strategy<Value = Op> {
    let feed = 0..feeds;
    prop_oneof![
        3 => (feed.clone(), 0u8..6, 0u8..4, any::<u16>())
            .prop_map(|(feed, id, title, shape)| Op::Upsert { feed, id, title, shape }),
        1 => (feed.clone(), 0u8..6).prop_map(|(feed, id)| Op::Delete { feed, id }),
        1 => (feed.clone(), 0u8..6).prop_map(|(feed, id)| Op::Hide { feed, id }),
        1 => (feed.clone(), 0u8..6).prop_map(|(feed, id)| Op::Show { feed, id }),
        2 => (feed, prop::option::of(any::<prop::sample::Index>()), 1usize..5)
            .prop_map(|(feed, stale, limit)| Op::Request { feed, stale, limit }),
        3 => (any::<prop::sample::Index>(), any::<bool>()).prop_map(|(which, keep)| Op::Deliver { which, keep }),
        1 => any::<prop::sample::Index>().prop_map(|which| Op::Lose { which }),
    ]
}

/// [`op`], plus restores, refills and restarts.
pub fn store_op(feeds: usize) -> impl Strategy<Value = Op> {
    prop_oneof![
        12 => op(feeds),
        1 => (0..feeds, any::<prop::sample::Index>()).prop_map(|(feed, to)| Op::Restore { feed, to }),
        1 => (0..feeds).prop_map(|feed| Op::Refill { feed }),
        1 => Just(Op::Reopen),
    ]
}

/// Apply a server-side op. Returns false for the ops that are not server changes.
pub fn change(servers: &mut [Server], op: &Op) -> bool {
    let id = |id: &u8| format!("i{id}");
    match op {
        Op::Upsert {
            feed,
            id: i,
            title,
            shape,
        } => servers[*feed].upsert(&id(i), TITLES[*title as usize], *shape),
        Op::Delete { feed, id: i } => servers[*feed].delete(&id(i)),
        Op::Hide { feed, id: i } => servers[*feed].hide(&id(i)),
        Op::Show { feed, id: i } => servers[*feed].show(&id(i)),
        Op::Restore { feed, to } => servers[*feed].restore(*to),
        _ => return false,
    }
    true
}

/// A DataQuery with each part present, absent or invalid, over the values `add_session_fields`
/// and `custom_item` use.
pub fn query() -> impl Strategy<Value = Value> {
    let source = prop_oneof![
        Just((json!("sessions"), Value::Null)),
        Just((json!("custom"), json!("stands"))),
        Just((json!("custom"), json!("food"))),
        Just((json!("custom"), Value::Null)),
        Just((json!("places"), Value::Null)),
        Just((json!("activities"), Value::Null)),
        Just((Value::Null, Value::Null)),
    ];
    let day = prop_oneof![
        Just(Value::Null),
        Just(json!("2027-07-08")),
        Just(json!("2027-07-09")),
        Just(json!("2027-07-10")),
        Just(json!("July 9")),
    ];
    let id = |p: &'static str| {
        prop_oneof![
            Just(Value::Null),
            Just(json!(format!("{p}0"))),
            Just(json!(format!("{p}1"))),
            Just(json!(1))
        ]
    };
    let when = prop_oneof![
        Just(Value::Null),
        Just(json!("upcoming")),
        Just(json!("now")),
        Just(json!("next")),
        Just(json!("today")),
        Just(json!("soon")),
    ];
    let data = prop_oneof![
        Just(Value::Null),
        Just(json!({ "hall": "A" })),
        Just(json!({ "size": 1, "days": "sat" })),
        Just(json!({ "hall": ["A"] })),
    ];
    let sort = prop_oneof![
        Just(Value::Null),
        Just(json!("start")),
        Just(json!("title")),
        Just(json!("position")),
        Just(json!("rank")),
        Just(json!("published")),
        Just(json!("end"))
    ];
    let limit = prop_oneof![
        Just(Value::Null),
        (0u64..6).prop_map(|n| json!(n)),
        Just(json!(501)),
        Just(json!(-1))
    ];
    (
        source,
        (day, id("pl"), id("tr"), id("tg")),
        (id("ac"), id("pa")),
        when,
        data,
        sort,
        limit,
    )
        .prop_map(
            |(
                (source, collection),
                (day, place, category, tag),
                (activity, participant),
                when,
                data,
                sort,
                limit,
            )| {
                let drop_nulls = |v: Value| {
                    let mut v = v;
                    v.as_object_mut().unwrap().retain(|_, x| !x.is_null());
                    v
                };
                let filter = drop_nulls(json!({
                    "day": day, "placeId": place, "categoryId": category, "tagId": tag, "when": when,
                    "data": data, "activityId": activity, "participantId": participant,
                }));
                drop_nulls(json!({
                    "source": source, "collection": collection, "filter": filter, "sort": sort,
                    "limit": limit,
                }))
            },
        )
}

/// A resolve context: `now` inside, before or after the items' times, in one of three zones,
/// with or without a day boundary.
pub fn context() -> impl Strategy<Value = String> {
    let zone = prop_oneof![
        Just("Europe/Paris"),
        Just("America/New_York"),
        Just("Asia/Tokyo")
    ];
    let day_starts_at = prop_oneof![
        Just(Value::Null),
        Just(json!("00:00")),
        Just(json!("06:00")),
        Just(json!("23:59"))
    ];
    (0i64..60, zone, day_starts_at).prop_map(|(step, zone, day_starts_at)| {
        let now = 1_815_000_000_000i64 - 3_600_000 + step * 3_600_000;
        let mut ctx = json!({ "now": now, "timeZone": zone });
        if !day_starts_at.is_null() {
            ctx["dayStartsAt"] = day_starts_at;
        }
        ctx.to_string()
    })
}
