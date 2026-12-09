//! Which promo shows where: the candidates of a slot, the weighted draw and the spacing of a
//! list. One implementation for the website, the admin's preview and both apps, held to
//! `packages/schema/vectors/promos.json` on every binding.
//!
//! A caller hands over the `promos` feed's items as served (`PromoItem`: `id`, `placements`,
//! `startsAt`, `endsAt`), every slot of one page or screen in reading order ([`Request`]), the
//! current instant and a seed, and gets back which promo each slot shows and, in a list, before
//! which row or group ([`draw`]).
//!
//! # Slots
//!
//! | Slot | Kind | Where | Request |
//! |---|---|---|---|
//! | `block` | block | a `promo@1` block, website and apps | `{ slot, promoIds? }` |
//! | `lineup`, `schedule`, `places` | list | that block's list, website and apps | `{ slot, rows }` or `{ slot, groups }` |
//! | `search` | list | the apps' search screen | `{ slot, rows }` or `{ slot, groups }` |
//! | `favorites` | list | the apps' favorites screen ("My schedule") | `{ slot, rows }` or `{ slot, groups }` |
//! | `participant`, `place` | detail | the item's page or screen, website and apps | `{ slot, targetId }` |
//! | `session` | detail | a session's screen, apps | `{ slot, targetId }` |
//! | `more` | screen | the apps' More screen | `{ slot }` |
//! | `activity` | detail | an activity's page or screen, website and apps | `{ slot, targetId }` |
//!
//! The three slots of the apps' own screens (`search`, `favorites`, `more`) take no `targetIds`,
//! and the website has none of those screens. What the apps send for them, in the one call of
//! the screen:
//!
//! - Search: the results are a grouped list, one group per kind or custom collection in the order
//!   shown, each group's count its rows (`{ slot: "search", groups: [8, 3, 5] }`).
//! - Favorites: the saved sessions by day, then the saved activities, then the saved
//!   participants, then the saved places, each a group in that order
//!   (`{ slot: "favorites", groups: [3, 2, 5, 4, 1] }`).
//! - Either, while it shows its message instead of a list (search before anything is typed or
//!   when nothing is found, favorites with nothing saved): the message is the list's one row,
//!   `{ slot, rows: 1 }`, and the promo sits above it. The first position of a list draws first
//!   from the slot's stream whatever the list's shape, so with the seed kept while the screen
//!   stays, the promo above search's message is the one above the first group once results come.
//! - A promo before a group goes above the group's heading, and before the first group above the
//!   screen's first heading.
//! - More: `{ slot: "more" }`, one promo or none, above the first row of the list, whatever the
//!   list holds.
//!
//! # Candidates
//!
//! The candidates of a slot are the items that place the promo in that slot, are inside their
//! dates at `now`, and whose placement has no `targetIds` or, for a detail slot, names the item on
//! screen. The feed serves only public entries, so being public is not checked here.
//!
//! - Dates: `startsAt <= now < endsAt`, the start included and the end excluded, as the query's
//!   `when: now` and the edition's moments. An absent date leaves that side open. An item whose
//!   `startsAt` or `endsAt` is present but not an RFC 3339 instant is no candidate: a promo's dates
//!   are what a sponsor paid for, so one that cannot be read does not show rather than shows
//!   forever.
//! - Weight: the placement's `weight`, a whole number clamped to 1 to 100. Absent, or not a whole
//!   number, it is 1.
//! - Ids are compared ignoring ASCII case (`targetIds`, a block's `promoIds`, the items' own).
//!   Candidates are ordered by id, so the order the feed delivered the items in changes nothing.
//!   Two items with the same id are one candidate, with the higher weight. An item without a
//!   string `id`, or that is not an object, is skipped.
//!
//! # The draw
//!
//! One candidate is drawn with a chance proportional to its weight. Integer arithmetic only:
//! with `total` the sum of the weights, `r` is a uniform whole number below `total` and the
//! candidate is the first, in id order, whose running sum of weights exceeds `r`.
//!
//! # Lists
//!
//! A list of `n` rows gets `count = clamp(floor(n / 12), 1, 6)` promos, none when `n` is 0: one
//! for each full 12 rows, at least one, at most six. They are spread evenly, the k-th (from 0)
//! before row `round(k * n / count)`, a half rounded up, so the first is above the first row and
//! two are at least 12 rows apart. 1 to 23 rows get one, above the first row; 24 get two, before
//! rows 0 and 12; 72 and more get six, 73 before rows 0, 12, 24, 37, 49 and 61.
//!
//! A grouped list counts its rows (headers are not rows): `n` is the sum of the groups' row
//! counts and the same positions are computed over the rows read in order. A promo never goes
//! inside a group: taking the positions in order, each goes before the first group with rows
//! that starts at or after it and at least 12 rows after the row the promo before it went
//! before, and a position that finds no such group is dropped, with every position after it. So
//! two promos are at least 12 rows apart, as in a list of rows, no group takes two, and a group of
//! more than 12 rows takes no second promo inside it; the next one goes before the group after
//! it. A list whose groups start at every position gets the promos of a list of rows; a position
//! that falls inside a group is pushed on rather than dropped, so a list cut into short groups,
//! such as a grid's lines of cards, keeps as many promos as fit 12 rows apart: 72 cards in lines
//! of 5 get five, before cards 0, 15, 30, 45 and 60. The result names groups by their index.
//!
//! Each position draws again, and a draw that repeats the promo of the position before it is
//! redrawn once, which may give the same promo again. With one candidate every position shows
//! it. With none the list shows nothing.
//!
//! # Blocks
//!
//! A `promo@1` block draws among the candidates of the `block` slot, or among those named in its
//! `promoIds` alone (an id the slot has no candidate for is ignored). The blocks of one call are
//! drawn in request order, and a block draws among the candidates no block before it showed; when
//! every one has been shown, among all of them again. That is why a page or screen hands all its
//! slots over in one call.
//!
//! # Randomness
//!
//! The draw is deterministic: the same items, requests, `now` and seed give the same result on
//! every platform. The generator is SplitMix64, here, not the platform's: each request draws
//! from its own stream, started from the seed, the slot and the request's index ([`Rng::new`]),
//! so two slots of one call are not correlated, and a slot's result does not change when
//! another request is added after it or draws a different number of times.
//!
//! The seed is the caller's, and decides when the promos change:
//!
//! - Website: a fresh random seed for each render. A page is cached for 60 seconds, so every
//!   visitor of that minute sees the same promos, and the weights hold over the day.
//! - Apps: a fresh random seed when a screen appears, kept while it stays on screen (a sync that
//!   changes its rows draws again with the same seed, so promos do not jump), and a new one when
//!   the screen comes back.
//! - Admin preview: a seed held by the preview, new when the editor asks to draw again.
//!
//! Never derive the seed from the clock alone, and never reuse one seed for several calls of one
//! page: the slots of two calls with the same seed draw from the same streams.

