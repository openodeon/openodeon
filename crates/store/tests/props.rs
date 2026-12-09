//! Property tests of the store against the sync crate's model server (`crates/sync/tests/model`):
//! any sequence of server changes, paged requests from current or stale cursors, retries,
//! losses, out-of-order deliveries, server restores (new feed epochs), requested refills and app
//! restarts ends, after one catch-up, in the items of a fresh full sync, and resolves every query
//! as `resolveQuery` does over those items in id order. Until a feed is restored or refilled, the
//! store also matches the stateless `applyFeed` path after every page: same items, same cursor.
//!
//! The same holds for the feeds of another edition the snapshot lists ([`LISTED`]): held under
//! `<feed>@<edition>`, read by queries that name the edition, resolved in that edition's time
//! zone and festival days, and never searched.

#[path = "../../sync/tests/model/mod.rs"]
mod model;

use std::path::Path;

use model::*;
use openodeon_core::json::{resolve_query, to_string};
use openodeon_core::query::DataQuery;
use openodeon_store::Store;
use openodeon_sync::editions::edition_feed;
use openodeon_sync::feed::{FeedResponse, SyncState};
use proptest::prelude::*;
use serde_json::Value;
use sha2::{Digest, Sha256};

const LOCALE: &str = "en";

/// The edition a run reads: the one the snapshot is of, or another one it lists.
#[derive(Clone, Copy)]
struct Edition {
    id: &'static str,
    /// Its zone and day start, when it is not the snapshot's: what its queries resolve in.
    zone: Option<(&'static str, &'static str)>,
}

const SHOWN: Edition = Edition {
    id: "ed1",
    zone: None,
};
const LISTED: Edition = Edition {
    id: "ed2",
    zone: Some(("Pacific/Auckland", "05:00")),
};

impl Edition {
    /// The name the store holds a feed of this edition under.
    fn name(self, feed: &str) -> String {
        edition_feed(feed, self.zone.map(|_| self.id))
    }

    /// A query as a block naming this edition writes it.
    fn query(self, q: &Value) -> Value {
        let mut q = q.clone();
        if let (Some(_), Some(fields)) = (self.zone, q.as_object_mut()) {
            fields.insert("edition".into(), self.id.into());
        }
        q
    }

    /// The context the query resolves in: the caller's, in this edition's zone.
    fn context(self, ctx: &str) -> String {
        let (Some((zone, day)), Ok(mut v)) = (self.zone, serde_json::from_str::<Value>(ctx)) else {
            return ctx.to_string();
        };
        if let Some(fields) = v.as_object_mut() {
            fields.insert("timeZone".into(), zone.into());
            fields.insert("dayStartsAt".into(), day.into());
        }
        to_string(&v)
    }
}

/// Open the store, holding a snapshot of `SHOWN` that lists `LISTED`, so it takes the feeds of
/// both.
fn open(path: &Path) -> Store {
    let store = Store::open(path).unwrap();
    let snapshot = br#"{"locale":"en","event":{"editionId":"ed1","editions":{"ed2":{"timeZone":"Pacific/Auckland","dayStartsAt":"05:00"}}}}"#;
    let name: String = Sha256::digest(snapshot)
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    store.put_snapshot(LOCALE, &name, snapshot).unwrap();
    store
}

fn bytes(r: &FeedResponse) -> Vec<u8> {
    to_string(r).into_bytes()
}

/// The feed index a query reads, among the model's first `feeds`.
fn feed_of(q: &Value, feeds: usize) -> Option<usize> {
    let source = DataQuery::from_json(q).source?;
    FEEDS[..feeds].iter().position(|f| *f == source.feed_name())
}

fn items_json<'a>(items: impl Iterator<Item = &'a Value>) -> String {
    to_string(&items.collect::<Vec<_>>())
}

