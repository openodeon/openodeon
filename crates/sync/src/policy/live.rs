//! The live channel's policy (CONTRACT.md, Live channel): the Server-Sent Events lines
//! read, what each event asks the app to sync, when to reconnect and with which `Last-Event-ID`,
//! and when to stop.
//!
//! The shell opens the stream, hands every line and every end to [`LiveChannel::handle`], and
//! performs the actions it answers: [`LiveAction::Connect`] (open the stream after a wait, with
//! [`LiveChannel::last_event_id`]), [`LiveAction::Sync`] (ask the scheduler for a round after a
//! wait) and [`LiveAction::Stop`] (stop holding the stream and apply the answer).
//!
//! - Events are hints: each one's round waits a random 0 to 1.5 s, so a whole audience does not
//!   ask at once, or up to the event's `spreadMs` when the server names a longer time (it does
//!   when the event reaches many streams). A preview (openodeon Go) has one phone and acts at
//!   once.
//! - A stream that opens after one of this channel had been open is followed by a full round:
//!   events are not replayed, and a quiet channel has no event id to resume from, so the server
//!   sends no `resync`. The server starts only a stream opened with `Last-Event-ID` with a
//!   `resync`; when the open asked for a full round, that `resync` is dropped if it is the
//!   stream's first event. Any other `resync` (the server lost changes) reads every feed. The
//!   first stream after [`LiveInput::Start`] follows the foreground's own round and asks for
//!   nothing, unless the last round did not succeed (a launch in a dead zone), the channel is a
//!   preview's (an edit between the draft's fetch and the stream's open would be missed), or the
//!   stream was refused or failed before it opened (changes made while it waited would be
//!   missed).
//! - After a stream that had opened, the next one opens after the server's `retry:` hint (5 to
//!   10 s, random per stream), or a random 5 to 10 s before one is known. After a failure, a
//!   doubling backoff from 1 s to 60 s with jitter (half to all of it), never shorter than the
//!   hint; a `503` with `Retry-After` waits exactly that (the server spreads it), and is
//!   followed by a full round after the event spread: a server that holds all the streams it can
//!   (`live_full`) still answers rounds, so an app without a stream asks at each refusal.
//! - `503 organization_suspended` stops the channel: retrying will not change it.
//!   A `4xx` (but `429`) is retried with the backoff. A preview's `4xx` (but `429`) asks for
//!   the draft again first, whose answer says whether the link ended.
//! - The network coming back while a reconnect waits brings it forward to a random 0 to 1.5 s.

use serde::{Deserialize, Serialize};

use super::answers::{self, AnswerUpdate};
use super::round::SyncRequest;
use super::{Failure, draw};

/// The spread of an event's round and of a reconnect when the network comes back, in ms.
pub const EVENT_SPREAD_MS: u64 = 1_500;
/// The longest spread an event's `spreadMs` is followed to.
pub const MAX_EVENT_SPREAD_MS: u64 = 60_000;
/// The wait after a stream that had opened, before the server sent a `retry:` hint: 5 to 10 s.
pub const DEFAULT_RETRY_MIN_MS: u64 = 5_000;
pub const DEFAULT_RETRY_MAX_MS: u64 = 10_000;
/// The failure backoff: 1 s doubled per attempt, at most this.
pub const BACKOFF_BASE_MS: u64 = 1_000;
pub const BACKOFF_MAX_MS: u64 = 60_000;

/// What happened to the stream.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LiveInput {
    /// The app holds the channel (the foreground, an edition to follow).
    Start,
    /// The stream answered 200. `behind`: the last sync round did not succeed.
    Opened { behind: bool },
    /// One line of the stream, without its line ending.
    Line { line: String },
    /// A stream that had opened ended, cleanly or not.
    Ended,
    /// The request did not open a stream: no answer (`status` none) or another status than 200.
    #[serde(rename_all = "camelCase")]
    Failed {
        #[serde(flatten)]
        failure: Failure,
        /// `Retry-After` in seconds, when the answer has one.
        #[serde(
            default,
            rename = "retryAfter",
            skip_serializing_if = "Option::is_none"
        )]
        retry_after_s: Option<u64>,
    },
    /// The device's network came back.
    NetworkAvailable,
}