use serde::Serialize;
use serde_json::Value;

use crate::Error;
use crate::generated::entities::PromoSlot;
use crate::time::{self, Timestamp};

/// A list gets one promo for each full `ROWS_PER_PROMO` rows.
pub const ROWS_PER_PROMO: u32 = 12;
/// The promos a list gets at most.
pub const LIST_PROMOS_MAX: u32 = 6;
/// A placement's weight, `PROMO_WEIGHT_MIN` to `PROMO_WEIGHT_MAX` of `packages/schema`.
pub const WEIGHT_MIN: u32 = 1;
pub const WEIGHT_MAX: u32 = 100;
/// The weight of a placement that has none.
pub const WEIGHT_DEFAULT: u32 = 1;

/// The slots that run through a list: a block's (`lineup`, `schedule`, `places`), or a screen
/// of the apps' own (`search`, `favorites`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ListSlot {
    Lineup,
    Schedule,
    Places,
    Search,
    Favorites,
}

/// The slots of a detail page or screen, limited by a placement's `targetIds`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DetailSlot {
    Participant,
    Session,
    Place,
    Activity,
}

/// The slots of a screen of the apps' own that shows one promo, in one place, whatever it lists.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScreenSlot {
    More,
}

impl ListSlot {
    pub fn slot(self) -> PromoSlot {
        match self {
            ListSlot::Lineup => PromoSlot::Lineup,
            ListSlot::Schedule => PromoSlot::Schedule,
            ListSlot::Places => PromoSlot::Places,
            ListSlot::Search => PromoSlot::Search,
            ListSlot::Favorites => PromoSlot::Favorites,
        }
    }
}

impl DetailSlot {
    pub fn slot(self) -> PromoSlot {
        match self {
            DetailSlot::Participant => PromoSlot::Participant,
            DetailSlot::Session => PromoSlot::Session,
            DetailSlot::Place => PromoSlot::Place,
            DetailSlot::Activity => PromoSlot::Activity,
        }
    }
}

impl ScreenSlot {
    pub fn slot(self) -> PromoSlot {
        match self {
            ScreenSlot::More => PromoSlot::More,
        }
    }
}

/// The shape of a list: its rows, or its groups' row counts in order.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ListShape {
    Rows(u32),
    Groups(Vec<u32>),
}

/// One slot of a page or screen.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Request {
    /// A `promo@1` block, with its `promoIds` prop.
    Block { promo_ids: Option<Vec<String>> },
    /// The list of a `lineup`, `schedule` or `places` block, or of the apps' search or favorites
    /// screen.
    List { slot: ListSlot, shape: ListShape },
    /// A participant's, session's, place's or activity's detail, with the id of the item on
    /// screen.
    Detail { slot: DetailSlot, target_id: String },
    /// The apps' More screen.
    Screen { slot: ScreenSlot },
}

impl Request {
    /// The slot the request draws for.
    pub fn slot(&self) -> PromoSlot {
        match self {
            Request::Block { .. } => PromoSlot::Block,
            Request::List { slot, .. } => slot.slot(),
            Request::Detail { slot, .. } => slot.slot(),
            Request::Screen { slot } => slot.slot(),
        }
    }

