//! Shared openodeon logic, used by the server (napi-rs), the browser (wasm) and the apps
//! (UniFFI).
//!
//! Every function here is pure and deterministic: the same input gives the same output on
//! every platform. Bad input never panics; it is ignored or reported as an [`Error`].

pub mod app_link;
pub mod block;
pub mod checkin;
pub mod collection;
pub mod compile;
mod error;
pub mod filters;
/// Serde types generated from `packages/schema` by `pnpm codegen`. Do not edit.
pub mod generated;
pub mod json;
pub mod link_logo;
pub mod locale;
pub mod map;
pub mod moment;
pub mod promo;
pub mod query;
pub mod theme;
pub mod ticket;
pub mod time;
pub mod timetable;

pub use error::Error;