/// What the shell does.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum LiveAction {
    /// Open the stream after `after_ms`, sending `Last-Event-ID` when the channel knows one. A
    /// pending connect is replaced.
    #[serde(rename_all = "camelCase")]
    Connect { after_ms: u64 },
    /// Ask for this round after `after_ms`.
    #[serde(rename_all = "camelCase")]
    Sync { request: SyncRequest, after_ms: u64 },
    /// Stop holding the stream, and apply `answers`: the server will answer the same until a
    /// round says otherwise.
    Stop { answers: AnswerUpdate },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
enum Phase {
    #[default]
    Idle,
    Connecting,
    Streaming,
    Waiting,
    Stopped,
}

/// One message being read: the SSE fields until the blank line that dispatches it.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
struct Message {
    event: Option<String>,
    data: String,
    has_data: bool,
}

/// One live channel: the event's (`/v1/live`) or a preview's (`/v1/app/draft/live`). A new
/// edition is a new channel.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct LiveChannel {
    preview: bool,
    phase: Phase,
    last_event_id: Option<String>,
    retry_hint_ms: Option<u64>,
    attempt: u32,
    opened_before: bool,
    drop_resync: bool,
    message: Message,
}

impl LiveChannel {
    /// `preview`: openodeon Go's draft channel.
    pub fn new(preview: bool) -> Self {
        LiveChannel {
            preview,
            ..Self::default()
        }
    }

    /// The last event id read, sent as `Last-Event-ID` by the next connection.
    pub fn last_event_id(&self) -> Option<&str> {
        self.last_event_id.as_deref()
    }

    /// The server's last `retry:` hint, in ms.
    pub fn retry_hint_ms(&self) -> Option<u64> {
        self.retry_hint_ms
    }

    /// The channel stopped on an answer and waits for [`LiveInput::Start`].
    pub fn is_stopped(&self) -> bool {
        self.phase == Phase::Stopped
    }

    fn spread(&self, random: f64) -> u64 {
        self.spread_over(random, None)
    }

    /// A random wait up to the event's own spread, or the server's `hint` when that is longer.
    fn spread_over(&self, random: f64, hint: Option<u64>) -> u64 {
        if self.preview {
            0
        } else {
            let span = hint
                .unwrap_or(0)
                .clamp(EVENT_SPREAD_MS, MAX_EVENT_SPREAD_MS);
            draw(random, span + 1)
        }
    }

    /// The failure backoff for `attempt` (1 for the first failure in a row): half to all of
    /// `min(1 s × 2^attempt, 60 s)`.
    pub fn backoff_ms(attempt: u32, random: f64) -> u64 {
        let base = (BACKOFF_BASE_MS << attempt.min(6)).min(BACKOFF_MAX_MS);
        base / 2 + draw(random, base / 2 + 1)
    }

