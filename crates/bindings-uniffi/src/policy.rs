//! The apps' sync and live-channel policy for Swift and Kotlin: `openodeon_sync::policy`
//! with UniFFI types. Pure: the apps pass every response, line and random draw in, and perform the
//! actions that come back. Held to `packages/schema/vectors/sync.json`.

use std::collections::{BTreeSet, HashMap};
use std::sync::{Arc, Mutex, MutexGuard};

use openodeon_core::generated::LayoutSnapshot;
use openodeon_sync::editions;
use openodeon_sync::policy::{self as p, answers, live, needed, retry, round};

use crate::CoreError;

fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
    // The policy does not panic on any input; if a lock is poisoned anyway, keep serving.
    m.lock().unwrap_or_else(|e| e.into_inner())
}

fn ms(v: u64) -> i64 {
    i64::try_from(v).unwrap_or(i64::MAX)
}

/// A call that did not succeed: its HTTP status (none when no answer arrived) and the error code
/// of its body when it has one.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct CallFailure {
    pub status: Option<i32>,
    pub code: Option<String>,
}

impl From<CallFailure> for p::Failure {
    fn from(f: CallFailure) -> Self {
        p::Failure {
            status: f.status.and_then(|s| u16::try_from(s).ok()),
            code: f.code,
        }
    }
}

/// What a round is asked to do: check the snapshot (`pointer`), read `feeds` among those the
/// snapshot needs (none: every one), and the custom collections a link opens an item of.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct SyncRequest {
    pub pointer: bool,
    pub feeds: Option<Vec<String>>,
    pub linked: Vec<String>,
}

impl From<SyncRequest> for round::SyncRequest {
    fn from(r: SyncRequest) -> Self {
        round::SyncRequest {
            pointer: r.pointer,
            feeds: r.feeds.map(|f| f.into_iter().collect()),
            linked: r.linked.into_iter().collect::<BTreeSet<_>>(),
        }
    }
}

impl From<round::SyncRequest> for SyncRequest {
    fn from(r: round::SyncRequest) -> Self {
        SyncRequest {
            pointer: r.pointer,
            feeds: r.feeds.map(|f| f.into_iter().collect()),
            linked: r.linked.into_iter().collect(),
        }
    }
}

/// Launch, foreground, a new language: the pointer and every feed.
#[uniffi::export]
pub fn sync_request_full() -> SyncRequest {
    round::SyncRequest::full().into()
}

/// `layout` and `draft`: the pointer, and the feeds only when the snapshot changed.
#[uniffi::export]
pub fn sync_request_pointer() -> SyncRequest {
    round::SyncRequest::pointer().into()
}

/// `resync`: every feed from its cursor.
#[uniffi::export]
pub fn sync_request_every_feed() -> SyncRequest {
    round::SyncRequest::every_feed().into()
}

/// `feed`: that feed from its cursor, when the snapshot needs it.
#[uniffi::export]
pub fn sync_request_feed(feed: String) -> SyncRequest {
    round::SyncRequest::feed(&feed).into()
}

/// A link to an item of the custom collection `feed` (`collection:<key>`).
#[uniffi::export]
pub fn sync_request_linked(feed: String) -> SyncRequest {
    round::SyncRequest::linked(&feed).into()
}

/// Both requests in one round.
#[uniffi::export]
pub fn merge_sync_requests(a: SyncRequest, b: SyncRequest) -> SyncRequest {
    let a: round::SyncRequest = a.into();
    a.merge(&b.into()).into()
}

/// How an answer changes the app's flag: a value sets the flag, none leaves it.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct AnswerUpdate {
    pub suspended: Option<bool>,
}

impl From<answers::AnswerUpdate> for AnswerUpdate {
    fn from(u: answers::AnswerUpdate) -> Self {
        AnswerUpdate {
            suspended: u.suspended,
        }
    }
}