    /// Read a request:
    ///
    /// - `{ slot: "block", promoIds?: [id] }`;
    /// - `{ slot: "lineup" | "schedule" | "places" | "search" | "favorites", rows: n }` or
    ///   `{ ..., groups: [n] }`;
    /// - `{ slot: "participant" | "session" | "place" | "activity", targetId: id }`;
    /// - `{ slot: "more" }`.
    ///
    /// An unknown slot, a list without exactly one of `rows` and `groups`, a detail without
    /// `targetId`, or a key of another kind of slot is an error.
    pub fn from_json(v: &Value) -> Result<Request, Error> {
        let bad = |m: &str| Error::InvalidInput(format!("promo slot: {m}"));
        let Value::Object(o) = v else {
            return Err(bad("must be an object"));
        };
        let slot = o
            .get("slot")
            .and_then(Value::as_str)
            .ok_or_else(|| bad("`slot` is required"))?;
        let allowed: &[&str] = match slot {
            "block" => &["slot", "promoIds"],
            "lineup" | "schedule" | "places" | "search" | "favorites" => {
                &["slot", "rows", "groups"]
            }
            "participant" | "session" | "place" | "activity" => &["slot", "targetId"],
            "more" => &["slot"],
            other => return Err(bad(&format!("unknown slot `{other}`"))),
        };
        for key in ["promoIds", "rows", "groups", "targetId"] {
            if o.contains_key(key) && !allowed.contains(&key) {
                return Err(bad(&format!("`{key}` does not belong to slot `{slot}`")));
            }
        }
        let count = |v: &Value| v.as_u64().and_then(|n| u32::try_from(n).ok());
        let list = |slot| {
            let shape = match (o.get("rows"), o.get("groups")) {
                (Some(rows), None) => {
                    ListShape::Rows(count(rows).ok_or_else(|| bad("`rows` must be a count"))?)
                }
                (None, Some(Value::Array(groups))) => ListShape::Groups(
                    groups
                        .iter()
                        .map(count)
                        .collect::<Option<_>>()
                        .ok_or_else(|| bad("`groups` must be a list of counts"))?,
                ),
                _ => return Err(bad("a list takes either `rows` or `groups`")),
            };
            Ok(Request::List { slot, shape })
        };
        let detail = |slot| {
            let target_id = o
                .get("targetId")
                .and_then(Value::as_str)
                .ok_or_else(|| bad("a detail slot takes `targetId`"))?
                .to_string();
            Ok(Request::Detail { slot, target_id })
        };
        match slot {
            "block" => {
                let promo_ids = match o.get("promoIds") {
                    None | Some(Value::Null) => None,
                    Some(Value::Array(ids)) => Some(
                        ids.iter()
                            .map(|id| id.as_str().map(str::to_string))
                            .collect::<Option<_>>()
                            .ok_or_else(|| bad("`promoIds` must be a list of ids"))?,
                    ),
                    Some(_) => return Err(bad("`promoIds` must be a list of ids")),
                };
                Ok(Request::Block { promo_ids })
            }
            "lineup" => list(ListSlot::Lineup),
            "schedule" => list(ListSlot::Schedule),
            "places" => list(ListSlot::Places),
            "search" => list(ListSlot::Search),
            "favorites" => list(ListSlot::Favorites),
            "participant" => detail(DetailSlot::Participant),
            "session" => detail(DetailSlot::Session),
            "place" => detail(DetailSlot::Place),
            "activity" => detail(DetailSlot::Activity),
            _ => Ok(Request::Screen {
                slot: ScreenSlot::More,
            }),
        }
    }
}

/// A promo a slot shows: its id, and the row (a list of rows), the group (a grouped list) or 0
/// (a block, a detail or a screen) it goes before.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Shown {
    pub before: u32,
    pub promo_id: String,
}

/// What [`draw`] returns. Serialized as `{ slots: [[{ before, promoId }]], nextChange? }`.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Draw {
    /// For each request, in order, the promos it shows: none or one for a block, a detail or a
    /// screen, none to six for a list, by position.
    pub slots: Vec<Vec<Shown>>,
    /// The next instant after `now` at which an item placed in one of the requested slots
    /// starts or stops showing, so the candidates may change: a cached page must not outlive it.
    /// Absent when no date lies ahead.
    #[serde(skip_serializing_if = "Option::is_none", serialize_with = "instant")]
    pub next_change: Option<Timestamp>,
}

fn instant<S: serde::Serializer>(at: &Option<Timestamp>, s: S) -> Result<S::Ok, S::Error> {
    match at {
        Some(at) => s.collect_str(at),
        None => s.serialize_none(),
    }
}

/// A promo that may show in a slot.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Candidate<'a> {
    /// The item's `id`, as served.
    pub id: &'a str,
    /// The weight of its placement in the slot, 1 to 100.
    pub weight: u32,
    key: String,
}

/// The item's dates: `Some((startsAt, endsAt))`, each `None` when absent; `None` when a present
/// one is not an instant.
fn dates(item: &Value) -> Option<(Option<Timestamp>, Option<Timestamp>)> {
    let at = |key: &str| match item.get(key) {
        None | Some(Value::Null) => Some(None),
        Some(v) => v.as_str().and_then(time::parse_instant).map(Some),
    };
    Some((at("startsAt")?, at("endsAt")?))
}

