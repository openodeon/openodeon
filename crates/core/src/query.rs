//! DataQuery resolution. The rules are written once, in `packages/schema/src/query.ts`; this is
//! their implementation, and `packages/schema/vectors/query.json` checks it on every binding.
//!
//! 1. Take the items of `query.source` in stored order. An unknown source, or `custom` without
//!    a valid `collection` key, resolves to an empty list. Items that are not JSON objects are
//!    skipped.
//! 2. Apply each filter key that means something for the source, and ignore the others, as
//!    well as unknown keys and values of the wrong type:
//!    - `day` (`YYYY-MM-DD`, sessions): the session's festival day equals `day`. The festival
//!      day of a session with `startsAt` is the local date, in the edition's time zone, of its
//!      local start time minus `dayStartsAt` (so a start before `dayStartsAt` belongs to the
//!      previous date). Without `startsAt`, it is the session's own `day`; with neither, none.
//!    - `from`, `to` (`YYYY-MM-DD`, sessions): the festival day is on or after `from`, on or
//!      before `to`. A session with no festival day matches neither.
//!    - `seasonId` (sessions): `from` and `to` of the season `ctx.seasons` holds under that id;
//!      a season it does not hold matches nothing.
//!    - `placeId`, `categoryId` (sessions): exact match. `participantId` (sessions): one of
//!      `participants` has that `participantId` (the sessions that name a participant; with
//!      those of their activities, `activityId`, a participant's sessions). `activityId`
//!      (sessions): `activityIds` holds it.
//!    - `when` (sessions), against `ctx.now`. `upcoming`: `endsAt > now`, or `startsAt > now`
//!      without `endsAt`. `now`: `startsAt <= now < endsAt`. `next`: `startsAt > now`.
//!      `today`: the festival day equals the festival day of `now`. `thisWeek`, `thisMonth`:
//!      `upcoming`, and the festival day is in the ISO week (Monday to Sunday) or the calendar
//!      month of the festival day of `now`. `past`: a session with `startsAt` that is not
//!      `upcoming`. `now` and `next` skip cancelled and postponed sessions (with `cancelledAt`
//!      or `postponedAt`); the others keep them.
//!    - `tagId` (sessions, participants, activities, places, partners, articles, faqs): `tagIds`
//!      holds it. A served session's `tagIds` hold its own, its activities' and its
//!      participants'.
//!    - `activityTypeId` (activities): exact match; an activity without a type never matches.
//!    - `kind` (places, tags): exact match.
//!    - `rank` (participants, an integer from 1): exact match.
//!    - `data` (custom, an object of top-level property to string, number or boolean): every
//!      pair matches `data[property]`, which equals the value or is an array holding it.
//!
//!    A `startsAt` that does not parse counts as absent, and `endsAt` counts only with a
//!    `startsAt` (the schema forbids one without the other).
//! 3. Sort, when the sort means something for the source (otherwise stored order):
//!    - `start` (sessions): sessions with a festival day first, by day; within a day, timed
//!      sessions by `startsAt`, then title, then stored order, and after them the untimed ones
//!      by `position`, then id. Sessions with no day come last, by `position`, then id.
//!      (seasons): by `startsOn` (absent last), then id.
//!    - `startDesc` (sessions): `start` with the days and the start times reversed, every other
//!      key as in `start`. (seasons): by `startsOn` newest first (absent last), then id.
//!    - `title`: the lowercased display name (sessions, activities, articles and pages `title`,
//!      a session's being the served, derived one; participants `sortName` or else `name`;
//!      places, categories, seasons, tags and partners `name`; faqs `question`), then for
//!      sessions `startsAt` (absent last), then stored order. Not for media or custom items.
//!    - `position` (every source with `position`): ascending, absent last, then id.
//!    - `rank` (participants): ascending, absent last, then `position`, then id.
//!    - `published` (articles): `pinned` first, then `publishedAt` newest first (absent last),
//!      then id.
//!
//!    Strings compare by Unicode code point; ids by their UTF-8 bytes (the same order).
//! 4. `limit` (an integer from 0 to 500) keeps the first N. Any other limit is ignored.

use std::borrow::Cow;
use std::cmp::Ordering;

use serde_json::Value;