impl From<AnswerUpdate> for answers::AnswerUpdate {
    fn from(u: AnswerUpdate) -> Self {
        answers::AnswerUpdate {
            suspended: u.suspended,
        }
    }
}

/// The answer the app holds: `503 organization_suspended`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct Answers {
    pub suspended: bool,
}

impl From<Answers> for answers::Answers {
    fn from(a: Answers) -> Self {
        answers::Answers {
            suspended: a.suspended,
        }
    }
}

impl From<answers::Answers> for Answers {
    fn from(a: answers::Answers) -> Self {
        Answers {
            suspended: a.suspended,
        }
    }
}

/// `answers` with `update` applied.
#[uniffi::export]
pub fn apply_answers(answers: Answers, update: AnswerUpdate) -> Answers {
    let mut a: answers::Answers = answers.into();
    a.apply(update.into());
    a.into()
}

/// What one refused call says: `503 organization_suspended` sets the suspension, anything else
/// nothing.
#[uniffi::export]
pub fn refusal_answers(failure: CallFailure) -> AnswerUpdate {
    answers::refusal(&failure.into()).into()
}

/// Whether the live channel is held.
#[uniffi::export]
pub fn live_allowed(foreground: bool, has_stream: bool, answers: Answers) -> bool {
    answers::live_allowed(foreground, has_stream, answers.into())
}

/// What the gate reads (see `openodeon_sync::policy::answers::Controls`).
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct GateControls {
    pub build: i64,
    /// The `proto` of the last pointer; 0 before any.
    pub pointer_proto: i64,
    pub pointer_min_supported_build: i64,
    pub pointer_recommended_build: i64,
    pub snapshot_min_supported_build: i64,
    pub snapshot_recommended_build: i64,
    pub dismissed_recommended_build: i64,
    pub maintenance: Option<String>,
    pub suspended: bool,
}

/// What the app shows before or over its content.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum AppGate {
    Open,
    ForceUpdate,
    RecommendUpdate {
        build: i64,
    },
    /// `message` none: the app's own text.
    Maintenance {
        message: Option<String>,
    },
}

/// Forced update (a later protocol than this build's, or below `minSupportedBuild`), then
/// suspension, then the update prompt, then maintenance mode.
#[uniffi::export]
pub fn app_gate(controls: GateControls) -> AppGate {
    let c = answers::Controls {
        build: controls.build,
        pointer_proto: controls.pointer_proto,
        pointer_min_supported_build: controls.pointer_min_supported_build,
        pointer_recommended_build: controls.pointer_recommended_build,
        snapshot_min_supported_build: controls.snapshot_min_supported_build,
        snapshot_recommended_build: controls.snapshot_recommended_build,
        dismissed_recommended_build: controls.dismissed_recommended_build,
        maintenance: controls.maintenance,
        suspended: controls.suspended,
    };
    match answers::gate(&c) {
        answers::Gate::Open => AppGate::Open,
        answers::Gate::ForceUpdate => AppGate::ForceUpdate,
        answers::Gate::RecommendUpdate { build } => AppGate::RecommendUpdate { build },
        answers::Gate::Maintenance { message } => AppGate::Maintenance { message },
    }
}

// ---------------------------------------------------------------------------- live channel

/// What happened to the stream.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum LiveInput {
    /// The app holds the channel.
    Start,
    /// The stream answered 200; `behind`: the last round did not succeed.
    Opened {
        behind: bool,
    },
    /// One line, without its line ending.
    Line {
        line: String,
    },
    /// A stream that had opened ended.
    Ended,
    /// The request did not open a stream; `retry_after_s` is `Retry-After` in seconds.
    Failed {
        failure: CallFailure,
        retry_after_s: Option<i64>,
    },
    NetworkAvailable,
}