/// The item's placement in `slot`, the first when it has several.
fn placement<'a>(item: &'a Value, slot: &PromoSlot) -> Option<&'a Value> {
    item.get("placements")?
        .as_array()?
        .iter()
        .find(|p| p.get("slot").and_then(Value::as_str) == Some(slot.as_str()))
}

fn weight(placement: &Value) -> u32 {
    match placement.get("weight") {
        Some(Value::Number(n)) => match (n.as_u64(), n.as_i64()) {
            (Some(w), _) => u32::try_from(w).unwrap_or(WEIGHT_MAX),
            (None, Some(_)) => WEIGHT_MIN,
            _ => WEIGHT_DEFAULT,
        }
        .clamp(WEIGHT_MIN, WEIGHT_MAX),
        _ => WEIGHT_DEFAULT,
    }
}

fn targets(placement: &Value, target_id: Option<&str>) -> bool {
    let ids = match placement.get("targetIds") {
        Some(Value::Array(ids)) if !ids.is_empty() => ids,
        _ => return true,
    };
    target_id.is_some_and(|t| {
        ids.iter()
            .any(|id| id.as_str().is_some_and(|id| id.eq_ignore_ascii_case(t)))
    })
}

/// The candidates of `slot` at `now`, in id order. `target_id` is the item on screen of a detail
/// slot; `None` matches only placements without targets.
pub fn candidates<'a>(
    items: &'a [Value],
    slot: &PromoSlot,
    target_id: Option<&str>,
    now: Timestamp,
) -> Vec<Candidate<'a>> {
    let mut out: Vec<Candidate<'a>> = Vec::new();
    for item in items {
        let Some(id) = item.get("id").and_then(Value::as_str) else {
            continue;
        };
        let Some(p) = placement(item, slot) else {
            continue;
        };
        let Some((starts, ends)) = dates(item) else {
            continue;
        };
        let inside = starts.is_none_or(|s| s <= now) && ends.is_none_or(|e| now < e);
        if !inside || !targets(p, target_id) {
            continue;
        }
        let c = Candidate {
            id,
            weight: weight(p),
            key: id.to_ascii_lowercase(),
        };
        // Kept in id order by insertion (a sort would cost the wasm module more), once per id
        // with the higher weight.
        match out.binary_search_by(|o| o.key.cmp(&c.key)) {
            Ok(i) if out[i].weight < c.weight => out[i] = c,
            Ok(_) => {}
            Err(i) => out.insert(i, c),
        }
    }
    out
}

/// SplitMix64 (Steele, Lea and Flood, 2014), the draw's generator.
///
/// The state starts at `seed << 32 | slot << 24 | index` (`slot` the slot's position in
/// `PROMO_SLOTS`: `block` 0 to `activity` 10, `index` the request's position in the call, its low
/// 24 bits). Each output adds `0x9E3779B97F4A7C15` to the state and mixes it:
/// `z = (z ^ z >> 30) * 0xBF58476D1CE4E5B9`, `z = (z ^ z >> 27) * 0x94D049BB133111EB`,
/// `z ^ z >> 31`, wrapping.
#[derive(Debug, Clone)]
pub struct Rng(u64);

impl Rng {
    pub fn new(seed: u32, slot: &PromoSlot, index: usize) -> Rng {
        let slot = PromoSlot::KNOWN
            .iter()
            .position(|s| s == slot)
            .unwrap_or(0xff) as u64;
        Rng(u64::from(seed) << 32 | (slot & 0xff) << 24 | (index as u64 & 0xff_ffff))
    }

    /// A generator whose state starts at `state`.
    pub fn from_state(state: u64) -> Rng {
        Rng(state)
    }

    pub fn next_u64(&mut self) -> u64 {
        self.0 = self.0.wrapping_add(0x9E37_79B9_7F4A_7C15);
        let mut z = self.0;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58_476D_1CE4_E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D0_49BB_1331_11EB);
        z ^ (z >> 31)
    }

    /// A uniform whole number below `n` (`n` > 0): an output below the largest multiple of `n`
    /// that fits, modulo `n`; an output at or above it is drawn again.
    pub fn below(&mut self, n: u64) -> u64 {
        let limit = u64::MAX - u64::MAX % n;
        loop {
            let x = self.next_u64();
            if x < limit {
                return x % n;
            }
        }
    }
}

/// One candidate of `pool` by weight. `None` when `pool` is empty.
pub fn pick<'p, 'a>(pool: &'p [&'p Candidate<'a>], rng: &mut Rng) -> Option<&'p Candidate<'a>> {
    let total: u64 = pool.iter().map(|c| u64::from(c.weight)).sum();
    if total == 0 {
        return None;
    }
    let mut r = rng.below(total);
    for &c in pool {
        let w = u64::from(c.weight);
        if r < w {
            return Some(c);
        }
        r -= w;
    }
    None
}

/// The positions of a list of `rows` rows (see the module's rules).
fn spread(rows: u64) -> Vec<u64> {
    if rows == 0 {
        return Vec::new();
    }
    let count = (rows / u64::from(ROWS_PER_PROMO)).clamp(1, u64::from(LIST_PROMOS_MAX));
    (0..count)
        .map(|k| (2 * k * rows + count) / (2 * count))
        .collect()
}

