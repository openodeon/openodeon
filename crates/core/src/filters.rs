//! Visitor filters of a list (`activities@1`, `lineup@1`, `schedule@1`; CONTRACT.md, "Visitor
//! filters"). The apps run this module through UniFFI; `packages/schema/src/filters.ts` is the
//! same rule for the web, and `packages/schema/vectors/filters.json` holds both to it.
//!
//! - A filter is offered when it has two options or more.
//! - Within a filter the visitor picks any number of options, and an item is kept when it holds
//!   one of them (or). Across filters an item is kept when it is kept by each (and). No pick
//!   keeps every item.
//! - A pick is written `a,b`: the options' values, in the options' order, joined by commas.
//! - A block with one filter of at most [`CHIPS_MAX`] options draws it as chips; any other block
//!   draws a bar of one control per filter.
//! - Each option counts the items it would keep with the picks of the other filters (and the
//!   search) as they are.

use std::collections::{HashMap, HashSet};

/// The most options a block's only filter has to be drawn as chips.
pub const CHIPS_MAX: u32 = 6;

/// A filter's options get a search field of their own past this many.
pub const OPTION_SEARCH_MIN: u32 = 10;

/// How a block draws its filters.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Layout {
    /// One filter of at most [`CHIPS_MAX`] options: chips in the list's flow.
    Chips,
    /// Any other: a bar of one control per filter, each opening its options.
    Bar,
}

/// Values by filter key: what an item holds, the options offered, or the picks.
pub type Values = HashMap<String, Vec<String>>;

/// How a block draws filters with these numbers of options, those with fewer than two left
/// out; `None` for none.
pub fn layout(option_counts: &[u32]) -> Option<Layout> {
    let mut offered = option_counts.iter().filter(|&&n| n > 1);
    let first = *offered.next()?;
    Some(if offered.next().is_none() && first <= CHIPS_MAX {
        Layout::Chips
    } else {
        Layout::Bar
    })
}

/// The values of a pick as written (`a,b`), keeping those `options` offers, in their order,
/// each once (options are distinct). Absent, empty or nothing offered: no pick.
pub fn parse_pick(written: Option<&str>, options: &[String]) -> Vec<String> {
    let Some(written) = written.filter(|w| !w.is_empty()) else {
        return Vec::new();
    };
    let asked: HashSet<&str> = written.split(',').collect();
    in_order(options, &asked)
}

/// A pick as written: its values in the options' order, joined by commas. Empty for no pick.
pub fn write_pick(values: &[String], options: &[String]) -> String {
    let set: HashSet<&str> = values.iter().map(String::as_str).collect();
    in_order(options, &set).join(",")
}

/// `options` that `set` holds, in their order.
fn in_order(options: &[String], set: &HashSet<&str>) -> Vec<String> {
    options
        .iter()
        .filter(|o| set.contains(o.as_str()))
        .cloned()
        .collect()
}

/// Whether the picks keep an item: for each filter picked but `skip`, the item holds one of its
/// values.
pub fn keeps(values: &Values, picks: &Values, skip: Option<&str>) -> bool {
    picks.iter().all(|(key, pick)| {
        if pick.is_empty() || skip == Some(key.as_str()) {
            return true;
        }
        values
            .get(key)
            .is_some_and(|held| pick.iter().any(|v| held.contains(v)))
    })
}

/// For each filter of `options`, how many of `items` each option would keep: the items the
/// other filters' picks keep that hold the option. `items` are those the search keeps.
pub fn counts(
    options: &Values,
    items: &[Values],
    picks: &Values,
) -> HashMap<String, HashMap<String, u32>> {
    options
        .iter()
        .map(|(key, offered)| {
            let mut counts: HashMap<String, u32> = offered.iter().map(|o| (o.clone(), 0)).collect();
            for item in items {
                if !keeps(item, picks, Some(key)) {
                    continue;
                }
                let held: HashSet<&String> = item.get(key).into_iter().flatten().collect();
                for v in held {
                    if let Some(n) = counts.get_mut(v) {
                        *n += 1;
                    }
                }
            }
            (key.clone(), counts)
        })
        .collect()
}

/// A tag kind's name where the block gives the filter none: its slug read as words,
/// `artist-category` as "Artist category".
pub fn tag_kind_label(kind: &str) -> String {
    let words = kind.replace('-', " ");
    let mut chars = words.chars();
    match chars.next() {
        Some(first) => first.to_uppercase().chain(chars).collect(),
        None => words,
    }
}

/// What a list's picks keep, for a list that is filtered again and again: built once from the
/// options and the items, then asked with each change of the picks or the search. It answers
/// as [`keeps`] and [`counts`] do; only the items' values are read once instead of every time.
#[derive(Debug, Clone)]
pub struct Index {
    /// Each filter key's number, and each of its values' number.
    keys: HashMap<String, usize>,
    values: Vec<HashMap<String, u32>>,
    /// The filters that are counted, with their options as value numbers.
    options: Vec<Counted>,
    /// Per item, the filters it holds something of, each with its distinct values.
    items: Vec<Vec<(usize, Vec<u32>)>>,
}

/// A filter that is counted: its key, the key's number, and its options with their numbers.
type Counted = (String, usize, Vec<(String, u32)>);

/// What the picks keep of an [`Index`]'s items.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Outcome {
    /// For each item of the index, whether it is among those asked about and the picks keep it.
    pub kept: Vec<bool>,
    /// Per filter and option, how many of the items asked about the option would keep.
    pub counts: HashMap<String, HashMap<String, u32>>,
}

