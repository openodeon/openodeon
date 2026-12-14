//! Sync rounds of the offline store's loop: what a round reads, how one feed is paged, how the
//! outcomes of a round fold into its result, and one round at a time with the requests made
//! meanwhile merged into the next.
//!
//! A round checks the snapshot first when asked to (the pointer, or Go's draft), then reads feeds
//! from their cursors, [`CONCURRENT_FEEDS`] at once in the order the snapshot needs them. One
//! feed's failure is recorded and the others go on. A round that stores a new snapshot reads
//! every feed it needs, whatever asked for it. A feed the pointer's `heads` show the store has
//! to its end is not read. A round that reads every feed also reads those of the other editions
//! the snapshot lists ([`plan_edition_feeds`]).

use std::collections::{BTreeMap, BTreeSet};

use serde::{Deserialize, Serialize};

use super::Failure;
use super::answers::{self, AnswerUpdate};
use crate::editions::edition_feed;

/// Feeds read at the same time: enough to overlap round trips, few enough to be polite.
pub const CONCURRENT_FEEDS: u32 = 3;
/// Pages one feed may take in a round before it waits for the next round.
pub const MAX_PAGES: u32 = 200;
/// The page size asked for.
pub const PAGE_LIMIT: u32 = 500;
/// Pages the store may ignore in a row for one feed (answers to older requests) before
/// the feed waits for the next round.
pub const MAX_IGNORED_PAGES: u32 = 3;

/// The feed `collections`: the custom collections' definitions.
pub const COLLECTIONS: &str = "collections";
/// The prefix of a custom collection's feed.
pub const CUSTOM_PREFIX: &str = "collection:";

/// What a round is asked to do.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SyncRequest {
    /// Check the snapshot: the pointer (or Go's draft), and store a new one.
    pub pointer: bool,
    /// The feeds to read from their cursors, among those the snapshot needs; none: every one.
    pub feeds: Option<BTreeSet<String>>,
    /// Custom collections (`collection:<key>`) a link opens an item of, read with `collections`
    /// even when the snapshot does not need them.
    #[serde(default, skip_serializing_if = "BTreeSet::is_empty")]
    pub linked: BTreeSet<String>,
}

impl SyncRequest {
    /// Launch, foreground, a new language, a reopened stream: the pointer and
    /// every feed.
    pub fn full() -> Self {
        SyncRequest {
            pointer: true,
            feeds: None,
            linked: BTreeSet::new(),
        }
    }

    /// `layout` and `draft`: the pointer, and the feeds only when the snapshot changed.
    pub fn pointer() -> Self {
        SyncRequest {
            pointer: true,
            feeds: Some(BTreeSet::new()),
            linked: BTreeSet::new(),
        }
    }

    /// `resync`: every feed from its cursor, never a refill.
    pub fn every_feed() -> Self {
        SyncRequest {
            pointer: false,
            feeds: None,
            linked: BTreeSet::new(),
        }
    }

    /// `feed`: that feed from its cursor, when the snapshot needs it.
    pub fn feed(name: &str) -> Self {
        SyncRequest {
            pointer: false,
            feeds: Some(BTreeSet::from([name.to_string()])),
            linked: BTreeSet::new(),
        }
    }

    /// A link to an item of the custom collection `feed`.
    pub fn linked(feed: &str) -> Self {
        SyncRequest {
            pointer: false,
            feeds: Some(BTreeSet::new()),
            linked: BTreeSet::from([feed.to_string()]),
        }
    }

    /// Both requests in one round.
    pub fn merge(&self, other: &SyncRequest) -> SyncRequest {
        SyncRequest {
            pointer: self.pointer || other.pointer,
            feeds: match (&self.feeds, &other.feeds) {
                (Some(a), Some(b)) => Some(a.union(b).cloned().collect()),
                _ => None,
            },
            linked: self.linked.union(&other.linked).cloned().collect(),
        }
    }
}

