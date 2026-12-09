//! Promos on the phone: [`Store::draw_promos`] runs the core's draw (`openodeon_core::promo`)
//! over the stored `promos` feed, so an app hands over its screen's slots and never the items.

use openodeon_core::promo::{self, Draw, Request};
use openodeon_core::time::Timestamp;

use crate::{Result, Store};

/// The feed of promos.
pub const PROMOS: &str = "promos";

impl Store {
    /// Which promo each slot of one screen shows, from the `promos` feed of `locale` held for the
    /// edition the stored snapshot is of. `requests` are the screen's slots in reading order,
    /// `seed` drawn when the screen appeared (see `openodeon_core::promo`). Nothing stored yet
    /// shows nothing.
    pub fn draw_promos(
        &self,
        locale: &str,
        requests: &[Request],
        now: Timestamp,
        seed: u32,
    ) -> Result<Draw> {
        let items = self.live_items(locale, PROMOS)?;
        Ok(promo::draw(&items, requests, now, seed))
    }
}