impl From<LiveInput> for live::LiveInput {
    fn from(i: LiveInput) -> Self {
        match i {
            LiveInput::Start => live::LiveInput::Start,
            LiveInput::Opened { behind } => live::LiveInput::Opened { behind },
            LiveInput::Line { line } => live::LiveInput::Line { line },
            LiveInput::Ended => live::LiveInput::Ended,
            LiveInput::Failed {
                failure,
                retry_after_s,
            } => live::LiveInput::Failed {
                failure: failure.into(),
                retry_after_s: retry_after_s.and_then(|s| u64::try_from(s).ok()),
            },
            LiveInput::NetworkAvailable => live::LiveInput::NetworkAvailable,
        }
    }
}

/// What the app does.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum LiveAction {
    /// Open the stream after `after_ms`, with `last_event_id()`; replaces a pending connect.
    Connect { after_ms: i64 },
    /// Ask the scheduler for this round after `after_ms`.
    Sync { request: SyncRequest, after_ms: i64 },
    /// Stop holding the stream and apply `answers`.
    Stop { answers: AnswerUpdate },
}

impl From<live::LiveAction> for LiveAction {
    fn from(a: live::LiveAction) -> Self {
        match a {
            live::LiveAction::Connect { after_ms } => LiveAction::Connect {
                after_ms: ms(after_ms),
            },
            live::LiveAction::Sync { request, after_ms } => LiveAction::Sync {
                request: request.into(),
                after_ms: ms(after_ms),
            },
            live::LiveAction::Stop { answers } => LiveAction::Stop {
                answers: answers.into(),
            },
        }
    }
}

/// One live channel's policy (`openodeon_sync::policy::live`). A new edition is a new one.
#[derive(uniffi::Object)]
pub struct LivePolicy(Mutex<live::LiveChannel>);

#[uniffi::export]
impl LivePolicy {
    /// `preview`: openodeon Go's draft channel.
    #[uniffi::constructor]
    pub fn new(preview: bool) -> Arc<Self> {
        Arc::new(LivePolicy(Mutex::new(live::LiveChannel::new(preview))))
    }

    /// The actions after `input`; `random` is a fresh draw in [0, 1).
    pub fn handle(&self, input: LiveInput, random: f64) -> Vec<LiveAction> {
        let input: live::LiveInput = input.into();
        lock(&self.0)
            .handle(&input, random)
            .into_iter()
            .map(Into::into)
            .collect()
    }

    /// Sent as `Last-Event-ID` by the next connection.
    pub fn last_event_id(&self) -> Option<String> {
        lock(&self.0).last_event_id().map(str::to_string)
    }
}

// ---------------------------------------------------------------------------- rounds

/// The bounds of a round: feeds read at once, the page size asked for, pages per feed.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct SyncLimits {
    pub concurrent_feeds: i32,
    pub page_limit: i32,
    pub max_pages: i32,
}

#[uniffi::export]
pub fn sync_limits() -> SyncLimits {
    SyncLimits {
        concurrent_feeds: round::CONCURRENT_FEEDS as i32,
        page_limit: round::PAGE_LIMIT as i32,
        max_pages: round::MAX_PAGES as i32,
    }
}

/// The feeds an app snapshot needs, in the order a round reads them: what its blocks query and
/// link to, what the screens those lead to read, `promos` where a slot can show one, and `media`.
/// `snapshot` is the snapshot's bytes, as `Store.snapshot` gives them. `map_targets` are the
/// custom collections the stored map features stand for (`Store.mapTargetFeeds`), needed while
/// the snapshot draws a map; `linked` those a link opened an item of. Throws `InvalidJson` for
/// bytes that are no layout snapshot.
#[uniffi::export]
pub fn needed_feeds(
    snapshot: Vec<u8>,
    map_targets: Vec<String>,
    linked: Vec<String>,
) -> Result<Vec<String>, CoreError> {
    let snapshot: LayoutSnapshot = serde_json::from_slice(&snapshot)
        .map_err(|e| CoreError::InvalidJson(format!("snapshot does not decode: {e}")))?;
    Ok(needed::needed_feeds(&snapshot, &map_targets, &linked))
}