use crate::Error;
use crate::time::{self, Date, Time, TimeZone, Timestamp};

/// Largest accepted `limit`.
pub const MAX_LIMIT: u64 = 500;

/// What a query reads. `Custom` holds the collection key; its feed is `collection:<key>`.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Source {
    Sessions,
    Participants,
    Activities,
    Places,
    Categories,
    Seasons,
    Tags,
    Partners,
    Articles,
    Faqs,
    Pages,
    Media,
    Custom(String),
}

const NAMED_SOURCES: [(&str, Source); 12] = [
    ("sessions", Source::Sessions),
    ("participants", Source::Participants),
    ("activities", Source::Activities),
    ("places", Source::Places),
    ("categories", Source::Categories),
    ("seasons", Source::Seasons),
    ("tags", Source::Tags),
    ("partners", Source::Partners),
    ("articles", Source::Articles),
    ("faqs", Source::Faqs),
    ("pages", Source::Pages),
    ("media", Source::Media),
];

/// A collection key: lowercase letters and digits in dash-separated runs (`slug` in the schema).
fn is_slug(s: &str) -> bool {
    !s.is_empty()
        && s.split('-').all(|run| {
            !run.is_empty()
                && run
                    .bytes()
                    .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit())
        })
}

impl Source {
    /// The source whose items a feed serves: `sessions`, ..., `collection:<key>`.
    pub fn from_feed_name(name: &str) -> Option<Source> {
        if let Some(key) = name.strip_prefix("collection:") {
            return is_slug(key).then(|| Source::Custom(key.to_string()));
        }
        NAMED_SOURCES
            .iter()
            .find(|(n, _)| *n == name)
            .map(|(_, s)| s.clone())
    }