/// `store.query` gives what `resolveQuery` gives over `items(feed)` for the feed the query reads,
/// or over no items for any other source. `items` returns `None` for a feed with no reference.
fn check_queries(
    store: &Store,
    edition: Edition,
    feeds: usize,
    queries: &[(Value, String)],
    items: impl Fn(usize) -> Option<String>,
) -> Result<(), TestCaseError> {
    for (q, ctx) in queries {
        let items = match feed_of(q, feeds) {
            Some(f) => match items(f) {
                Some(items) => items,
                None => continue,
            },
            None => "[]".to_string(),
        };
        let q = edition.query(q).to_string();
        let got = store.query(LOCALE, &q, ctx);
        match resolve_query(&q, &items, &edition.context(ctx)) {
            Ok(want) => prop_assert_eq!(got.unwrap(), want, "query {}", q),
            Err(_) => prop_assert!(got.is_err(), "query {} must fail", q),
        }
    }
    Ok(())
}

/// Page through a feed from the store's `since` until the last page.
fn catch_up(
    store: &Store,
    edition: Edition,
    server: &Server,
    page: usize,
) -> Result<(), TestCaseError> {
    for _ in 0..200 {
        let since = store.since(LOCALE, &edition.name(server.feed)).unwrap();
        let r = server.response_from(since.as_deref(), page);
        let applied = store
            .apply_feed(LOCALE, Some(edition.id), since.as_deref(), &bytes(&r))
            .unwrap();
        if applied.done {
            return Ok(());
        }
    }
    Err(TestCaseError::fail("catch-up does not end"))
}

fn hits(store: &Store, text: &str) -> Vec<(String, String)> {
    store
        .search(LOCALE, text, 50)
        .unwrap()
        .into_iter()
        .map(|h| (h.collection, h.id))
        .collect()
}

