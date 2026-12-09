//! Retrying the device calls: registration, the profile, favorites. A failed run is
//! tried again after a backoff, and when the network comes back; the live channel's reconnects
//! are in [`super::live`], a failed sync round is run again when the network comes back
//! ([`super::round::Scheduler::network_available`]) and on the next foreground.

use serde::{Deserialize, Serialize};

use super::{Failure, answers, unit};

/// The first retry's wait; it doubles per failure in a row.
pub const DEVICE_RETRY_BASE_MS: u64 = 30_000;
/// The longest wait.
pub const DEVICE_RETRY_MAX_MS: u64 = 30 * 60_000;

/// Why a device run failed.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum DeviceFailure {
    /// A call failed: no answer, or a status.
    #[serde(rename_all = "camelCase")]
    Call {
        #[serde(flatten)]
        failure: Failure,
        /// `Retry-After` in seconds (`429 rate_limited`).
        #[serde(
            default,
            rename = "retryAfter",
            skip_serializing_if = "Option::is_none"
        )]
        retry_after_s: Option<u64>,
    },
    /// The event's id is not known yet: the next snapshot or launch brings one.
    NoEvent,
}

/// The wait before the next run after `failures` failed runs in a row (1 for the first), or none
/// when only the next request runs again: `503 organization_suspended` is an answer, not an
/// outage, and an unknown event waits for its id. Otherwise 30 s doubling to 30 min, times 0.8 to
/// 1.2 so installs that failed together do not retry together, never shorter than `Retry-After`.
pub fn device_retry_ms(failures: u32, failure: &DeviceFailure, random: f64) -> Option<u64> {
    let (failure, retry_after_s) = match failure {
        DeviceFailure::NoEvent => return None,
        DeviceFailure::Call {
            failure,
            retry_after_s,
        } => (failure, retry_after_s),
    };
    if answers::is_suspension(failure) {
        return None;
    }
    let doublings = failures.saturating_sub(1).min(10);
    let base = (DEVICE_RETRY_BASE_MS << doublings).min(DEVICE_RETRY_MAX_MS);
    let jittered = (base as f64 * (0.8 + unit(random) * 0.4)).floor() as u64;
    Some(jittered.max(retry_after_s.unwrap_or(0).saturating_mul(1_000)))
}
