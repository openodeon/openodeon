//! Visitor filters for Swift and Kotlin: the core's rules (`openodeon_core::filters`), held to
//! `packages/schema/vectors/filters.json`. Values are by filter key.

use std::collections::HashMap;

use openodeon_core::filters as core;

/// How a block draws its filters.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum FilterLayout {
    /// One filter of at most `FilterLimits.chips_max` options: chips in the list's flow.
    Chips,
    /// Any other: a bar of one control per filter, each opening its options.
    Bar,
}

/// The numbers the filters' controls go by.
#[derive(Debug, Clone, Copy, uniffi::Record)]
pub struct FilterLimits {
    /// The most options a block's only filter has to be drawn as chips.
    pub chips_max: u32,
    /// A filter's options get a search field of their own past this many.
    pub option_search_min: u32,
}

/// What a block's picks keep.
#[derive(Debug, Clone, uniffi::Record)]
pub struct FilterResult {
    /// For each item, in the order given, whether the picks keep it.
    pub kept: Vec<bool>,
    /// Per filter and option, the items the option would keep with the other filters' picks.
    pub counts: HashMap<String, HashMap<String, u32>>,
}

#[uniffi::export]
pub fn filter_limits() -> FilterLimits {
    FilterLimits {
        chips_max: core::CHIPS_MAX,
        option_search_min: core::OPTION_SEARCH_MIN,
    }
}

/// How a block draws filters with these numbers of options, those with fewer than two left
/// out; nil for none.
#[uniffi::export]
pub fn filter_layout(option_counts: Vec<u32>) -> Option<FilterLayout> {
    core::layout(&option_counts).map(|layout| match layout {
        core::Layout::Chips => FilterLayout::Chips,
        core::Layout::Bar => FilterLayout::Bar,
    })
}

/// The values of a pick as written (`a,b`) that `options` offers, in their order, each once.
#[uniffi::export]
pub fn parse_filter_pick(written: Option<String>, options: Vec<String>) -> Vec<String> {
    core::parse_pick(written.as_deref(), &options)
}

/// A pick as written: its values in the options' order, joined by commas. Empty for no pick.
#[uniffi::export]
pub fn write_filter_pick(values: Vec<String>, options: Vec<String>) -> String {
    core::write_pick(&values, &options)
}

/// Which of `items` the `picks` keep, and the counts of the filters of `options`. An item is
/// what it holds for each filter; `items` are those the search keeps; `picks` hold only values
/// their filters offer.
#[uniffi::export]
pub fn apply_filters(
    options: HashMap<String, Vec<String>>,
    items: Vec<HashMap<String, Vec<String>>>,
    picks: HashMap<String, Vec<String>>,
) -> FilterResult {
    FilterResult {
        kept: items
            .iter()
            .map(|item| core::keeps(item, &picks, None))
            .collect(),
        counts: core::counts(&options, &items, &picks),
    }
}

/// A tag kind's name where the block gives the filter none: `artist-category` as "Artist
/// category".
#[uniffi::export]
pub fn tag_kind_label(kind: String) -> String {
    core::tag_kind_label(&kind)
}

/// A list's filters for a list that is filtered again and again: made once from the options
/// and from what each item holds, then asked with each change of the picks or the search.
/// Handing every item's values over costs far more than the rule itself, so a screen keeps one
/// of these while its items stay the same. It answers as `apply_filters` does.
#[derive(Debug, uniffi::Object)]
pub struct FilterSet(core::Index);

#[uniffi::export]
impl FilterSet {
    #[uniffi::constructor]
    pub fn new(
        options: HashMap<String, Vec<String>>,
        items: Vec<HashMap<String, Vec<String>>>,
    ) -> Self {
        FilterSet(core::Index::new(&options, &items))
    }

    /// What `picks` keep of the items at `among` (nil: every item; else those the search keeps,
    /// by their position in the items given at the start). `kept` has one answer per item given
    /// at the start, false for one not among those asked about.
    pub fn apply(
        &self,
        picks: HashMap<String, Vec<String>>,
        among: Option<Vec<u32>>,
    ) -> FilterResult {
        let outcome = self.0.apply(&picks, among.as_deref());
        FilterResult {
            kept: outcome.kept,
            counts: outcome.counts,
        }
    }
}
