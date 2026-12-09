//! JSON-string entry points shared by the three bindings (see `openodeon_core::json`).

use openodeon_core::Error;
use openodeon_core::json::to_string;

use crate::favorites::{self, Favorite};
use crate::feed::{FeedResponse, SyncState};

fn from_str<T: serde::de::DeserializeOwned>(s: &str, what: &str) -> Result<T, Error> {
    serde_json::from_str(s).map_err(|e| Error::InvalidJson(format!("{what}: {e}")))
}

/// `applyFeed(state, response)`: state is a previous result, or an empty string for a fresh
/// install. Returns the new state. A response in another protocol than this build's is an error.
pub fn apply_feed(state: &str, response: &str) -> Result<String, Error> {
    let mut state: SyncState = if state.trim().is_empty() {
        SyncState::default()
    } else {
        from_str(state, "state")?
    };
    let response: FeedResponse = from_str(response, "response")?;
    response.check_proto()?;
    state.apply(&response);
    Ok(to_string(&state))
}

/// `mergeFavorites(a, b)`: two JSON arrays of favorites. Returns the merged array.
pub fn merge_favorites(a: &str, b: &str) -> Result<String, Error> {
    let a: Vec<Favorite> = from_str(a, "a")?;
    let b: Vec<Favorite> = from_str(b, "b")?;
    Ok(to_string(&favorites::merge(&a, &b)))
}
