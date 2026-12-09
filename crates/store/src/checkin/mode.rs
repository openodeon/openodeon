//! Where a scan is decided, and which repeats are ignored: pure, so both Scan apps behave alike.
//!
//! With a connection the scanner asks the server first, with a strict [`ONLINE_TIMEOUT_MS`]
//! timeout. [`TIMEOUTS_TO_LOCAL_FIRST`] calls in a row without an answer (a timeout, no network,
//! `429`, a `5xx`) switch it to local-first for [`LOCAL_FIRST_MS`], during which the app probes
//! the server every [`PROBE_INTERVAL_MS`]: an answer ends local-first at once, another miss
//! extends it. Once it lapses the next scan asks the server again, and a miss sends it straight
//! back (the count stays reached until an answer). The manual offline switch decides every scan
//! locally until turned off. A fast-mode list decides locally first and uploads after.
//!
//! The same secret read again within [`REPEAT_IGNORE_MS`] of its result is ignored, so a phone
//! held under the camera does not turn `ok` into `already_used`.

/// The online scan's timeout.
pub const ONLINE_TIMEOUT_MS: u32 = 800;
/// Calls in a row without an answer that switch to local-first.
pub const TIMEOUTS_TO_LOCAL_FIRST: u32 = 3;
/// How long local-first lasts after the last miss.
pub const LOCAL_FIRST_MS: i64 = 30_000;
/// How often the app probes the server while local-first.
pub const PROBE_INTERVAL_MS: i64 = 5_000;
/// How long the same secret is ignored after its result.
pub const REPEAT_IGNORE_MS: i64 = 2_500;

/// Why a scan is decided on the device.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LocalReason {
    /// The manual offline switch is on.
    Offline,
    /// Local-first after calls without an answer.
    LocalFirst,
    /// The list is in fast mode.
    FastMode,
    /// The server did not answer in time, or at all.
    NoAnswer,
}

/// Where the next scan is decided.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ScanPath {
    Online,
    Local(LocalReason),
}

/// What the header shows about the connection.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Connectivity {
    Online,
    /// Local-first until then; probe meanwhile.
    LocalFirst {
        until_ms: i64,
    },
    /// The manual switch.
    Offline,
}

/// The mode's state, held in memory: a relaunch starts online.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct Mode {
    misses: u32,
    local_first_until: Option<i64>,
    offline: bool,
}

impl Mode {
    /// Where a scan on a list (`fast_mode` its setting) is decided at `now`.
    pub fn path(&self, now_ms: i64, fast_mode: bool) -> ScanPath {
        if self.offline {
            ScanPath::Local(LocalReason::Offline)
        } else if self.local_first_until.is_some_and(|u| now_ms < u) {
            ScanPath::Local(LocalReason::LocalFirst)
        } else if fast_mode {
            ScanPath::Local(LocalReason::FastMode)
        } else {
            ScanPath::Online
        }
    }

    /// The server answered (any status but `429` and `5xx`).
    pub fn answered(&mut self) {
        self.misses = 0;
        self.local_first_until = None;
    }

    /// A call got no answer: a timeout, no network, `429` or a `5xx`.
    pub fn missed(&mut self, now_ms: i64) {
        self.misses = self.misses.saturating_add(1);
        if self.misses >= TIMEOUTS_TO_LOCAL_FIRST {
            self.local_first_until = Some(now_ms.saturating_add(LOCAL_FIRST_MS));
        }
    }

    pub fn set_offline(&mut self, offline: bool) {
        self.offline = offline;
    }

    pub fn connectivity(&self, now_ms: i64) -> Connectivity {
        match self.local_first_until {
            _ if self.offline => Connectivity::Offline,
            Some(u) if now_ms < u => Connectivity::LocalFirst { until_ms: u },
            _ => Connectivity::Online,
        }
    }
}

/// The last secret given a result, and when.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Recent {
    pub secret: String,
    pub at_ms: i64,
}

/// Whether `secret` read at `now` repeats the last one too soon.
pub fn is_repeat(last: Option<&Recent>, secret: &str, now_ms: i64) -> bool {
    last.is_some_and(|l| {
        l.secret == secret && now_ms >= l.at_ms && now_ms - l.at_ms < REPEAT_IGNORE_MS
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn three_misses_switch_to_local_first_for_thirty_seconds() {
        let mut m = Mode::default();
        assert_eq!(m.path(0, false), ScanPath::Online);
        m.missed(1_000);
        m.missed(2_000);
        assert_eq!(m.path(2_100, false), ScanPath::Online);
        m.missed(3_000);
        assert_eq!(
            m.path(3_100, false),
            ScanPath::Local(LocalReason::LocalFirst)
        );
        assert_eq!(
            m.connectivity(3_100),
            Connectivity::LocalFirst { until_ms: 33_000 }
        );
        assert_eq!(
            m.path(32_999, false),
            ScanPath::Local(LocalReason::LocalFirst)
        );
        assert_eq!(m.path(33_000, false), ScanPath::Online);
        // One more miss after it lapsed goes straight back.
        m.missed(34_000);
        assert_eq!(
            m.path(34_001, false),
            ScanPath::Local(LocalReason::LocalFirst)
        );
        // A probe's answer ends it at once.
        m.answered();
        assert_eq!(m.path(34_002, false), ScanPath::Online);
        m.missed(35_000);
        assert_eq!(m.path(35_001, false), ScanPath::Online);
    }

    #[test]
    fn an_answer_between_misses_restarts_the_count() {
        let mut m = Mode::default();
        m.missed(0);
        m.missed(1);
        m.answered();
        m.missed(2);
        m.missed(3);
        assert_eq!(m.path(4, false), ScanPath::Online);
    }

    #[test]
    fn the_switch_and_fast_mode() {
        let mut m = Mode::default();
        assert_eq!(m.path(0, true), ScanPath::Local(LocalReason::FastMode));
        m.set_offline(true);
        assert_eq!(m.path(0, false), ScanPath::Local(LocalReason::Offline));
        assert_eq!(m.path(0, true), ScanPath::Local(LocalReason::Offline));
        assert_eq!(m.connectivity(0), Connectivity::Offline);
        m.set_offline(false);
        assert_eq!(m.path(0, false), ScanPath::Online);
    }

    #[test]
    fn repeats() {
        let r = Recent {
            secret: "A".into(),
            at_ms: 10_000,
        };
        assert!(is_repeat(Some(&r), "A", 10_000));
        assert!(is_repeat(Some(&r), "A", 12_499));
        assert!(!is_repeat(Some(&r), "A", 12_500));
        assert!(!is_repeat(Some(&r), "B", 10_001));
        assert!(!is_repeat(None, "A", 10_001));
        // A clock that went back does not hold a secret forever.
        assert!(!is_repeat(Some(&r), "A", 9_000));
    }
}
