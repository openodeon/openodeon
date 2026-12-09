//! What the server's answers mean beyond content, and the gate the app shows over its content.
//!
//! One answer is not an outage (CONTRACT.md): `503 organization_suspended`. It hides the content
//! behind the maintenance screen with the app's own text, is kept across restarts by the shell,
//! stops the live channel and clears with the next successful pointer check that is not answered
//! so.

use openodeon_core::generated::protocol::PROTOCOL_CURRENT;
use serde::{Deserialize, Serialize};

use super::{Failure, ORGANIZATION_SUSPENDED};

/// How an answer changes the app's flag: `Some` sets the flag to that value, `None` leaves it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AnswerUpdate {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub suspended: Option<bool>,
}

impl AnswerUpdate {
    pub fn is_empty(&self) -> bool {
        self.suspended.is_none()
    }
}

/// `503 organization_suspended`.
pub fn is_suspension(f: &Failure) -> bool {
    f.status == Some(503) && f.code.as_deref() == Some(ORGANIZATION_SUSPENDED)
}

/// An answer that retrying will not change: the suspension.
pub fn is_answer(f: &Failure) -> bool {
    is_suspension(f)
}

/// What one refused call says: `503 organization_suspended` sets the suspension; anything else
/// changes nothing.
pub fn refusal(f: &Failure) -> AnswerUpdate {
    AnswerUpdate {
        suspended: is_suspension(f).then_some(true),
    }
}

/// What a sync round says: the suspension from any of its calls sets the flag; a pointer check
/// that succeeded clears it when no call of the round set it.
pub fn after_round<'a>(
    pointer_checked: bool,
    failures: impl IntoIterator<Item = &'a Failure>,
) -> AnswerUpdate {
    let suspended = failures.into_iter().any(is_suspension);
    AnswerUpdate {
        suspended: (suspended || pointer_checked).then_some(suspended),
    }
}

/// The flag as the app holds it.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Answers {
    #[serde(default)]
    pub suspended: bool,
}

impl Answers {
    /// Applies `update`; true when the flag changed.
    pub fn apply(&mut self, update: AnswerUpdate) -> bool {
        let before = *self;
        if let Some(v) = update.suspended {
            self.suspended = v;
        }
        before != *self
    }
}

/// Whether the live channel is held: in the foreground, with a stream to open (the snapshot's
/// edition, or Go's link) and no suspension holding.
pub fn live_allowed(foreground: bool, has_stream: bool, a: Answers) -> bool {
    foreground && has_stream && !a.suspended
}

/// What the gate reads: this build, the protocol of the last pointer, the operational controls
/// of the pointer and of the stored snapshot (the larger of each pair counts: a controls write
/// reaches the pointer before a new snapshot is downloaded), the update prompt the person
/// dismissed, maintenance mode's message and the suspension.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Controls {
    pub build: i64,
    /// The `proto` of the last pointer the server answered: the protocol it serves this build
    /// in. 0 before any pointer.
    #[serde(default)]
    pub pointer_proto: i64,
    #[serde(default)]
    pub pointer_min_supported_build: i64,
    #[serde(default)]
    pub pointer_recommended_build: i64,
    #[serde(default)]
    pub snapshot_min_supported_build: i64,
    #[serde(default)]
    pub snapshot_recommended_build: i64,
    #[serde(default)]
    pub dismissed_recommended_build: i64,
    /// The snapshot's `maintenance.message` while maintenance mode is on.
    #[serde(default)]
    pub maintenance: Option<String>,
    #[serde(default)]
    pub suspended: bool,
}

/// What the app shows before or over its content.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum Gate {
    Open,
    ForceUpdate,
    /// Shown over the content until dismissed for this build.
    RecommendUpdate {
        build: i64,
    },
    /// `message` none: the app's own text.
    Maintenance {
        #[serde(default, skip_serializing_if = "Option::is_none")]
        message: Option<String>,
    },
}

/// In this order: the forced update (the server answers in a later protocol than this build
/// speaks, [`PROTOCOL_CURRENT`], or the build is below `minSupportedBuild`), the maintenance screen
/// with the app's own text while suspended, the update prompt below `recommendedBuild` until
/// dismissed, the maintenance screen while maintenance mode is on (a blank message is the app's
/// own text).
pub fn gate(c: &Controls) -> Gate {
    let min = c
        .pointer_min_supported_build
        .max(c.snapshot_min_supported_build);
    if c.pointer_proto > i64::from(PROTOCOL_CURRENT) || min > c.build {
        return Gate::ForceUpdate;
    }
    if c.suspended {
        return Gate::Maintenance { message: None };
    }
    let recommended = c
        .pointer_recommended_build
        .max(c.snapshot_recommended_build);
    if recommended > c.build && recommended > c.dismissed_recommended_build {
        return Gate::RecommendUpdate { build: recommended };
    }
    if let Some(m) = &c.maintenance {
        return Gate::Maintenance {
            message: (!m.trim().is_empty()).then(|| m.clone()),
        };
    }
    Gate::Open
}
