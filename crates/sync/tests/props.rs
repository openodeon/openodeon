//! Property tests: feed sync converges to a fresh full sync, favorites converge across devices,
//! and a `Collection` handle matches the stateless path, for one feed and for several feeds kept
//! in separate handles. The model server is in `model/`.

mod model;

use std::collections::BTreeMap;

use openodeon_core::json::{resolve_query, to_string};
use openodeon_core::query::DataQuery;
use openodeon_sync::collection::Collection;
use openodeon_sync::favorites::{Favorite, merge};
use openodeon_sync::feed::{CollectionState, FeedResponse, SyncState};
use proptest::prelude::*;
use serde_json::Value;

use model::*;

proptest! {
    #![proptest_config(ProptestConfig::with_cases(512))]

    #[test]
    fn feed_sync_converges_to_fresh_full_sync(ops in prop::collection::vec(op(1), 0..60), page in 1usize..5) {
        let mut servers = [Server::new(COLLECTION)];
        let mut client = SyncState::default();
        // The same responses, each merged first and then applied, as the offline store does.
        let mut merged = CollectionState::default();
        let mut held: Vec<u64> = vec![0];
        let mut in_flight: Vec<FeedResponse> = Vec::new();
        for op in ops {
            if change(&mut servers, &op) {
                continue;
            }
            match op {
                Op::Request { stale, limit, .. } => {
                    let from = stale.map_or(since(&client), |i| held[i.index(held.len())]);
                    in_flight.push(servers[0].response(from, limit));
                }
                Op::Deliver { which, keep } if !in_flight.is_empty() => {
                    let i = which.index(in_flight.len());
                    let r = if keep { in_flight[i].clone() } else { in_flight.remove(i) };
                    client.apply(&r);
                    let m = merged.merge(&r);
                    merged.apply_merge(m);
                    prop_assert_eq!(&merged, &client.collections[COLLECTION]);
                    held.push(since(&client));
                }
                Op::Lose { which } if !in_flight.is_empty() => {
                    in_flight.remove(which.index(in_flight.len()));
                }
                _ => {}
            }
        }
        let server = &servers[0];
        catch_up(&mut client, server, page);

        let mut fresh = SyncState::default();
        catch_up(&mut fresh, server, 500);

        let a = &client.collections[COLLECTION];
        let b = &fresh.collections[COLLECTION];
        prop_assert_eq!(&a.items, &b.items);
        prop_assert_eq!(&a.cursor, &b.cursor);
        prop_assert_eq!(a.items.iter().collect::<BTreeMap<_, _>>(), server.live());

        // Applying everything again changes nothing: a late response, even one from before an
        // item left public state, does not bring it back.
        let before = client.clone();
        for r in &in_flight {
            client.apply(r);
        }
        catch_up(&mut client, server, page);
        prop_assert_eq!(&client.collections[COLLECTION].items, &before.collections[COLLECTION].items);
    }
}

/// The stateless path as apps take it today: the state's live items of `feed` as an array in id
/// order.
fn items_of(state: &SyncState, feed: &str) -> String {
    let items: Vec<&Value> = state
        .collections
        .get(feed)
        .map(|c| c.items.values().collect())
        .unwrap_or_default();
    to_string(&items)
}

/// The handle of `feed` holds that feed's part of `state`, and resolves a query as
/// `resolveQuery` does over those items when the query reads `feed`, and to nothing otherwise.
fn check_same(
    coll: &Collection,
    state: &SyncState,
    feed: &str,
    queries: &[(Value, String)],
) -> Result<(), TestCaseError> {
    let own = SyncState {
        collections: state
            .collections
            .iter()
            .filter(|(name, _)| *name == feed)
            .map(|(n, c)| (n.clone(), c.clone()))
            .collect(),
    };
    let state_json = to_string(&own);
    prop_assert_eq!(coll.state_json(), state_json.clone());
    prop_assert_eq!(
        coll.len(),
        state.collections.get(feed).map_or(0, |c| c.items.len())
    );
    prop_assert_eq!(coll.cursor(), state.cursor(feed).map(|c| c.0.as_str()));
    let reloaded = Collection::from_state_json(&state_json).unwrap();
    prop_assert_eq!(reloaded.state_json(), state_json);
    let items = items_of(state, feed);
    for (q, ctx) in queries {
        let reads_feed = DataQuery::from_json(q)
            .source
            .is_some_and(|s| s.feed_name() == feed);
        let q = q.to_string();
        let want = if reads_feed && coll.name().is_some() {
            resolve_query(&q, &items, ctx).unwrap()
        } else {
            "[]".to_string()
        };
        prop_assert_eq!(coll.resolve(&q, ctx).unwrap(), want.clone(), "query {}", q);
        prop_assert_eq!(
            reloaded.resolve(&q, ctx).unwrap(),
            want,
            "reloaded, query {}",
            q
        );
    }
    Ok(())
}