    /// The name of the feed that serves this source's items.
    pub fn feed_name(&self) -> Cow<'static, str> {
        match self {
            Source::Custom(key) => Cow::Owned(format!("collection:{key}")),
            s => Cow::Borrowed(
                NAMED_SOURCES
                    .iter()
                    .find(|(_, x)| x == s)
                    .map_or("", |(n, _)| n),
            ),
        }
    }

    fn has_tags(&self) -> bool {
        matches!(
            self,
            Source::Sessions
                | Source::Participants
                | Source::Activities
                | Source::Places
                | Source::Partners
                | Source::Articles
                | Source::Faqs
        )
    }

    fn has_position(&self) -> bool {
        !matches!(self, Source::Articles | Source::Media | Source::Seasons)
    }

    /// The field(s) the `title` sort reads, first present wins. Empty when it has none.
    fn display_fields(&self) -> &'static [&'static str] {
        match self {
            Source::Sessions | Source::Activities | Source::Articles | Source::Pages => &["title"],
            Source::Participants => &["sortName", "name"],
            Source::Places
            | Source::Categories
            | Source::Seasons
            | Source::Tags
            | Source::Partners => &["name"],
            Source::Faqs => &["question"],
            Source::Media | Source::Custom(_) => &[],
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum When {
    Upcoming,
    Now,
    Next,
    Today,
    ThisWeek,
    ThisMonth,
    Past,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Sort {
    Start,
    StartDesc,
    Title,
    Position,
    Rank,
    Published,
}

#[derive(Debug, Clone, Default, PartialEq)]
pub struct Filter {
    pub day: Option<Date>,
    pub from: Option<Date>,
    pub to: Option<Date>,
    pub season_id: Option<String>,
    pub place_id: Option<String>,
    pub category_id: Option<String>,
    pub participant_id: Option<String>,
    pub activity_id: Option<String>,
    pub activity_type_id: Option<String>,
    pub when: Option<When>,
    pub tag_id: Option<String>,
    pub kind: Option<String>,
    pub rank: Option<i64>,
    /// `data` pairs with a string, number or boolean value, in key order.
    pub data: Vec<(String, Value)>,
}

/// A parsed DataQuery. `source` is `None` when the query names an unknown source.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct DataQuery {
    pub source: Option<Source>,
    pub filter: Filter,
    pub sort: Option<Sort>,
    pub limit: Option<usize>,
}

impl DataQuery {
    /// Read a DataQuery from JSON leniently. Never fails: anything unrecognized is ignored, and
    /// a query that is not an object or names an unknown source resolves to nothing.
    pub fn from_json(v: &Value) -> DataQuery {
        let str_of = |v: Option<&Value>| v.and_then(Value::as_str).map(str::to_string);
        let source = match v.get("source").and_then(Value::as_str) {
            Some("custom") => v
                .get("collection")
                .and_then(Value::as_str)
                .filter(|k| is_slug(k))
                .map(|k| Source::Custom(k.to_string())),
            None => None,
            Some(name) => Source::from_feed_name(name).filter(|s| !matches!(s, Source::Custom(_))),
        };
        let date = |v: Option<&Value>| v.and_then(Value::as_str).and_then(time::parse_date);
        let f = v.get("filter");
        let field = |k: &str| f.and_then(|f| f.get(k));
        let filter = Filter {
            day: date(field("day")),
            from: date(field("from")),
            to: date(field("to")),
            season_id: str_of(field("seasonId")),
            place_id: str_of(field("placeId")),
            category_id: str_of(field("categoryId")),
            participant_id: str_of(field("participantId")),
            activity_id: str_of(field("activityId")),
            activity_type_id: str_of(field("activityTypeId")),
            when: match field("when").and_then(Value::as_str) {
                Some("upcoming") => Some(When::Upcoming),
                Some("now") => Some(When::Now),
                Some("next") => Some(When::Next),
                Some("today") => Some(When::Today),
                Some("thisWeek") => Some(When::ThisWeek),
                Some("thisMonth") => Some(When::ThisMonth),
                Some("past") => Some(When::Past),
                _ => None,
            },
            tag_id: str_of(field("tagId")),
            kind: str_of(field("kind")),
            rank: field("rank").and_then(Value::as_i64).filter(|r| *r >= 1),
            data: field("data")
                .and_then(Value::as_object)
                .map(|m| {
                    m.iter()
                        .filter(|(_, v)| v.is_string() || v.is_number() || v.is_boolean())
                        .map(|(k, v)| (k.clone(), v.clone()))
                        .collect()
                })
                .unwrap_or_default(),
        };
        let sort = match v.get("sort").and_then(Value::as_str) {
            Some("start") => Some(Sort::Start),
            Some("startDesc") => Some(Sort::StartDesc),
            Some("title") => Some(Sort::Title),
            Some("position") => Some(Sort::Position),
            Some("rank") => Some(Sort::Rank),
            Some("published") => Some(Sort::Published),
            _ => None,
        };
        let limit = v
            .get("limit")
            .and_then(Value::as_u64)
            .filter(|n| *n <= MAX_LIMIT)
            .map(|n| n as usize);
        DataQuery {
            source,
            filter,
            sort,
            limit,
        }
    }
}

/// The current time, the edition's time zone and the local time a festival day starts.
#[derive(Debug, Clone)]
pub struct ResolveContext {
    pub now: Timestamp,
    pub time_zone: TimeZone,
    /// `00:00` unless the context sets `dayStartsAt`.
    pub day_starts_at: Time,
    /// The event's seasons: id, first day, last day.
    pub seasons: Vec<(String, Date, Date)>,
}

impl ResolveContext {
    /// Read `{ now, timeZone, dayStartsAt? }`. `now` is an RFC 3339 instant or milliseconds
    /// since the epoch; `timeZone` is an IANA name; `dayStartsAt` is a local `HH:MM`, and
    /// absent (or `null`) means `00:00`; `seasons`, absent or `null` for none, is an object of
    /// season id to `{ startsOn, endsOn }` (`YYYY-MM-DD`). A missing or invalid `now` or
    /// `timeZone`, or an invalid `dayStartsAt` or `seasons`, is an error.
    pub fn from_json(v: &Value) -> Result<ResolveContext, Error> {
        let now = match v.get("now") {
            Some(Value::String(s)) => time::parse_instant(s),
            Some(Value::Number(n)) => n
                .as_i64()
                .or_else(|| n.as_f64().filter(|f| f.is_finite()).map(|f| f as i64))
                .and_then(time::from_epoch_ms),
            _ => None,
        }
        .ok_or_else(|| {
            Error::InvalidContext("`now` must be an RFC 3339 instant or epoch ms".into())
        })?;
        let name = v
            .get("timeZone")
            .and_then(Value::as_str)
            .ok_or_else(|| Error::InvalidContext("`timeZone` is required".into()))?;
        let time_zone = time::time_zone(name)
            .ok_or_else(|| Error::InvalidContext(format!("unknown time zone `{name}`")))?;
        let day_starts_at = match v.get("dayStartsAt") {
            None | Some(Value::Null) => Time::midnight(),
            Some(t) => t.as_str().and_then(time::parse_local_time).ok_or_else(|| {
                Error::InvalidContext("`dayStartsAt` must be a local time `HH:MM`".into())
            })?,
        };
        let seasons = match v.get("seasons") {
            None | Some(Value::Null) => Vec::new(),
            Some(s) => seasons_of(s).ok_or_else(|| {
                Error::InvalidContext(
                    "`seasons` must map ids to `{ startsOn, endsOn }` dates `YYYY-MM-DD`".into(),
                )
            })?,
        };
        Ok(ResolveContext {
            now,
            time_zone,
            day_starts_at,
            seasons,
        })
    }

    /// The festival day `at` belongs to.
    pub fn festival_day(&self, at: Timestamp) -> Date {
        time::festival_day(at, &self.time_zone, self.day_starts_at)
    }

    /// The first and last day of the season `id`, when the context holds it.
    fn season(&self, id: &str) -> Option<(Date, Date)> {
        self.seasons
            .iter()
            .find(|(s, _, _)| s == id)
            .map(|(_, from, to)| (*from, *to))
    }
}

/// `{ id: { startsOn, endsOn } }` as (id, first day, last day). `None` when anything is invalid.
fn seasons_of(v: &Value) -> Option<Vec<(String, Date, Date)>> {
    v.as_object()?
        .iter()
        .map(|(id, s)| {
            let day = |k: &str| s.get(k).and_then(Value::as_str).and_then(time::parse_date);
            Some((id.clone(), day("startsOn")?, day("endsOn")?))
        })
        .collect()
}

fn instant(item: &Value, key: &str) -> Option<Timestamp> {
    item.get(key)
        .and_then(Value::as_str)
        .and_then(time::parse_instant)
}

/// `startsAt` and `endsAt`. `endsAt` counts only with a `startsAt` that parses.
fn times(item: &Value) -> (Option<Timestamp>, Option<Timestamp>) {
    let start = instant(item, "startsAt");
    (start, start.and(instant(item, "endsAt")))
}

fn str_field<'a>(item: &'a Value, key: &str) -> Option<&'a str> {
    item.get(key).and_then(Value::as_str)
}