/// Where a list's promos go: before these rows, or for a grouped list before these groups.
pub fn list_positions(shape: &ListShape) -> Vec<u32> {
    match shape {
        ListShape::Rows(n) => spread(u64::from(*n))
            .into_iter()
            .map(|p| p as u32)
            .collect(),
        ListShape::Groups(groups) => {
            let total = groups.iter().map(|&n| u64::from(n)).sum();
            let mut out: Vec<u32> = Vec::new();
            let mut group = 0;
            let mut start = 0u64;
            // The row the promo before went before.
            let mut last: Option<u64> = None;
            for p in spread(total) {
                // At least 12 rows after the promo before, so never the group it took.
                let from = last.map_or(p, |l| p.max(l + u64::from(ROWS_PER_PROMO)));
                // The first group with rows that starts at or after `from`.
                while group < groups.len() && (start < from || groups[group] == 0) {
                    start += u64::from(groups[group]);
                    group += 1;
                }
                if group == groups.len() {
                    break;
                }
                out.push(group as u32);
                last = Some(start);
            }
            out
        }
    }
}

/// The promos of every slot of one page or screen (see the module's rules). `items` are the
/// `promos` feed's items, `requests` the page's slots in reading order.
pub fn draw(items: &[Value], requests: &[Request], now: Timestamp, seed: u32) -> Draw {
    let mut shown_by_blocks: Vec<String> = Vec::new();
    let slots = requests
        .iter()
        .enumerate()
        .map(|(index, request)| {
            let slot = request.slot();
            let mut rng = Rng::new(seed, &slot, index);
            let shown = |before: u32, c: &Candidate| Shown {
                before,
                promo_id: c.id.to_string(),
            };
            match request {
                Request::Block { promo_ids } => {
                    let all = candidates(items, &slot, None, now);
                    let chosen: Vec<&Candidate> = all
                        .iter()
                        .filter(|c| {
                            promo_ids.as_ref().is_none_or(|ids| {
                                ids.iter().any(|id| id.eq_ignore_ascii_case(c.id))
                            })
                        })
                        .collect();
                    let fresh: Vec<&Candidate> = chosen
                        .iter()
                        .copied()
                        .filter(|c| !shown_by_blocks.contains(&c.key))
                        .collect();
                    let pool = if fresh.is_empty() { &chosen } else { &fresh };
                    let c = pick(pool, &mut rng);
                    if let Some(c) = c {
                        shown_by_blocks.push(c.key.clone());
                    }
                    c.map(|c| shown(0, c)).into_iter().collect()
                }
                Request::Detail { .. } | Request::Screen { .. } => {
                    let target_id = match request {
                        Request::Detail { target_id, .. } => Some(target_id.as_str()),
                        _ => None,
                    };
                    let all = candidates(items, &slot, target_id, now);
                    let pool: Vec<&Candidate> = all.iter().collect();
                    pick(&pool, &mut rng)
                        .map(|c| shown(0, c))
                        .into_iter()
                        .collect()
                }
                Request::List { shape, .. } => {
                    let all = candidates(items, &slot, None, now);
                    let pool: Vec<&Candidate> = all.iter().collect();
                    if pool.is_empty() {
                        return Vec::new();
                    }
                    let mut previous: Option<&Candidate> = None;
                    let mut out = Vec::new();
                    for before in list_positions(shape) {
                        let mut c = pick(&pool, &mut rng);
                        if pool.len() > 1
                            && c.is_some()
                            && c.map(|c| &c.key) == previous.map(|p| &p.key)
                        {
                            c = pick(&pool, &mut rng);
                        }
                        if let Some(c) = c {
                            out.push(shown(before, c));
                            previous = Some(c);
                        }
                    }
                    out
                }
            }
        })
        .collect();
    Draw {
        slots,
        next_change: next_change(items, requests, now),
    }
}

/// The earliest `startsAt` or `endsAt` after `now` of an item placed in a requested slot.
fn next_change(items: &[Value], requests: &[Request], now: Timestamp) -> Option<Timestamp> {
    let slots: Vec<PromoSlot> = requests.iter().map(Request::slot).collect();
    items
        .iter()
        .filter(|item| slots.iter().any(|s| placement(item, s).is_some()))
        .filter_map(dates)
        .flat_map(|(s, e)| [s, e])
        .flatten()
        .filter(|&at| at > now)
        .min()
}

#[cfg(test)]
mod tests {
    use serde_json::json;

    use super::*;

    fn at(s: &str) -> Timestamp {
        time::parse_instant(s).unwrap()
    }

    fn item(id: &str, placements: Value) -> Value {
        json!({ "id": id, "placements": placements })
    }

    fn ids(c: &[Candidate]) -> Vec<String> {
        c.iter().map(|c| c.id.to_string()).collect()
    }

    #[test]
    fn splitmix_matches_the_reference_outputs() {
        // The first outputs of SplitMix64 from state 0 (the reference `splitmix64.c`).
        let mut rng = Rng::from_state(0);
        assert_eq!(rng.next_u64(), 0xE220_A839_7B1D_CDAF);
        assert_eq!(rng.next_u64(), 0x6E78_9E6A_A1B9_65F4);
        assert_eq!(rng.next_u64(), 0x06C4_5D18_8009_454F);
    }