/// The feeds a round reads, in order, from those the snapshot needs (in the order they are read).
/// `heads` are the round's pointer's (empty without one) and `since` the store's cursors by feed,
/// read after the round's snapshot was stored: a feed whose cursor reached its head is not read.
#[uniffi::export]
pub fn plan_feeds(
    needed: Vec<String>,
    request: SyncRequest,
    snapshot_changed: bool,
    heads: HashMap<String, String>,
    since: HashMap<String, String>,
) -> Vec<String> {
    round::plan_feeds(
        &needed,
        &request.into(),
        snapshot_changed,
        &heads.into_iter().collect(),
        &since.into_iter().collect(),
    )
}

/// One feed of another edition than the snapshot's, to read in a round.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct EditionFeed {
    /// The edition to ask for (`?edition=`) and to hand `Store::apply_feed` with the page.
    pub edition: String,
    /// The feed to ask for: its own name (`sessions`, `collection:<key>`).
    pub feed: String,
    /// The name the store holds it under (`<feed>@<edition>`): pass it to `Store::since`, and
    /// report the feed under it.
    pub name: String,
}

/// The feeds of the other editions the stored snapshot lists (`editions`: the ids of
/// `Store::editions`, in its order) that a round reads after those of `plan_feeds`: for each
/// edition, the feeds that differ by edition, then the custom collections among `needed`. A
/// round asked for named feeds (a live `feed` event) reads none, unless it stored a new snapshot.
/// The pointer's `heads` say nothing of these feeds: each is read from its cursor.
#[uniffi::export]
pub fn plan_edition_feeds(
    needed: Vec<String>,
    editions: Vec<String>,
    request: SyncRequest,
    snapshot_changed: bool,
) -> Vec<EditionFeed> {
    round::plan_edition_feeds(&needed, &editions, &request.into(), snapshot_changed)
        .into_iter()
        .map(|f| EditionFeed {
            edition: f.edition,
            feed: f.feed,
            name: f.name,
        })
        .collect()
}

/// The name of `feed` as `edition` serves it (`sessions@<id>`), which is the name the store
/// holds it under. `feed` itself without an edition, and for a feed every edition shares.
#[uniffi::export]
pub fn edition_feed(feed: String, edition: Option<String>) -> String {
    editions::edition_feed(&feed, edition.as_deref())
}

/// A feed name read back (`split_edition_feed`).
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FeedName {
    /// The feed's own name (`sessions`, `collection:<key>`).
    pub feed: String,
    /// The other edition it is of; nil: the one the snapshot is of.
    pub edition: Option<String>,
}

/// The feed and the edition a name holds (`sessions@<id>`).
#[uniffi::export]
pub fn split_edition_feed(name: String) -> FeedName {
    let (feed, edition) = editions::split_edition_feed(&name);
    FeedName {
        feed: feed.to_string(),
        edition: edition.map(str::to_string),
    }
}

/// Whether `feed` serves the same items in every edition (media, tags, categories, seasons,
/// pages, forms, collections): held once, under its own name, and never asked of another edition.
#[uniffi::export]
pub fn is_wide_feed(feed: String) -> bool {
    editions::is_wide_feed(&feed)
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct FeedProgress {
    pub pages: i32,
    pub ignored: i32,
}

/// What the store answered for the page just applied.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct PageApplied {
    pub done: bool,
    pub ignored: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum PageStep {
    /// Fetch the next page from `Store.since`.
    Fetch,
    Done,
    /// The store's snapshot is of another edition: stop the feed.
    EditionMoved,
    /// Enough for this round; not a failure.
    Pause,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Record)]
pub struct FeedNext {
    pub progress: FeedProgress,
    pub step: PageStep,
}