fn int_field(item: &Value, key: &str) -> Option<i64> {
    item.get(key).and_then(Value::as_i64)
}

fn display<'a>(item: &'a Value, source: &Source) -> &'a str {
    source
        .display_fields()
        .iter()
        .find_map(|k| str_field(item, k))
        .unwrap_or("")
}

/// The fields of an item that the resolver parses: the session times and `day`,
/// `publishedAt`, and the lowercased display name. A long-lived collection computes them once
/// per item, so each query only reads them (see [`resolve_keyed`]).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ItemKeys {
    starts_at: Option<Timestamp>,
    ends_at: Option<Timestamp>,
    day: Option<Date>,
    published_at: Option<Timestamp>,
    title_lower: String,
}

impl ItemKeys {
    /// Keys of an item of `source`. The display name depends on the source.
    pub fn for_source(item: &Value, source: &Source) -> ItemKeys {
        let (starts_at, ends_at) = times(item);
        ItemKeys {
            starts_at,
            ends_at,
            day: str_field(item, "day").and_then(time::parse_date),
            published_at: instant(item, "publishedAt"),
            title_lower: display(item, source).to_lowercase(),
        }
    }
}

/// An item as the resolver sees it: either a bare JSON value, whose keys are parsed on each
/// use, or a value with its precomputed [`ItemKeys`]. Both give the same answers.
trait Candidate<'a>: Copy {
    fn item(self) -> &'a Value;
    fn starts_at(self) -> Option<Timestamp>;
    fn ends_at(self) -> Option<Timestamp>;
    fn day(self) -> Option<Date>;
    fn published_at(self) -> Option<Timestamp>;
    fn title_lower(self, source: &Source) -> Cow<'a, str>;
}