/// Feed responses of `feeds` feeds, in flight and delivered in any order, each to the handle of
/// its feed and to one shared `SyncState`. Every handle must match the stateless path at every
/// step, refuse another feed's response without changing, and end in the state of a fresh full
/// sync.
fn run_handles(
    feeds: usize,
    ops: Vec<Op>,
    queries: &[(Value, String)],
    page: usize,
) -> Result<(), TestCaseError> {
    let mut servers: Vec<Server> = FEEDS[..feeds].iter().map(|f| Server::new(f)).collect();
    let mut state = SyncState::default();
    let mut colls: Vec<Collection> = (0..feeds).map(|_| Collection::new()).collect();
    let mut in_flight: Vec<(usize, FeedResponse)> = Vec::new();
    // Cursors each feed's handle has held, for stale requests (resumes and retries).
    let mut held: Vec<Vec<u64>> = vec![vec![0]; feeds];
    let check_all = |colls: &[Collection], state: &SyncState| -> Result<(), TestCaseError> {
        for (i, coll) in colls.iter().enumerate() {
            check_same(coll, state, FEEDS[i], queries)?;
        }
        Ok(())
    };
    let deliver = |feed: usize,
                   r: &FeedResponse,
                   state: &mut SyncState,
                   colls: &mut [Collection]|
     -> Result<(), TestCaseError> {
        state.apply(r);
        let json = to_string(r);
        let cursor = colls[feed].apply_feed(&json).unwrap();
        prop_assert_eq!(Some(cursor.as_str()), colls[feed].cursor());
        // Another feed's handle, once it holds its own feed, refuses the response unchanged.
        for (i, other) in colls.iter_mut().enumerate() {
            if i != feed && other.name().is_some() {
                let before = other.state_json();
                prop_assert!(other.apply_feed(&json).is_err());
                prop_assert_eq!(other.state_json(), before);
            }
        }
        Ok(())
    };
    check_all(&colls, &state)?;
    for op in ops {
        if change(&mut servers, &op) {
            continue;
        }
        match op {
            Op::Request { feed, stale, limit } => {
                let server = &servers[feed];
                let from = stale.map_or(since_of(&state, server.feed), |i| {
                    held[feed][i.index(held[feed].len())]
                });
                in_flight.push((feed, server.response(from, limit)));
            }
            Op::Deliver { which, keep } if !in_flight.is_empty() => {
                let i = which.index(in_flight.len());
                let (feed, r) = if keep {
                    in_flight[i].clone()
                } else {
                    in_flight.remove(i)
                };
                deliver(feed, &r, &mut state, &mut colls)?;
                held[feed].push(since_of(&state, FEEDS[feed]));
                check_all(&colls, &state)?;
            }
            Op::Lose { which } if !in_flight.is_empty() => {
                in_flight.remove(which.index(in_flight.len()));
            }
            _ => {}
        }
    }
    for (feed, server) in servers.iter().enumerate() {
        loop {
            let r = server.response(since_of(&state, server.feed), page);
            let done = r.upserts.is_empty() && r.tombstones.is_empty();
            deliver(feed, &r, &mut state, &mut colls)?;
            if done {
                break;
            }
        }
    }
    check_all(&colls, &state)?;
    for (feed, server) in servers.iter().enumerate() {
        let mut fresh = SyncState::default();
        catch_up(&mut fresh, server, 500);
        let got = &state.collections[server.feed];
        prop_assert_eq!(&got.items, &fresh.collections[server.feed].items);
        prop_assert_eq!(colls[feed].len(), server.live().len());
    }
    Ok(())
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(512))]

    /// A `Collection` fed the same responses as a `SyncState` holds the same state and resolves
    /// every query exactly as `resolveQuery` over that state's items in id order.
    #[test]
    fn collection_matches_stateless_path(
        ops in prop::collection::vec(op(1), 0..60),
        queries in prop::collection::vec((query(), context()), 1..6),
        page in 1usize..5,
    ) {
        run_handles(1, ops, &queries, page)?;
    }

    /// Two feeds (sessions and a custom collection), their responses interleaved and out of
    /// order, each kept in its own handle.
    #[test]
    fn separate_handles_for_separate_feeds(
        ops in prop::collection::vec(op(2), 0..80),
        queries in prop::collection::vec((query(), context()), 1..6),
        page in 1usize..5,
    ) {
        run_handles(2, ops, &queries, page)?;
    }
}

fn favorite() -> impl Strategy<Value = Favorite> {
    // Few items, devices and timestamps, so concurrent edits and exact ties are common.
    (0u8..4, any::<bool>(), 0i64..6, 0u8..3).prop_map(|(item, favorite, t, device)| Favorite {
        item_id: format!("s{item}"),
        favorite,
        updated_at: 1_814_745_600_000 + t,
        device_id: format!("device-{device}"),
    })
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(512))]

    #[test]
    fn favorites_converge_whatever_the_merge_order(
        devices in prop::collection::vec(prop::collection::vec(favorite(), 0..8), 1..5),
        order in Just(()).prop_perturb(|_, mut rng| rng.random::<u64>()),
    ) {
        // Reference: merge all device logs left to right.
        let all = devices.iter().fold(Vec::new(), |acc, d| merge(&acc, d));

        // A different order: a seeded shuffle of the devices, merged pairwise as a tree.
        let mut shuffled = devices.clone();
        let mut seed = order;
        for i in (1..shuffled.len()).rev() {
            seed = seed.wrapping_mul(6364136223846793005).wrapping_add(1442695040888963407);
            shuffled.swap(i, (seed >> 33) as usize % (i + 1));
        }
        // The empty list makes the loop run (and normalize) even for one device.
        let mut level: Vec<Vec<Favorite>> = shuffled;
        level.push(Vec::new());
        while level.len() > 1 {
            level = level.chunks(2).map(|c| merge(&c[0], c.get(1).map_or(&[][..], |v| v))).collect();
        }
        prop_assert_eq!(&level[0], &all);

        // Idempotent, commutative, and one entry per item.
        prop_assert_eq!(merge(&all, &all), all.clone());
        for d in &devices {
            prop_assert_eq!(merge(&all, d), all.clone());
            prop_assert_eq!(merge(d, &all), all.clone());
        }
        let mut ids: Vec<&String> = all.iter().map(|f| &f.item_id).collect();
        ids.dedup();
        prop_assert_eq!(ids.len(), all.len());
    }
}
