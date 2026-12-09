//! The apps' sync and live-channel policy: what to read and when, how the live channel
//! reconnects, what the server's answers mean for the app, how failed calls are retried, and
//! which API address the app moves to.
//!
//! Everything here is pure: no I/O, no clock and no randomness of its own. Time arrives as
//! milliseconds to wait, and every random draw is an input in `[0, 1)`. The shells do the
//! networking, the timers and the persistence, and ask these functions what to do. The shared
//! vectors in `packages/schema/vectors/sync.json` pin every function.

pub mod address;
pub mod answers;
pub mod live;
pub mod needed;
pub mod retry;
pub mod round;

/// A call that did not succeed: its HTTP status (none when no answer arrived) and the error code
/// of its body (`{ "error": { "code" } }`) when it has one.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Failure {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub status: Option<u16>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
}

impl Failure {
    pub fn network() -> Self {
        Failure::default()
    }

    pub fn http(status: u16, code: Option<&str>) -> Self {
        Failure {
            status: Some(status),
            code: code.map(str::to_string),
        }
    }
}

/// The error code of a suspended organization's answers (CONTRACT.md, Suspended organizations).
pub const ORGANIZATION_SUSPENDED: &str = "organization_suspended";

/// A random draw clamped to `[0, 1)`, so a caller's out-of-range value cannot break a bound.
pub(crate) fn unit(random: f64) -> f64 {
    if random.is_nan() || random < 0.0 {
        0.0
    } else if random >= 1.0 {
        1.0 - f64::EPSILON
    } else {
        random
    }
}

/// `floor(random * span)` for a draw in `[0, 1)`: an integer in `[0, span)`.
pub(crate) fn draw(random: f64, span: u64) -> u64 {
    (unit(random) * span as f64).floor() as u64
}
