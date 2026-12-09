//! Feed sync and favorites merge, and the apps' sync and live-channel policy (`policy`).
//!
//! Both merges are joins on a total order (each record keeps the greatest version seen), so
//! applying the same inputs in any order, any number of times, gives the same state.

pub mod collection;
pub mod editions;
pub mod favorites;
pub mod feed;
pub mod json;
pub mod policy;