    #[test]
    fn the_stream_depends_on_seed_slot_and_index() {
        let first = |seed, slot: PromoSlot, index| Rng::new(seed, &slot, index).next_u64();
        let a = first(1, PromoSlot::Block, 0);
        assert_ne!(a, first(2, PromoSlot::Block, 0));
        assert_ne!(a, first(1, PromoSlot::Lineup, 0));
        assert_ne!(a, first(1, PromoSlot::Block, 1));
        assert_eq!(a, first(1, PromoSlot::Block, 0));
    }

    #[test]
    fn a_slot_keeps_its_stream_when_slots_are_added_after_it() {
        // The streams of the vectors hang on these positions: new slots go at the end.
        let position = |slot: PromoSlot| PromoSlot::KNOWN.iter().position(|s| *s == slot);
        assert_eq!(position(PromoSlot::Block), Some(0));
        assert_eq!(position(PromoSlot::Place), Some(6));
        assert_eq!(position(PromoSlot::Search), Some(7));
        assert_eq!(position(PromoSlot::Favorites), Some(8));
        assert_eq!(position(PromoSlot::More), Some(9));
        assert_eq!(position(PromoSlot::Activity), Some(10));
    }

    #[test]
    fn the_more_screen_shows_one_promo_without_targets() {
        let items = [
            item("a", json!([{ "slot": "more" }])),
            item("b", json!([{ "slot": "more", "targetIds": ["x"] }])),
            item("c", json!([{ "slot": "lineup" }])),
        ];
        let now = at("2027-01-01T00:00:00Z");
        let request = [Request::Screen {
            slot: ScreenSlot::More,
        }];
        for seed in 0..50 {
            let d = draw(&items, &request, now, seed);
            assert_eq!(
                d.slots,
                [[Shown {
                    before: 0,
                    promo_id: "a".into()
                }]]
            );
        }
    }

    #[test]
    fn a_list_message_and_its_results_open_on_the_same_promo() {
        let items: Vec<Value> = ["a", "b", "c", "d"]
            .iter()
            .map(|id| item(id, json!([{ "slot": "search" }])))
            .collect();
        let now = at("2027-01-01T00:00:00Z");
        let list = |shape| {
            [Request::List {
                slot: ListSlot::Search,
                shape,
            }]
        };
        for seed in 0..200 {
            let message = draw(&items, &list(ListShape::Rows(1)), now, seed);
            let results = draw(
                &items,
                &list(ListShape::Groups(vec![8, 8, 8, 3])),
                now,
                seed,
            );
            assert_eq!(message.slots[0][0], results.slots[0][0], "seed {seed}");
        }
    }

    #[test]
    fn below_stays_below() {
        let mut rng = Rng::new(7, &PromoSlot::Block, 0);
        for n in [1, 2, 3, 100, 101, 6_000] {
            for _ in 0..1000 {
                assert!(rng.below(n) < n);
            }
        }
    }

    #[test]
    fn the_date_window_includes_its_start_and_excludes_its_end() {
        let items = [json!({ "id": "a", "placements": [{ "slot": "block" }],
                              "startsAt": "2027-07-09T10:00:00Z", "endsAt": "2027-07-09T18:00:00Z" })];
        let shows = |now| !candidates(&items, &PromoSlot::Block, None, at(now)).is_empty();
        assert!(!shows("2027-07-09T09:59:59.999Z"));
        assert!(shows("2027-07-09T10:00:00Z"));
        assert!(shows("2027-07-09T17:59:59.999Z"));
        assert!(!shows("2027-07-09T18:00:00Z"));
    }

    #[test]
    fn an_unreadable_date_keeps_the_item_out() {
        let items = [
            json!({ "id": "a", "placements": [{ "slot": "block" }], "endsAt": "soon" }),
            json!({ "id": "b", "placements": [{ "slot": "block" }], "startsAt": null }),
        ];
        let c = candidates(&items, &PromoSlot::Block, None, at("2027-07-09T10:00:00Z"));
        assert_eq!(ids(&c), ["b"]);
    }

    #[test]
    fn weights_are_whole_numbers_from_1_to_100() {
        let w = |weight: Value| {
            let items = [item("a", json!([{ "slot": "block", "weight": weight }]))];
            candidates(&items, &PromoSlot::Block, None, at("2027-01-01T00:00:00Z"))[0].weight
        };
        assert_eq!(w(json!(null)), 1);
        assert_eq!(w(json!(7)), 7);
        assert_eq!(w(json!(0)), 1);
        assert_eq!(w(json!(-3)), 1);
        assert_eq!(w(json!(250)), 100);
        assert_eq!(w(json!(2.5)), 1);
        assert_eq!(w(json!("5")), 1);
    }