fn run(
    dir: &Path,
    edition: Edition,
    feeds: usize,
    ops: Vec<Op>,
    queries: &[(Value, String)],
    page: usize,
) -> Result<(), TestCaseError> {
    let path = dir.join("client.sqlite");
    let mut store = open(&path);
    let mut servers: Vec<Server> = FEEDS[..feeds].iter().map(|f| Server::new(f)).collect();
    // The stateless path over the same pages, per feed, until the feed is restored or refilled.
    let mut reference: Vec<Option<SyncState>> = vec![Some(SyncState::default()); feeds];
    // Responses in flight: feed, the `since` requested and the response.
    let mut in_flight: Vec<(usize, Option<String>, FeedResponse)> = Vec::new();
    // Cursors the store has handed out per feed, for stale requests (resumes and retries).
    let mut held: Vec<Vec<Option<String>>> = vec![vec![None]; feeds];
    for op in ops {
        if change(&mut servers, &op) {
            if let Op::Restore { feed, .. } = op {
                reference[feed] = None;
            }
            continue;
        }
        match op {
            Op::Request { feed, stale, limit } => {
                let from = match stale {
                    Some(i) => held[feed][i.index(held[feed].len())].clone(),
                    None => store.since(LOCALE, &edition.name(FEEDS[feed])).unwrap(),
                };
                let r = servers[feed].response_from(from.as_deref(), limit);
                in_flight.push((feed, from, r));
            }
            Op::Deliver { which, keep } if !in_flight.is_empty() => {
                let i = which.index(in_flight.len());
                let (feed, since, r) = if keep {
                    in_flight[i].clone()
                } else {
                    in_flight.remove(i)
                };
                let name = edition.name(FEEDS[feed]);
                let applied = store
                    .apply_feed(LOCALE, Some(edition.id), since.as_deref(), &bytes(&r))
                    .unwrap();
                prop_assert_eq!(&applied.collection, &name);
                prop_assert_eq!(&applied.since, &store.since(LOCALE, &name).unwrap());
                held[feed].push(applied.since);
                if let Some(state) = &mut reference[feed] {
                    state.apply(&r);
                    prop_assert!(!applied.ignored && !applied.refilling);
                    prop_assert_eq!(
                        store.since(LOCALE, &name).unwrap(),
                        state.cursor(FEEDS[feed]).map(|c| c.0.clone())
                    );
                }
                check_queries(&store, edition, feeds, queries, |f| {
                    let state = reference[f].as_ref()?;
                    Some(items_json(
                        state
                            .collections
                            .get(FEEDS[f])
                            .into_iter()
                            .flat_map(|c| c.items.values()),
                    ))
                })?;
            }
            Op::Lose { which } if !in_flight.is_empty() => {
                in_flight.remove(which.index(in_flight.len()));
            }
            Op::Refill { feed } => {
                store
                    .start_refill(LOCALE, Some(&edition.name(FEEDS[feed])))
                    .unwrap();
                reference[feed] = None;
            }
            Op::Reopen => {
                drop(store);
                store = open(&path);
            }
            _ => {}
        }
    }
    for server in &servers {
        catch_up(&store, edition, server, page)?;
    }
    let fresh = open(&dir.join("fresh.sqlite"));
    for server in &servers {
        catch_up(&fresh, edition, server, 500)?;
    }
    let live = |f: usize| Some(items_json(servers[f].live().into_values()));
    let check = |store: &Store| -> Result<(), TestCaseError> {
        for (f, server) in servers.iter().enumerate() {
            let ids: Vec<String> = server.live().keys().map(|k| k.to_string()).collect();
            let name = edition.name(FEEDS[f]);
            prop_assert_eq!(store.count(LOCALE, &name).unwrap() as usize, ids.len());
            prop_assert_eq!(store.items(LOCALE, &name, &ids).unwrap(), live(f).unwrap());
            // The other edition of the store holds none of it.
            let other = if edition.zone.is_some() {
                SHOWN
            } else {
                LISTED
            };
            prop_assert_eq!(store.count(LOCALE, &other.name(FEEDS[f])).unwrap(), 0);
        }
        check_queries(store, edition, feeds, queries, live)?;
        check_queries(&fresh, edition, feeds, queries, live)?;
        for text in ["aurora", "ete", "a", "b", "aur ete"] {
            prop_assert_eq!(hits(store, text), hits(&fresh, text), "search {}", text);
            // Search finds the edition the snapshot is of, and no other.
            if edition.zone.is_some() {
                prop_assert_eq!(hits(store, text), Vec::new(), "search {}", text);
            }
        }
        Ok(())
    };
    check(&store)?;

    // Everything still in flight arrives late, then one more catch-up: nothing changes, and a
    // page from before a restore does not bring back what the restore removed.
    for (_, since, r) in &in_flight {
        store
            .apply_feed(LOCALE, Some(edition.id), since.as_deref(), &bytes(r))
            .unwrap();
    }
    for server in &servers {
        catch_up(&store, edition, server, page)?;
    }
    check(&store)?;

    // After a restart, the handles load from disk and give the same answers.
    drop(store);
    let store = open(&path);
    prop_assert_eq!(store.recovery(), None);
    check(&store)
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(256))]

    #[test]
    fn store_converges_to_a_fresh_full_sync(
        ops in prop::collection::vec(store_op(1), 0..60),
        queries in prop::collection::vec((query(), context()), 1..5),
        page in 1usize..5,
    ) {
        let dir = tempfile::tempdir().unwrap();
        run(dir.path(), SHOWN, 1, ops, &queries, page)?;
    }

    /// Two feeds (sessions and a custom collection), interleaved, restored and refilled
    /// separately.
    #[test]
    fn store_converges_with_two_feeds(
        ops in prop::collection::vec(store_op(2), 0..80),
        queries in prop::collection::vec((query(), context()), 1..5),
        page in 1usize..5,
    ) {
        let dir = tempfile::tempdir().unwrap();
        run(dir.path(), SHOWN, 2, ops, &queries, page)?;
    }

    /// The same two feeds of another edition the snapshot lists.
    #[test]
    fn store_converges_in_another_edition_the_snapshot_lists(
        ops in prop::collection::vec(store_op(2), 0..80),
        queries in prop::collection::vec((query(), context()), 1..5),
        page in 1usize..5,
    ) {
        let dir = tempfile::tempdir().unwrap();
        run(dir.path(), LISTED, 2, ops, &queries, page)?;
    }
}