/// A custom collection's feed: `collection:<key>` with a key.
pub(super) fn is_custom(feed: &str) -> bool {
    feed.len() > CUSTOM_PREFIX.len() && feed.starts_with(CUSTOM_PREFIX)
}

/// A stored cursor is at `head` or after it. Cursors compare by length, then bytewise.
pub fn cursor_reached(since: &str, head: &str) -> bool {
    (since.len(), since.as_bytes()) >= (head.len(), head.as_bytes())
}

/// The feeds a round reads, in order: of `needed` (the feeds the snapshot needs, in the order
/// they are read), all when the snapshot changed or the request names none, else those it names;
/// then, when the request links a custom collection, `collections` and the linked collections,
/// each unless already read.
///
/// `heads` are the round's pointer's (empty when it checked none, or the pointer has none) and
/// `since` the store's cursors, read after the round's snapshot was stored. A feed whose cursor
/// has reached its head is left out: the store has every item a read would serve.
pub fn plan_feeds(
    needed: &[String],
    request: &SyncRequest,
    snapshot_changed: bool,
    heads: &BTreeMap<String, String>,
    since: &BTreeMap<String, String>,
) -> Vec<String> {
    let mut out: Vec<String> = match (&request.feeds, snapshot_changed) {
        (Some(asked), false) => needed
            .iter()
            .filter(|f| asked.contains(*f))
            .cloned()
            .collect(),
        _ => needed.to_vec(),
    };
    let linked: Vec<&String> = request.linked.iter().filter(|f| is_custom(f)).collect();
    if !linked.is_empty() {
        for f in std::iter::once(COLLECTIONS).chain(linked.into_iter().map(String::as_str)) {
            if !out.iter().any(|o| o == f) {
                out.push(f.to_string());
            }
        }
    }
    out.retain(|f| match (heads.get(f), since.get(f)) {
        (Some(head), Some(cursor)) => !cursor_reached(cursor, head),
        _ => true,
    });
    out
}

/// The feeds that differ by edition, in the order a round reads them for another edition than
/// the snapshot's. Custom collections (`collection:<key>`) follow.
pub const EDITION_FEEDS: [&str; 10] = [
    "sessions",
    "participants",
    "activities",
    "places",
    "partners",
    "promos",
    "articles",
    "faqs",
    "maps",
    "map-features",
];

/// One feed of another edition than the snapshot's, to read in a round.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditionFeed {
    /// The edition to ask for (`?edition=`) and to hand the store with the page.
    pub edition: String,
    /// The feed to ask for: its own name (`sessions`, `collection:<key>`).
    pub feed: String,
    /// The name the store holds it under (`<feed>@<edition>`): its cursor, its report.
    pub name: String,
}

/// The feeds of the other editions the snapshot lists (`event.editions`, as the store gives
/// them) that a round reads, after those of [`plan_feeds`]: for each edition in order, the feeds
/// that differ by edition ([`EDITION_FEEDS`]), then the custom collections among `needed`.
///
/// They are read from their cursors by every round that reads every feed: one whose request
/// names none, or that stored a new snapshot. A round asked for named feeds reads none of them:
/// a live `feed` event is about the snapshot's edition, and no stream follows another. The
/// pointer's `heads` are the snapshot's edition's and say nothing of these feeds, so none is
/// left out for having reached one.
pub fn plan_edition_feeds(
    needed: &[String],
    editions: &[String],
    request: &SyncRequest,
    snapshot_changed: bool,
) -> Vec<EditionFeed> {
    if request.feeds.is_some() && !snapshot_changed {
        return Vec::new();
    }
    let custom = needed.iter().map(String::as_str).filter(|f| is_custom(f));
    let feeds: Vec<&str> = EDITION_FEEDS.iter().copied().chain(custom).collect();
    editions
        .iter()
        .flat_map(|edition| {
            feeds.iter().map(move |feed| EditionFeed {
                edition: edition.clone(),
                feed: feed.to_string(),
                name: edition_feed(feed, Some(edition)),
            })
        })
        .collect()
}