    #[test]
    fn targets_limit_a_detail_slot() {
        let items = [
            item("a", json!([{ "slot": "place", "targetIds": ["P1", "p2"] }])),
            item("b", json!([{ "slot": "place", "targetIds": [] }])),
            item("c", json!([{ "slot": "place" }])),
        ];
        let now = at("2027-01-01T00:00:00Z");
        let c = |t| ids(&candidates(&items, &PromoSlot::Place, t, now));
        assert_eq!(c(Some("p1")), ["a", "b", "c"]);
        assert_eq!(c(Some("p3")), ["b", "c"]);
        assert_eq!(c(None), ["b", "c"]);
    }

    #[test]
    fn candidates_are_in_id_order_once_each() {
        let items = [
            item("c", json!([{ "slot": "block" }])),
            json!("not an item"),
            json!({ "placements": [{ "slot": "block" }] }),
            item("A", json!([{ "slot": "block", "weight": 2 }])),
            item("b", json!([{ "slot": "lineup" }])),
            item("a", json!([{ "slot": "block", "weight": 5 }])),
        ];
        let c = candidates(&items, &PromoSlot::Block, None, at("2027-01-01T00:00:00Z"));
        assert_eq!(ids(&c), ["a", "c"]);
        assert_eq!(c[0].weight, 5);
    }

    #[test]
    fn list_positions_at_the_edges() {
        let rows = |n| list_positions(&ListShape::Rows(n));
        assert_eq!(rows(0), Vec::<u32>::new());
        assert_eq!(rows(1), [0]);
        assert_eq!(rows(11), [0]);
        assert_eq!(rows(12), [0]);
        assert_eq!(rows(23), [0]);
        assert_eq!(rows(24), [0, 12]);
        assert_eq!(rows(35), [0, 18]);
        assert_eq!(rows(72), [0, 12, 24, 36, 48, 60]);
        assert_eq!(rows(73), [0, 12, 24, 37, 49, 61]);
        assert_eq!(rows(600), [0, 100, 200, 300, 400, 500]);
        assert_eq!(rows(u32::MAX).len(), 6);
    }

    #[test]
    fn a_grouped_list_never_puts_a_promo_inside_a_group() {
        let groups = |g: &[u32]| list_positions(&ListShape::Groups(g.to_vec()));
        assert_eq!(groups(&[]), Vec::<u32>::new());
        assert_eq!(groups(&[0, 0]), Vec::<u32>::new());
        assert_eq!(groups(&[5]), [0]);
        assert_eq!(groups(&[0, 5]), [1]);
        assert_eq!(groups(&[12, 12]), [0, 1]);
        assert_eq!(groups(&[5, 5, 5, 5, 5]), [0, 3]);
        assert_eq!(groups(&[100, 10]), [0, 1]);
        assert_eq!(groups(&[30, 0, 1]), [0, 2]);
        assert_eq!(groups(&[40]), [0]);
        // A position moved past a short group is not one row after the promo before it.
        assert_eq!(groups(&[1, 22, 1, 12]), [0, 2]);
        assert_eq!(groups(&[1, 22, 1, 12, 12]), [0, 2, 4]);
        // A position inside a group is pushed on to the next group 12 rows on.
        assert_eq!(groups(&[8, 30, 4, 22]), [0, 2]);
        assert_eq!(
            groups(&[5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 5, 2]),
            [0, 3, 6, 9, 12]
        );
        assert_eq!(
            groups(&[7, 7, 7, 7, 7, 7, 7, 7, 7, 7, 2]),
            [0, 2, 4, 6, 8, 10]
        );
    }

    #[test]
    fn a_grid_in_lines_keeps_its_promos_12_cards_apart() {
        for columns in 1..=13u32 {
            for cards in 0..=150u32 {
                let mut lines = vec![columns; (cards / columns) as usize];
                if cards % columns > 0 {
                    lines.push(cards % columns);
                }
                let starts: Vec<u32> = lines
                    .iter()
                    .scan(0, |row, &n| {
                        let start = *row;
                        *row += n;
                        Some(start)
                    })
                    .collect();
                let got: Vec<u32> = list_positions(&ListShape::Groups(lines))
                    .into_iter()
                    .map(|g| starts[g as usize])
                    .collect();
                let rows = list_positions(&ListShape::Rows(cards));
                let case = format!("{cards} cards in lines of {columns}");
                assert_eq!(got.first(), rows.first(), "{case}");
                assert!(got.len() <= rows.len(), "{case}");
                assert!(got.windows(2).all(|w| w[1] - w[0] >= 12), "{case}");
                if 12 % columns == 0 {
                    assert_eq!(got.len(), rows.len(), "{case}");
                }
            }
        }
    }

    fn block_items() -> Vec<Value> {
        vec![
            item("a", json!([{ "slot": "block", "weight": 1 }])),
            item("b", json!([{ "slot": "block", "weight": 3 }])),
            item("c", json!([{ "slot": "block", "weight": 6 }])),
        ]
    }

    #[test]
    fn the_weights_hold_over_many_draws() {
        let items = block_items();
        let now = at("2027-01-01T00:00:00Z");
        let request = [Request::Block { promo_ids: None }];
        let mut counts = [0u32; 3];
        let n = 60_000;
        for seed in 0..n {
            let d = draw(&items, &request, now, seed);
            let id = &d.slots[0][0].promo_id;
            counts[usize::from(id.as_bytes()[0] - b'a')] += 1;
        }
        // Expected 6,000, 18,000 and 36,000; four standard deviations at most.
        for (count, weight) in counts.iter().zip([1.0, 3.0, 6.0]) {
            let p = weight / 10.0;
            let expected = f64::from(n) * p;
            let sd = (f64::from(n) * p * (1.0 - p)).sqrt();
            assert!(
                (f64::from(*count) - expected).abs() < 4.0 * sd,
                "{counts:?} against weights 1, 3, 6"
            );
        }
    }