impl Index {
    pub fn new(options: &Values, items: &[Values]) -> Self {
        let mut index = Index {
            keys: HashMap::new(),
            values: Vec::new(),
            options: Vec::new(),
            items: Vec::with_capacity(items.len()),
        };
        for (key, offered) in options {
            let k = index.key(key);
            let numbered = offered
                .iter()
                .map(|o| (o.clone(), index.value(k, o)))
                .collect();
            index.options.push((key.clone(), k, numbered));
        }
        for item in items {
            let held = item
                .iter()
                .map(|(key, values)| {
                    let k = index.key(key);
                    let mut numbers: Vec<u32> = values.iter().map(|v| index.value(k, v)).collect();
                    numbers.sort_unstable();
                    numbers.dedup();
                    (k, numbers)
                })
                .collect();
            index.items.push(held);
        }
        index
    }

    fn key(&mut self, key: &str) -> usize {
        if let Some(&k) = self.keys.get(key) {
            return k;
        }
        self.values.push(HashMap::new());
        self.keys.insert(key.to_owned(), self.values.len() - 1);
        self.values.len() - 1
    }

    fn value(&mut self, key: usize, value: &str) -> u32 {
        let known = &mut self.values[key];
        let next = known.len() as u32;
        *known.entry(value.to_owned()).or_insert(next)
    }

    /// What `picks` keep of the items at `among` (every item when `None`: those the search
    /// keeps, by their position in the items the index was built from), and the counts of the
    /// index's options over them.
    pub fn apply(&self, picks: &Values, among: Option<&[u32]>) -> Outcome {
        // The filters picked: a known filter with its picked values' numbers, or `None` for a
        // filter no item holds anything of, which keeps nothing.
        let picked: Vec<(Option<usize>, Vec<u32>)> = picks
            .iter()
            .filter(|(_, pick)| !pick.is_empty())
            .map(|(key, pick)| match self.keys.get(key) {
                Some(&k) => {
                    let known = &self.values[k];
                    (
                        Some(k),
                        pick.iter().filter_map(|v| known.get(v).copied()).collect(),
                    )
                }
                None => (None, Vec::new()),
            })
            .collect();
        let mut tallies: Vec<HashMap<u32, u32>> = self
            .options
            .iter()
            .map(|(_, _, offered)| offered.iter().map(|&(_, n)| (n, 0)).collect())
            .collect();
        let mut kept = vec![false; self.items.len()];
        let mut visit = |at: usize| {
            let Some(item) = self.items.get(at) else {
                return;
            };
            let held = |k: usize| item.iter().find(|(key, _)| *key == k).map(|(_, v)| v);
            // The picked filters that drop the item: none keeps it, one still counts for that
            // filter's own options.
            let mut dropped_by = None;
            let mut dropped = 0;
            for (k, pick) in &picked {
                let keeps = k
                    .and_then(held)
                    .is_some_and(|values| pick.iter().any(|v| values.binary_search(v).is_ok()));
                if !keeps {
                    dropped += 1;
                    dropped_by = *k;
                }
            }
            kept[at] = dropped == 0;
            if dropped > 1 || (dropped == 1 && dropped_by.is_none()) {
                return;
            }
            for ((_, k, _), tally) in self.options.iter().zip(&mut tallies) {
                if dropped == 1 && dropped_by != Some(*k) {
                    continue;
                }
                for v in held(*k).into_iter().flatten() {
                    if let Some(n) = tally.get_mut(v) {
                        *n += 1;
                    }
                }
            }
        };
        match among {
            Some(among) => among.iter().for_each(|&at| visit(at as usize)),
            None => (0..self.items.len()).for_each(visit),
        }
        let counts = self
            .options
            .iter()
            .zip(tallies)
            .map(|((key, _, offered), tally)| {
                let by_option = offered.iter().map(|(o, n)| (o.clone(), tally[n])).collect();
                (key.clone(), by_option)
            })
            .collect();
        Outcome { kept, counts }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use proptest::prelude::*;

    fn values() -> impl Strategy<Value = Values> {
        let value = prop::sample::select(vec!["a", "b", "c", "d", "zz"]);
        let key = prop::sample::select(vec!["type", "day", "tag", "other"]);
        prop::collection::hash_map(
            key.prop_map(str::to_owned),
            prop::collection::vec(value.prop_map(str::to_owned), 0..4),
            0..4,
        )
    }

    proptest! {
        /// The index answers as `keeps` and `counts` do, over the items asked about.
        #[test]
        fn the_index_answers_as_the_plain_rule(
            options in values(),
            items in prop::collection::vec(values(), 0..12),
            picks in values(),
            among in prop::option::of(prop::collection::vec(0u32..12, 0..12)),
        ) {
            let among: Option<Vec<u32>> = among.map(|mut a| {
                a.retain(|&i| (i as usize) < items.len());
                a.sort_unstable();
                a.dedup();
                a
            });
            let asked: Vec<Values> = match &among {
                Some(a) => a.iter().map(|&i| items[i as usize].clone()).collect(),
                None => items.clone(),
            };
            let got = Index::new(&options, &items).apply(&picks, among.as_deref());
            let kept: Vec<bool> = (0..items.len())
                .map(|i| {
                    among.as_ref().is_none_or(|a| a.contains(&(i as u32)))
                        && keeps(&items[i], &picks, None)
                })
                .collect();
            prop_assert_eq!(got.kept, kept);
            prop_assert_eq!(got.counts, counts(&options, &asked, &picks));
        }
    }
}
