//! Properties of the locale fallback chain.

use openodeon_core::locale::{chain, pick};
use proptest::prelude::*;
use serde_json::{Map, Value};

fn tag() -> impl Strategy<Value = String> {
    // Short alphabets so prefixes of the request often collide with the default.
    prop::collection::vec(
        prop_oneof![
            "[a-c]{1,3}",
            "[A-C]{2}",
            Just("x".to_string()),
            Just("u".to_string())
        ],
        1..5,
    )
    .prop_map(|parts| parts.join("-"))
}

proptest! {
    #[test]
    fn chain_ends_with_default_without_duplicates(req in tag(), def in tag()) {
        let c = chain(&req, &def);
        prop_assert_eq!(c.last(), Some(&def));
        let mut seen = std::collections::HashSet::new();
        for t in &c {
            prop_assert!(seen.insert(t), "duplicate {} in {:?}", t, c);
        }
    }

    #[test]
    fn chain_is_requested_then_shrinking_prefixes(req in tag(), def in tag()) {
        let c = chain(&req, &def);
        let head = &c[..c.len() - 1];
        if let Some(first) = head.first() {
            prop_assert_eq!(first, &req);
        }
        for pair in head.windows(2) {
            prop_assert!(pair[0].starts_with(&format!("{}-", pair[1])), "{:?}", c);
        }
        for t in &head[1.min(head.len())..] {
            let prefix = format!("{t}-");
            prop_assert!(req.starts_with(&prefix), "{} is not a prefix of {}", t, req);
            let last = t.rsplit('-').next().unwrap_or_default();
            prop_assert!(last.len() > 1, "{} ends with a singleton", t);
        }
    }

    #[test]
    fn pick_returns_first_non_empty_in_chain(
        req in tag(),
        def in tag(),
        values in prop::collection::vec(prop_oneof![Just(String::new()), "[a-z]{1,4}"], 0..6),
    ) {
        let c = chain(&req, &def);
        let mut map = Map::new();
        for (t, v) in c.iter().zip(&values) {
            map.insert(t.clone(), Value::String(v.clone()));
        }
        let expected = c.iter().zip(&values).find(|(_, v)| !v.is_empty()).map(|(_, v)| v.as_str());
        prop_assert_eq!(pick(&map, &c), expected);
    }
}