impl<'a> Candidate<'a> for &'a Value {
    fn item(self) -> &'a Value {
        self
    }
    fn starts_at(self) -> Option<Timestamp> {
        times(self).0
    }
    fn ends_at(self) -> Option<Timestamp> {
        times(self).1
    }
    fn day(self) -> Option<Date> {
        str_field(self, "day").and_then(time::parse_date)
    }
    fn published_at(self) -> Option<Timestamp> {
        instant(self, "publishedAt")
    }
    fn title_lower(self, source: &Source) -> Cow<'a, str> {
        Cow::Owned(display(self, source).to_lowercase())
    }
}

impl<'a> Candidate<'a> for (&'a Value, &'a ItemKeys) {
    fn item(self) -> &'a Value {
        self.0
    }
    fn starts_at(self) -> Option<Timestamp> {
        self.1.starts_at
    }
    fn ends_at(self) -> Option<Timestamp> {
        self.1.ends_at
    }
    fn day(self) -> Option<Date> {
        self.1.day
    }
    fn published_at(self) -> Option<Timestamp> {
        self.1.published_at
    }
    fn title_lower(self, _: &Source) -> Cow<'a, str> {
        Cow::Borrowed(&self.1.title_lower)
    }
}

/// A session's festival day: from `startsAt` when it has one, else its own `day`.
fn festival_day<'a>(c: impl Candidate<'a>, ctx: &ResolveContext) -> Option<Date> {
    match c.starts_at() {
        Some(s) => Some(ctx.festival_day(s)),
        None => c.day(),
    }
}

/// A session that will not take place as planned: one with a `cancelledAt` or a `postponedAt`
/// (any value but null).
fn called_off(item: &Value) -> bool {
    ["cancelledAt", "postponedAt"]
        .iter()
        .any(|k| item.get(k).is_some_and(|v| !v.is_null()))
}

/// Whether a session has not ended: `endsAt > now`, or `startsAt > now` without `endsAt`.
fn upcoming<'a>(c: impl Candidate<'a>, now: Timestamp) -> bool {
    match (c.starts_at(), c.ends_at()) {
        (_, Some(e)) => e > now,
        (Some(s), None) => s > now,
        (None, None) => false,
    }
}

/// The days of the ISO week (Monday to Sunday) holding `day`.
fn week_of(day: Date) -> (Date, Date) {
    let back = i64::from(day.weekday().to_monday_zero_offset());
    let monday = day.checked_sub(jiff::Span::new().days(back)).unwrap_or(day);
    let sunday = monday.checked_add(jiff::Span::new().days(6)).unwrap_or(day);
    (monday, sunday)
}

fn matches_when<'a>(c: impl Candidate<'a>, when: When, ctx: &ResolveContext) -> bool {
    let now = ctx.now;
    let (start, end) = (c.starts_at(), c.ends_at());
    let today = || ctx.festival_day(now);
    match when {
        When::Upcoming => upcoming(c, now),
        When::Now => {
            !called_off(c.item())
                && matches!((start, end), (Some(s), Some(e)) if s <= now && now < e)
        }
        When::Next => !called_off(c.item()) && start.is_some_and(|s| s > now),
        When::Today => festival_day(c, ctx) == Some(today()),
        When::ThisWeek => {
            let (monday, sunday) = week_of(today());
            upcoming(c, now) && festival_day(c, ctx).is_some_and(|d| monday <= d && d <= sunday)
        }
        When::ThisMonth => {
            let today = today();
            upcoming(c, now)
                && festival_day(c, ctx)
                    .is_some_and(|d| d.year() == today.year() && d.month() == today.month())
        }
        When::Past => start.is_some() && !upcoming(c, now),
    }
}

/// Whether a session's festival day is within the days the filter's `from`, `to` and `seasonId`
/// leave. True when the filter names none of them.
fn in_window<'a>(c: impl Candidate<'a>, f: &Filter, ctx: &ResolveContext) -> bool {
    let season = match f.season_id.as_deref() {
        Some(id) => match ctx.season(id) {
            Some(days) => Some(days),
            None => return false,
        },
        None => None,
    };
    if f.from.is_none() && f.to.is_none() && season.is_none() {
        return true;
    }
    let Some(day) = festival_day(c, ctx) else {
        return false;
    };
    f.from.is_none_or(|from| day >= from)
        && f.to.is_none_or(|to| day <= to)
        && season.is_none_or(|(from, to)| from <= day && day <= to)
}