/// How far one feed's loop got in this round.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedProgress {
    /// Pages fetched and applied.
    pub pages: u32,
    /// Pages the store ignored in a row.
    pub ignored: u32,
}

/// What the store answered for the page just applied (`FeedApplied`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PageApplied {
    pub done: bool,
    pub ignored: bool,
}

/// What one feed's loop does next.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PageStep {
    /// Fetch the next page from `store.since`, for the edition asked for.
    Fetch,
    /// The feed is up to date.
    Done,
    /// The store's snapshot no longer reads the edition asked for (it is neither the snapshot's
    /// nor one it lists): stop, and the round reports it.
    EditionMoved,
    /// Enough for this round: the next one goes on from the cursor. Not a failure.
    Pause,
}

/// The next step of one feed's loop, after the page `last` (none before the first fetch).
/// `edition_current`: the store still reads the edition asked for: it is the stored snapshot's
/// (`Store.edition`), or for a feed of another edition, one the snapshot lists
/// (`Store.editions`).
pub fn feed_step(
    progress: FeedProgress,
    last: Option<PageApplied>,
    edition_current: bool,
) -> (FeedProgress, PageStep) {
    let mut p = progress;
    if let Some(page) = last {
        p.pages += 1;
        if page.ignored {
            p.ignored += 1;
        } else {
            p.ignored = 0;
            if page.done {
                return (p, PageStep::Done);
            }
        }
    }
    let step = if !edition_current {
        PageStep::EditionMoved
    } else if p.ignored > MAX_IGNORED_PAGES || p.pages >= MAX_PAGES {
        PageStep::Pause
    } else {
        PageStep::Fetch
    };
    (p, step)
}

/// How the snapshot check of a round went.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum PointerReport {
    /// The round was not asked to check it.
    NotAsked,
    /// Checked; `snapshot_changed` when a new snapshot was stored.
    #[serde(rename_all = "camelCase")]
    Checked { snapshot_changed: bool },
    /// The pointer, the snapshot's download or its storing failed: no feed was read.
    Failed(Failure),
}

/// How one feed's loop ended.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum FeedOutcome {
    Changed,
    Unchanged,
    /// [`PageStep::EditionMoved`].
    EditionMoved,
    /// The feed answered in another protocol than this build's, which the store refused. The
    /// feed counts as failed, and the scheduler checks the pointer next: its `proto` is what the
    /// gate reads.
    OtherProtocol,
    /// A fetch or the store failed; a page the store refused counts too.
    Failed(Failure),
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FeedReport {
    pub feed: String,
    pub outcome: FeedOutcome,
}

/// What a round amounts to.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RoundResult {
    /// Feeds whose items changed, in report order: re-read what shows them.
    pub changed: Vec<String>,
    /// Feeds that could not be brought up to date.
    pub failed: Vec<String>,
    /// A feed stopped on another edition: the snapshot changed during the round.
    pub edition_moved: bool,
    /// Nothing failed: the snapshot check (when asked) and every feed.
    pub succeeded: bool,
    /// No answer arrived: the snapshot check got none, or none of the feeds the round read did.
    /// A call the server answered, with whatever status, is not offline.
    pub offline: bool,
    /// What the round's answers change ([`answers::after_round`]).
    pub answers: AnswerUpdate,
    /// The round the scheduler queued after this one: a full round after an edition move.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub follow_up: Option<SyncRequest>,
}