    #[test]
    fn two_blocks_differ_while_another_candidate_is_left() {
        let items = block_items();
        let now = at("2027-01-01T00:00:00Z");
        let blocks = vec![Request::Block { promo_ids: None }; 4];
        for seed in 0..500 {
            let d = draw(&items, &blocks, now, seed);
            let shown: Vec<&str> = d.slots.iter().map(|s| s[0].promo_id.as_str()).collect();
            let mut first_three = shown[..3].to_vec();
            first_three.sort_unstable();
            assert_eq!(first_three, ["a", "b", "c"], "seed {seed}");
        }
    }

    #[test]
    fn a_list_redraws_a_repeat_once() {
        // Two candidates of equal weight: without the redraw a repeat has a chance of 1/2, with
        // it 1/4.
        let items = [
            item("a", json!([{ "slot": "lineup" }])),
            item("b", json!([{ "slot": "lineup" }])),
        ];
        let now = at("2027-01-01T00:00:00Z");
        let request = [Request::List {
            slot: ListSlot::Lineup,
            shape: ListShape::Rows(24),
        }];
        let n = 20_000;
        let repeats = (0..n)
            .filter(|&seed| {
                let d = draw(&items, &request, now, seed);
                d.slots[0][0].promo_id == d.slots[0][1].promo_id
            })
            .count();
        let share = repeats as f64 / f64::from(n);
        assert!((share - 0.25).abs() < 0.02, "{share}");
    }

    #[test]
    fn the_feed_order_changes_nothing() {
        let mut items = block_items();
        items.push(item("d", json!([{ "slot": "lineup", "weight": 4 }])));
        let now = at("2027-01-01T00:00:00Z");
        let requests = [
            Request::Block { promo_ids: None },
            Request::List {
                slot: ListSlot::Lineup,
                shape: ListShape::Rows(50),
            },
        ];
        let reversed: Vec<Value> = items.iter().rev().cloned().collect();
        for seed in 0..200 {
            assert_eq!(
                draw(&items, &requests, now, seed),
                draw(&reversed, &requests, now, seed)
            );
        }
    }

    #[test]
    fn requests_read_their_json() {
        let r = |v: Value| Request::from_json(&v);
        assert_eq!(
            r(json!({ "slot": "block" })).unwrap(),
            Request::Block { promo_ids: None }
        );
        assert_eq!(
            r(json!({ "slot": "schedule", "groups": [3, 4] })).unwrap(),
            Request::List {
                slot: ListSlot::Schedule,
                shape: ListShape::Groups(vec![3, 4])
            }
        );
        assert_eq!(
            r(json!({ "slot": "session", "targetId": "s" })).unwrap(),
            Request::Detail {
                slot: DetailSlot::Session,
                target_id: "s".into()
            }
        );
        assert_eq!(
            r(json!({ "slot": "search", "rows": 1 })).unwrap(),
            Request::List {
                slot: ListSlot::Search,
                shape: ListShape::Rows(1)
            }
        );
        assert_eq!(
            r(json!({ "slot": "favorites", "groups": [2, 5] })).unwrap(),
            Request::List {
                slot: ListSlot::Favorites,
                shape: ListShape::Groups(vec![2, 5])
            }
        );
        assert_eq!(
            r(json!({ "slot": "activity", "targetId": "a" })).unwrap(),
            Request::Detail {
                slot: DetailSlot::Activity,
                target_id: "a".into()
            }
        );
        assert_eq!(
            r(json!({ "slot": "more" })).unwrap(),
            Request::Screen {
                slot: ScreenSlot::More
            }
        );
        for bad in [
            json!([]),
            json!({}),
            json!({ "slot": "footer" }),
            json!({ "slot": "lineup" }),
            json!({ "slot": "lineup", "rows": 3, "groups": [3] }),
            json!({ "slot": "lineup", "rows": -1 }),
            json!({ "slot": "lineup", "rows": 3, "targetId": "x" }),
            json!({ "slot": "block", "rows": 3 }),
            json!({ "slot": "block", "promoIds": "a" }),
            json!({ "slot": "place" }),
            json!({ "slot": "activity" }),
            json!({ "slot": "activity", "targetId": "x", "rows": 1 }),
            json!({ "slot": "place", "targetId": "x", "promoIds": [] }),
            json!({ "slot": "search" }),
            json!({ "slot": "favorites", "targetId": "x", "rows": 1 }),
            json!({ "slot": "more", "rows": 1 }),
            json!({ "slot": "more", "targetId": "x" }),
            json!({ "slot": "more", "promoIds": [] }),
        ] {
            assert!(
                matches!(r(bad.clone()), Err(Error::InvalidInput(_))),
                "{bad}"
            );
        }
    }
}