/// JSON scalar equality, numbers compared by value (`1` equals `1.0`).
fn scalar_eq(a: &Value, b: &Value) -> bool {
    match (a, b) {
        (Value::Number(x), Value::Number(y)) => x.as_f64() == y.as_f64(),
        _ => a == b,
    }
}

fn matches_data(item: &Value, data: &[(String, Value)]) -> bool {
    let Some(d) = item.get("data") else {
        return data.is_empty();
    };
    data.iter().all(|(k, want)| match d.get(k) {
        Some(Value::Array(a)) => a.iter().any(|v| scalar_eq(v, want)),
        Some(v) => scalar_eq(v, want),
        None => false,
    })
}

fn has_tag(item: &Value, tag: &str) -> bool {
    holds(item, "tagIds", tag)
}

/// Whether the item's array of ids `key` holds `id`.
fn holds(item: &Value, key: &str, id: &str) -> bool {
    item.get(key)
        .and_then(Value::as_array)
        .is_some_and(|a| a.iter().any(|t| t.as_str() == Some(id)))
}

/// Whether one of the session's `participants` has `participantId` `id`.
fn has_participant(item: &Value, id: &str) -> bool {
    item.get("participants")
        .and_then(Value::as_array)
        .is_some_and(|a| {
            a.iter()
                .any(|p| p.get("participantId").and_then(Value::as_str) == Some(id))
        })
}

/// Ascending, `None` last.
fn some_first<T: Ord>(a: Option<T>, b: Option<T>) -> Ordering {
    match (a, b) {
        (Some(x), Some(y)) => x.cmp(&y),
        (Some(_), None) => Ordering::Less,
        (None, Some(_)) => Ordering::Greater,
        (None, None) => Ordering::Equal,
    }
}

fn id(item: &Value) -> &str {
    str_field(item, "id").unwrap_or("")
}

fn by_position_then_id(a: &Value, b: &Value) -> Ordering {
    some_first(int_field(a, "position"), int_field(b, "position")).then_with(|| id(a).cmp(id(b)))
}

/// Resolve `query` against `items` (the source's items in stored order). Returns references
/// to the matching items, in result order.
pub fn resolve<'a>(query: &DataQuery, items: &'a [Value], ctx: &ResolveContext) -> Vec<&'a Value> {
    resolve_candidates(query, items.iter(), ctx)
}

/// [`resolve`] over items whose keys were computed beforehand with [`ItemKeys::for_source`]
/// for the query's source. Each pair must hold an item and its own keys. Gives the same
/// result as [`resolve`] over the same items in the same order.
pub fn resolve_keyed<'a>(
    query: &DataQuery,
    items: impl IntoIterator<Item = (&'a Value, &'a ItemKeys)>,
    ctx: &ResolveContext,
) -> Vec<&'a Value> {
    resolve_candidates(query, items.into_iter(), ctx)
}