/// Folds a round's reports. A linked collection the server does not have (`404`) is neither
/// changed nor failed.
pub fn fold_round(
    request: &SyncRequest,
    pointer: &PointerReport,
    feeds: &[FeedReport],
) -> RoundResult {
    let mut r = RoundResult::default();
    let mut failures: Vec<&Failure> = Vec::new();
    let mut read = 0;
    let mut unanswered = 0;
    for report in feeds {
        match &report.outcome {
            FeedOutcome::Changed => r.changed.push(report.feed.clone()),
            FeedOutcome::Unchanged => {}
            FeedOutcome::EditionMoved => r.edition_moved = true,
            FeedOutcome::OtherProtocol => r.failed.push(report.feed.clone()),
            FeedOutcome::Failed(f) => {
                if f.status == Some(404) && request.linked.contains(&report.feed) {
                    continue;
                }
                failures.push(f);
                r.failed.push(report.feed.clone());
                if f.status.is_none() {
                    unanswered += 1;
                }
            }
        }
        read += 1;
    }
    let pointer_unanswered = match pointer {
        PointerReport::Failed(f) => {
            failures.push(f);
            Some(f.status.is_none())
        }
        _ => None,
    };
    r.answers = answers::after_round(
        matches!(pointer, PointerReport::Checked { .. }),
        failures.iter().copied(),
    );
    r.succeeded = pointer_unanswered.is_none() && r.failed.is_empty();
    r.offline = pointer_unanswered.unwrap_or(read > 0 && unanswered == read);
    r
}

/// One round at a time. Requests made while one runs are merged into the next round; a round
/// whose feeds stopped on another edition queues a full round, once: a follow-up that stops on
/// another edition again does not queue another. A round that did not check the pointer and
/// read a feed in another protocol queues a pointer check.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Scheduler {
    pending: Option<SyncRequest>,
    taken: Option<SyncRequest>,
    running: bool,
    last_succeeded: Option<bool>,
    edition_follow_up: bool,
}

impl Scheduler {
    pub fn new() -> Self {
        Self::default()
    }

    /// Asks for a round. True when none runs: the caller starts one, which calls [`Self::take`]
    /// until it answers none.
    pub fn request(&mut self, r: &SyncRequest) -> bool {
        self.pending = Some(match &self.pending {
            Some(p) => p.merge(r),
            None => r.clone(),
        });
        if self.running {
            false
        } else {
            self.running = true;
            true
        }
    }

    /// The next round's request: every request since the last round, merged. None when nothing
    /// is pending: the rounds stop until the next request.
    pub fn take(&mut self) -> Option<SyncRequest> {
        self.taken = self.pending.take();
        if self.taken.is_none() {
            self.running = false;
        }
        self.taken.clone()
    }

    /// The round [`Self::take`] answered last ended with these reports.
    pub fn finish(&mut self, pointer: &PointerReport, feeds: &[FeedReport]) -> RoundResult {
        let request = self.taken.take().unwrap_or_else(SyncRequest::full);
        let mut r = fold_round(&request, pointer, feeds);
        if r.edition_moved && !self.edition_follow_up {
            self.edition_follow_up = true;
            r.follow_up = Some(SyncRequest::full());
            self.request(&SyncRequest::full());
        } else {
            self.edition_follow_up = false;
            let other_protocol = feeds
                .iter()
                .any(|f| f.outcome == FeedOutcome::OtherProtocol);
            if other_protocol && !request.pointer {
                r.follow_up = Some(SyncRequest::pointer());
                self.request(&SyncRequest::pointer());
            }
        }
        self.last_succeeded = Some(r.succeeded);
        r
    }

    /// The network came back: a full round when the last one did not succeed or none ran yet.
    /// Answers as [`Self::request`], false when nothing was asked.
    pub fn network_available(&mut self) -> bool {
        if self.last_succeeded == Some(true) {
            false
        } else {
            self.request(&SyncRequest::full())
        }
    }

    /// A round runs, or is about to.
    pub fn is_running(&self) -> bool {
        self.running
    }

    /// The last round did not succeed (none ran yet counts as not).
    pub fn is_behind(&self) -> bool {
        self.last_succeeded == Some(false)
    }
}
