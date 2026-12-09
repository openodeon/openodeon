use std::fmt;

/// Error returned for input that cannot be used at all (bad JSON, unknown time zone).
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Error {
    /// The input is not valid JSON, or not the expected JSON shape.
    InvalidJson(String),
    /// The resolve context is invalid (missing or unparseable `now`, unknown `timeZone`).
    InvalidContext(String),
    /// Some other argument is invalid.
    InvalidInput(String),
}

impl fmt::Display for Error {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Error::InvalidJson(m) => write!(f, "invalid JSON: {m}"),
            Error::InvalidContext(m) => write!(f, "invalid context: {m}"),
            Error::InvalidInput(m) => write!(f, "invalid input: {m}"),
        }
    }
}

impl std::error::Error for Error {}