fn resolve_candidates<'a, C: Candidate<'a>>(
    query: &DataQuery,
    items: impl Iterator<Item = C>,
    ctx: &ResolveContext,
) -> Vec<&'a Value> {
    let Some(source) = &query.source else {
        return Vec::new();
    };
    let f = &query.filter;
    let sessions = *source == Source::Sessions;
    let str_is = |c: C, key: &str, want: &Option<String>| {
        want.as_deref()
            .is_none_or(|w| str_field(c.item(), key) == Some(w))
    };
    let mut out: Vec<C> = items
        .filter(|c| c.item().is_object())
        .filter(|c| {
            !sessions
                || (f.day.is_none_or(|day| festival_day(*c, ctx) == Some(day))
                    && in_window(*c, f, ctx)
                    && str_is(*c, "categoryId", &f.category_id)
                    && str_is(*c, "placeId", &f.place_id)
                    && f.participant_id
                        .as_deref()
                        .is_none_or(|p| has_participant(c.item(), p))
                    && f.activity_id
                        .as_deref()
                        .is_none_or(|a| holds(c.item(), "activityIds", a))
                    && f.when.is_none_or(|w| matches_when(*c, w, ctx)))
        })
        .filter(|c| !source.has_tags() || f.tag_id.as_deref().is_none_or(|t| has_tag(c.item(), t)))
        .filter(|c| !matches!(source, Source::Places | Source::Tags) || str_is(*c, "kind", &f.kind))
        .filter(|c| {
            *source != Source::Activities || str_is(*c, "activityTypeId", &f.activity_type_id)
        })
        .filter(|c| {
            *source != Source::Participants
                || f.rank
                    .is_none_or(|r| int_field(c.item(), "rank") == Some(r))
        })
        .filter(|c| !matches!(source, Source::Custom(_)) || matches_data(c.item(), &f.data))
        .collect();
    // Every sort is stable, so equal keys keep stored order.
    match query.sort {
        Some(sort @ (Sort::Start | Sort::StartDesc)) if sessions => {
            let desc = sort == Sort::StartDesc;
            // Ascending, or descending for `startDesc`.
            let way = |o: Ordering| if desc { o.reverse() } else { o };
            let mut keyed: Vec<(Option<Date>, C)> =
                out.into_iter().map(|c| (festival_day(c, ctx), c)).collect();
            keyed.sort_by(|(da, a), (db, b)| {
                let days = match (da, db) {
                    (Some(x), Some(y)) => way(x.cmp(y)),
                    _ => some_first(*da, *db),
                };
                days.then_with(|| match (a.starts_at(), b.starts_at()) {
                    (Some(x), Some(y)) => way(x.cmp(&y)).then_with(|| {
                        str_field(a.item(), "title")
                            .unwrap_or("")
                            .cmp(str_field(b.item(), "title").unwrap_or(""))
                    }),
                    (Some(_), None) => Ordering::Less,
                    (None, Some(_)) => Ordering::Greater,
                    (None, None) => by_position_then_id(a.item(), b.item()),
                })
            });
            out = keyed.into_iter().map(|(_, c)| c).collect();
        }
        Some(sort @ (Sort::Start | Sort::StartDesc)) if *source == Source::Seasons => {
            let starts = |c: &C| str_field(c.item(), "startsOn").and_then(time::parse_date);
            out.sort_by(|a, b| {
                let days = match (starts(a), starts(b)) {
                    (Some(x), Some(y)) if sort == Sort::StartDesc => y.cmp(&x),
                    (x, y) => some_first(x, y),
                };
                days.then_with(|| id(a.item()).cmp(id(b.item())))
            });
        }
        Some(Sort::Title) if !source.display_fields().is_empty() => {
            let mut keyed: Vec<(Cow<'a, str>, C)> = out
                .into_iter()
                .map(|c| (c.title_lower(source), c))
                .collect();
            keyed.sort_by(|a, b| {
                a.0.cmp(&b.0).then_with(|| {
                    if sessions {
                        some_first(a.1.starts_at(), b.1.starts_at())
                    } else {
                        Ordering::Equal
                    }
                })
            });
            out = keyed.into_iter().map(|(_, c)| c).collect();
        }
        Some(Sort::Position) if source.has_position() => {
            out.sort_by(|a, b| by_position_then_id(a.item(), b.item()));
        }
        Some(Sort::Rank) if *source == Source::Participants => out.sort_by(|a, b| {
            some_first(int_field(a.item(), "rank"), int_field(b.item(), "rank"))
                .then_with(|| by_position_then_id(a.item(), b.item()))
        }),
        Some(Sort::Published) if *source == Source::Articles => out.sort_by(|a, b| {
            let pinned = |c: &C| c.item().get("pinned").and_then(Value::as_bool) == Some(true);
            pinned(b)
                .cmp(&pinned(a))
                .then_with(|| {
                    some_first(
                        a.published_at().map(std::cmp::Reverse),
                        b.published_at().map(std::cmp::Reverse),
                    )
                })
                .then_with(|| id(a.item()).cmp(id(b.item())))
        }),
        _ => {}
    }
    if let Some(limit) = query.limit {
        out.truncate(limit);
    }
    out.into_iter().map(Candidate::item).collect()
}
