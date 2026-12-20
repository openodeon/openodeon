//! Property tests: feed sync converges to a fresh full sync, and favorites converge across
//! devices. The model server is in `model/`.

mod model;

use std::collections::BTreeMap;

use openodeon_sync::favorites::{Favorite, merge};
use openodeon_sync::feed::{CollectionState, FeedResponse, SyncState};
use proptest::prelude::*;

use model::*;

proptest! {
    #![proptest_config(ProptestConfig::with_cases(128))]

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
    #![proptest_config(ProptestConfig::with_cases(128))]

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