/// The next step of one feed's loop after the page `last` (none before the first fetch);
/// `edition_current`: the store still reads the edition asked for: it is `Store.edition`, or for
/// a feed of another edition (`plan_edition_feeds`), one of `Store.editions`.
#[uniffi::export]
pub fn feed_step(
    progress: FeedProgress,
    last: Option<PageApplied>,
    edition_current: bool,
) -> FeedNext {
    let (progress, step) = round::feed_step(
        round::FeedProgress {
            pages: progress.pages.max(0) as u32,
            ignored: progress.ignored.max(0) as u32,
        },
        last.map(|l| round::PageApplied {
            done: l.done,
            ignored: l.ignored,
        }),
        edition_current,
    );
    FeedNext {
        progress: FeedProgress {
            pages: progress.pages as i32,
            ignored: progress.ignored as i32,
        },
        step: match step {
            round::PageStep::Fetch => PageStep::Fetch,
            round::PageStep::Done => PageStep::Done,
            round::PageStep::EditionMoved => PageStep::EditionMoved,
            round::PageStep::Pause => PageStep::Pause,
        },
    }
}

/// How a round's snapshot check went.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum PointerReport {
    NotAsked,
    Checked { snapshot_changed: bool },
    Failed { failure: CallFailure },
}

impl From<PointerReport> for round::PointerReport {
    fn from(r: PointerReport) -> Self {
        match r {
            PointerReport::NotAsked => round::PointerReport::NotAsked,
            PointerReport::Checked { snapshot_changed } => {
                round::PointerReport::Checked { snapshot_changed }
            }
            PointerReport::Failed { failure } => round::PointerReport::Failed(failure.into()),
        }
    }
}

/// How one feed's loop ended.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum FeedOutcome {
    Changed,
    Unchanged,
    EditionMoved,
    /// The store refused a page as in another protocol (`StoreError.Protocol`).
    OtherProtocol,
    Failed {
        failure: CallFailure,
    },
}

#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct FeedReport {
    pub feed: String,
    pub outcome: FeedOutcome,
}

impl From<FeedReport> for round::FeedReport {
    fn from(r: FeedReport) -> Self {
        round::FeedReport {
            feed: r.feed,
            outcome: match r.outcome {
                FeedOutcome::Changed => round::FeedOutcome::Changed,
                FeedOutcome::Unchanged => round::FeedOutcome::Unchanged,
                FeedOutcome::EditionMoved => round::FeedOutcome::EditionMoved,
                FeedOutcome::OtherProtocol => round::FeedOutcome::OtherProtocol,
                FeedOutcome::Failed { failure } => round::FeedOutcome::Failed(failure.into()),
            },
        }
    }
}

/// What a round amounts to (see `openodeon_sync::policy::round::RoundResult`).
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct RoundResult {
    pub changed: Vec<String>,
    pub failed: Vec<String>,
    pub edition_moved: bool,
    pub succeeded: bool,
    pub offline: bool,
    pub answers: AnswerUpdate,
    pub follow_up: Option<SyncRequest>,
}

impl From<round::RoundResult> for RoundResult {
    fn from(r: round::RoundResult) -> Self {
        RoundResult {
            changed: r.changed,
            failed: r.failed,
            edition_moved: r.edition_moved,
            succeeded: r.succeeded,
            offline: r.offline,
            answers: r.answers.into(),
            follow_up: r.follow_up.map(Into::into),
        }
    }
}

/// A round's reports folded, without a scheduler (no follow-up).
#[uniffi::export]
pub fn fold_round(
    request: SyncRequest,
    pointer: PointerReport,
    feeds: Vec<FeedReport>,
) -> RoundResult {
    let feeds: Vec<round::FeedReport> = feeds.into_iter().map(Into::into).collect();
    round::fold_round(&request.into(), &pointer.into(), &feeds).into()
}

/// One round at a time, requests made meanwhile merged into the next
/// (`openodeon_sync::policy::round::Scheduler`).
#[derive(uniffi::Object)]
pub struct SyncScheduler(Mutex<round::Scheduler>);