    /// The next actions after `input`; `random` is a fresh draw in `[0, 1)`.
    pub fn handle(&mut self, input: &LiveInput, random: f64) -> Vec<LiveAction> {
        match input {
            LiveInput::Start => {
                self.phase = Phase::Connecting;
                self.attempt = 0;
                self.opened_before = false;
                self.drop_resync = false;
                self.message = Message::default();
                vec![LiveAction::Connect { after_ms: 0 }]
            }
            _ if matches!(self.phase, Phase::Idle | Phase::Stopped) => Vec::new(),
            LiveInput::Opened { behind } => {
                self.phase = Phase::Streaming;
                // Refused or failed before it opened: time passed since the foreground's round.
                let waited = self.attempt > 0;
                self.attempt = 0;
                self.message = Message::default();
                let announce = self.opened_before || self.preview || *behind || waited;
                self.opened_before = true;
                // The server opens with `resync` only a stream asked with `Last-Event-ID`.
                self.drop_resync = announce && self.last_event_id.is_some();
                if announce {
                    vec![LiveAction::Sync {
                        request: SyncRequest::full(),
                        after_ms: self.spread(random),
                    }]
                } else {
                    Vec::new()
                }
            }
            LiveInput::Line { line } => {
                if self.phase != Phase::Streaming {
                    return Vec::new();
                }
                self.line(line, random).into_iter().collect()
            }
            LiveInput::Ended => {
                if self.phase != Phase::Streaming {
                    return Vec::new();
                }
                self.phase = Phase::Waiting;
                let wait = self.retry_hint_ms.unwrap_or_else(|| {
                    DEFAULT_RETRY_MIN_MS
                        + draw(random, DEFAULT_RETRY_MAX_MS - DEFAULT_RETRY_MIN_MS + 1)
                });
                vec![LiveAction::Connect { after_ms: wait }]
            }
            LiveInput::Failed {
                failure,
                retry_after_s,
            } => {
                let mut out = Vec::new();
                let status = failure.status.unwrap_or(0);
                if self.preview && (400..500).contains(&status) && status != 429 {
                    out.push(LiveAction::Sync {
                        request: SyncRequest::pointer(),
                        after_ms: 0,
                    });
                }
                if answers::is_answer(failure) {
                    self.phase = Phase::Stopped;
                    out.push(LiveAction::Stop {
                        answers: answers::refusal(failure),
                    });
                    return out;
                }
                self.phase = Phase::Waiting;
                self.attempt = self.attempt.saturating_add(1);
                // A server that holds all the streams it can still answers rounds: until it has
                // room, the app asks at each refusal what a stream would have told it.
                if status == 503 && retry_after_s.is_some() && !self.preview {
                    out.push(LiveAction::Sync {
                        request: SyncRequest::full(),
                        after_ms: self.spread(random),
                    });
                }
                let wait = match (status, retry_after_s) {
                    (503, Some(s)) => s.saturating_mul(1_000),
                    _ => {
                        Self::backoff_ms(self.attempt, random).max(self.retry_hint_ms.unwrap_or(0))
                    }
                };
                out.push(LiveAction::Connect { after_ms: wait });
                out
            }
            LiveInput::NetworkAvailable => {
                if self.phase != Phase::Waiting {
                    return Vec::new();
                }
                self.phase = Phase::Connecting;
                vec![LiveAction::Connect {
                    after_ms: self.spread(random),
                }]
            }
        }
    }

    /// One SSE line: a field of the message being read, or the blank line that dispatches it.
    fn line(&mut self, line: &str, random: f64) -> Option<LiveAction> {
        if line.is_empty() {
            let m = std::mem::take(&mut self.message);
            if !m.has_data {
                return None;
            }
            return self.dispatch(m.event.as_deref().unwrap_or("message"), &m.data, random);
        }
        if line.starts_with(':') {
            return None;
        }
        let (field, value) = match line.split_once(':') {
            Some((f, v)) => (f, v.strip_prefix(' ').unwrap_or(v)),
            None => (line, ""),
        };
        match field {
            "event" => self.message.event = Some(value.to_string()),
            "data" => {
                if self.message.has_data {
                    self.message.data.push('\n');
                }
                self.message.data.push_str(value);
                self.message.has_data = true;
            }
            "id" if !value.contains('\0') => self.last_event_id = Some(value.to_string()),
            "retry" if !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit()) => {
                if let Ok(ms) = value.parse() {
                    self.retry_hint_ms = Some(ms);
                }
            }
            _ => {}
        }
        None
    }

    fn dispatch(&mut self, event: &str, data: &str, random: f64) -> Option<LiveAction> {
        let first_after_reopen = std::mem::replace(&mut self.drop_resync, false);
        let v: Option<serde_json::Value> = serde_json::from_str(data).ok();
        // How long the server asks this event's readers to spread over, when it says.
        let hint = v
            .as_ref()
            .and_then(|v| v.get("spreadMs"))
            .and_then(serde_json::Value::as_u64);
        let request = match event {
            "feed" => SyncRequest::feed(v.as_ref()?.get("collection")?.as_str()?),
            "layout" | "draft" => SyncRequest::pointer(),
            // A resumed stream's first event: the full round of its opening already asked.
            "resync" if first_after_reopen => return None,
            "resync" => SyncRequest::every_feed(),
            // Event names this build does not know are ignored (CONTRACT.md).
            _ => return None,
        };
        Some(LiveAction::Sync {
            request,
            after_ms: self.spread_over(random, hint),
        })
    }
}