#[uniffi::export]
impl SyncScheduler {
    #[uniffi::constructor]
    pub fn new() -> Arc<Self> {
        Arc::new(SyncScheduler(Mutex::new(round::Scheduler::new())))
    }

    /// Asks for a round. True when none runs: the caller starts one, which calls `take` until it
    /// answers none.
    pub fn request(&self, request: SyncRequest) -> bool {
        lock(&self.0).request(&request.into())
    }

    /// The next round's request, every request since the last merged; none: the rounds stop.
    pub fn take(&self) -> Option<SyncRequest> {
        lock(&self.0).take().map(Into::into)
    }

    /// The round `take` answered last ended with these reports.
    pub fn finish(&self, pointer: PointerReport, feeds: Vec<FeedReport>) -> RoundResult {
        let feeds: Vec<round::FeedReport> = feeds.into_iter().map(Into::into).collect();
        lock(&self.0).finish(&pointer.into(), &feeds).into()
    }

    /// The network came back: a full round when the last one did not succeed. Answers as
    /// `request`, false when nothing was asked.
    pub fn network_available(&self) -> bool {
        lock(&self.0).network_available()
    }

    pub fn is_running(&self) -> bool {
        lock(&self.0).is_running()
    }

    /// The last round did not succeed.
    pub fn is_behind(&self) -> bool {
        lock(&self.0).is_behind()
    }
}

// ---------------------------------------------------------------------------- device retries

/// Why a device run failed.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum DeviceFailure {
    /// A call failed; `retry_after_s` is `Retry-After` in seconds.
    Call {
        failure: CallFailure,
        retry_after_s: Option<i64>,
    },
    /// The event's id is not known yet.
    NoEvent,
}

/// The wait in ms before the next device run after `failures` failed runs in a row, or none when
/// only the next request runs again.
#[uniffi::export]
pub fn device_retry_ms(failures: i32, failure: DeviceFailure, random: f64) -> Option<i64> {
    let failure = match failure {
        DeviceFailure::Call {
            failure,
            retry_after_s,
        } => retry::DeviceFailure::Call {
            failure: failure.into(),
            retry_after_s: retry_after_s.and_then(|s| u64::try_from(s).ok()),
        },
        DeviceFailure::NoEvent => retry::DeviceFailure::NoEvent,
    };
    retry::device_retry_ms(failures.max(0) as u32, &failure, random).map(ms)
}

// ---------------------------------------------------------------------------- the API address

/// The API address to move to when the pointer that came from `current` offers `offered`
///, normalized, or none to stay. The app moves only after the address it returns has
/// answered the event's pointer itself.
#[uniffi::export]
pub fn api_address(current: String, offered: String) -> Option<String> {
    p::address::api_address(&current, &offered)
}

/// The address to try for the rest of a round after the pointer call to `current` and its one
/// retry failed with `failure`: the address the app was built with, when neither got
/// an answer (no status) and it is another address; none on any HTTP answer. Never kept.
#[uniffi::export]
pub fn fallback_address(current: String, built: String, failure: CallFailure) -> Option<String> {
    p::address::fallback_address(&current, &built, &failure.into())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_needed_feeds_of_a_served_snapshot() {
        let served = include_bytes!("../../../packages/codegen/verify/server/proto1/snapshot.json");
        let feeds = needed_feeds(served.to_vec(), Vec::new(), Vec::new()).unwrap();
        // `media` comes after the fixed feeds, then the custom collections the blocks query.
        assert_eq!(
            feeds[feeds.len() - 2..],
            ["media", "collection:food-trucks"]
        );
        let missing = br#"{"proto":1,"schemaVersion":1,"locale":"en"}"#;
        assert!(matches!(
            needed_feeds(missing.to_vec(), Vec::new(), Vec::new()),
            Err(CoreError::InvalidJson(_))
        ));
    }
}
