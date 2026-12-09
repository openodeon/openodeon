//! Promos for Swift and Kotlin: which promo each slot of a screen shows, by the core's rules
//! (`openodeon_core::promo`: candidates, the weighted draw, a list's spacing). Held to
//! `packages/schema/vectors/promos.json`, so both apps draw what the website draws.
//!
//! Most apps draw through `Store::draw_promos` (in `store.rs`), over the stored `promos` feed;
//! `draw_promos` here takes items the app holds itself.
//!
//! The seed: draw a random `UInt32` when a screen appears and keep it while the screen stays on
//! screen, so a sync that changes its rows draws again without the promos jumping; draw a new
//! one when the screen comes back. Hand every slot of the screen over in one call, in reading
//! order: two `promo@1` blocks of one screen then never show the same promo while another is
//! left, and no two slots draw from the same stream.

use openodeon_core::promo::{self as core, DetailSlot, ListShape, ListSlot, Request, ScreenSlot};
use openodeon_core::time::{self, Timestamp};

use crate::{CoreError, Result};

/// The slots that run through a list: a block's (`lineup`, `schedule`, `places`), the search
/// screen's results (`search`) or the favorites screen's saved items (`favorites`).
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum PromoListSlot {
    Lineup,
    Schedule,
    Places,
    Search,
    Favorites,
}

/// The slots of a detail screen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum PromoDetailSlot {
    Participant,
    Session,
    Place,
    Activity,
}

/// The slots of a screen of the app's own that shows one promo in one place: the More screen.
#[derive(Debug, Clone, Copy, PartialEq, Eq, uniffi::Enum)]
pub enum PromoScreenSlot {
    More,
}

/// One slot of a screen.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Enum)]
pub enum PromoRequest {
    /// A `promo@1` block, with its `promoIds` prop.
    Block { promo_ids: Option<Vec<String>> },
    /// A list of `rows` rows. The result's `before` is a row index.
    Rows { slot: PromoListSlot, rows: u32 },
    /// A list in groups (a lineup by day, search results by kind, favorites: the saved sessions
    /// by day, then the saved activities, participants and places),
    /// each group's number of rows in order, headers not counted. The result's `before` is a
    /// group index: the promo goes above the group's header.
    Groups {
        slot: PromoListSlot,
        group_rows: Vec<u32>,
    },
    /// A participant's, session's, place's or activity's screen, with the id of the item on it.
    Detail {
        slot: PromoDetailSlot,
        target_id: String,
    },
    /// The More screen: one promo or none, above the first row. The result's `before` is 0.
    Screen { slot: PromoScreenSlot },
}

/// A promo a slot shows: its id (a `promos` item's) and the row or group it goes before, 0 for a
/// block, a detail or a screen.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PromoShown {
    pub before: u32,
    pub promo_id: String,
}

/// What a draw shows.
#[derive(Debug, Clone, PartialEq, Eq, uniffi::Record)]
pub struct PromoDraw {
    /// For each request, in order: none or one promo for a block, a detail or a screen, none to
    /// six for a list, by position.
    pub slots: Vec<Vec<PromoShown>>,
    /// The next instant (epoch ms) at which a promo of the requested slots starts or stops
    /// showing: draw again then, with the same seed. Nil when no date lies ahead.
    pub next_change_ms: Option<i64>,
}

impl From<PromoListSlot> for ListSlot {
    fn from(s: PromoListSlot) -> Self {
        match s {
            PromoListSlot::Lineup => ListSlot::Lineup,
            PromoListSlot::Schedule => ListSlot::Schedule,
            PromoListSlot::Places => ListSlot::Places,
            PromoListSlot::Search => ListSlot::Search,
            PromoListSlot::Favorites => ListSlot::Favorites,
        }
    }
}

impl From<PromoDetailSlot> for DetailSlot {
    fn from(s: PromoDetailSlot) -> Self {
        match s {
            PromoDetailSlot::Participant => DetailSlot::Participant,
            PromoDetailSlot::Session => DetailSlot::Session,
            PromoDetailSlot::Place => DetailSlot::Place,
            PromoDetailSlot::Activity => DetailSlot::Activity,
        }
    }
}

impl From<PromoScreenSlot> for ScreenSlot {
    fn from(s: PromoScreenSlot) -> Self {
        match s {
            PromoScreenSlot::More => ScreenSlot::More,
        }
    }
}

impl From<PromoRequest> for Request {
    fn from(r: PromoRequest) -> Self {
        match r {
            PromoRequest::Block { promo_ids } => Request::Block { promo_ids },
            PromoRequest::Rows { slot, rows } => Request::List {
                slot: slot.into(),
                shape: ListShape::Rows(rows),
            },
            PromoRequest::Groups { slot, group_rows } => Request::List {
                slot: slot.into(),
                shape: ListShape::Groups(group_rows),
            },
            PromoRequest::Detail { slot, target_id } => Request::Detail {
                slot: slot.into(),
                target_id,
            },
            PromoRequest::Screen { slot } => Request::Screen { slot: slot.into() },
        }
    }
}

impl From<core::Draw> for PromoDraw {
    fn from(d: core::Draw) -> Self {
        PromoDraw {
            slots: d
                .slots
                .into_iter()
                .map(|s| {
                    s.into_iter()
                        .map(|p| PromoShown {
                            before: p.before,
                            promo_id: p.promo_id,
                        })
                        .collect()
                })
                .collect(),
            next_change_ms: d.next_change.map(|t| t.as_millisecond()),
        }
    }
}

/// The requests in the core's terms.
pub(crate) fn requests(slots: Vec<PromoRequest>) -> Vec<Request> {
    slots.into_iter().map(Into::into).collect()
}

/// `now_ms` as an instant; out of range is an invalid context.
pub(crate) fn instant(now_ms: i64) -> std::result::Result<Timestamp, CoreError> {
    time::from_epoch_ms(now_ms)
        .ok_or_else(|| CoreError::InvalidContext("invalid context: `now` out of range".into()))
}

/// Which promo each slot of a screen shows. `items` is a JSON array of `promos` feed items,
/// `slots` the screen's slots in reading order, `now_ms` the clock in epoch ms, `seed` drawn when
/// the screen appeared. Throws for `items` that is not a JSON array.
#[uniffi::export]
pub fn draw_promos(
    items: String,
    slots: Vec<PromoRequest>,
    now_ms: i64,
    seed: u32,
) -> Result<PromoDraw> {
    let items = match openodeon_core::json::parse(&items)? {
        serde_json::Value::Array(a) => a,
        _ => {
            return Err(CoreError::InvalidJson(
                "invalid JSON: items must be a JSON array".into(),
            ));
        }
    };
    let now = instant(now_ms)?;
    Ok(core::draw(&items, &requests(slots), now, seed).into())
}

#[cfg(test)]
mod tests {
    use serde_json::{Value, json};

    use super::*;

    fn list_slot(s: &str) -> PromoListSlot {
        match s {
            "lineup" => PromoListSlot::Lineup,
            "schedule" => PromoListSlot::Schedule,
            "places" => PromoListSlot::Places,
            "search" => PromoListSlot::Search,
            _ => PromoListSlot::Favorites,
        }
    }

    fn detail_slot(s: &str) -> PromoDetailSlot {
        match s {
            "participant" => PromoDetailSlot::Participant,
            "session" => PromoDetailSlot::Session,
            "activity" => PromoDetailSlot::Activity,
            _ => PromoDetailSlot::Place,
        }
    }

    /// A vector's request as the record an app builds.
    fn request(v: &Value) -> PromoRequest {
        let slot = v["slot"].as_str().unwrap();
        let counts = |v: &Value| -> Vec<u32> {
            v.as_array()
                .unwrap()
                .iter()
                .map(|n| n.as_u64().unwrap() as u32)
                .collect()
        };
        match slot {
            "block" => PromoRequest::Block {
                promo_ids: v.get("promoIds").map(|ids| {
                    ids.as_array()
                        .unwrap()
                        .iter()
                        .map(|id| id.as_str().unwrap().to_string())
                        .collect()
                }),
            },
            "lineup" | "schedule" | "places" | "search" | "favorites" => match v.get("rows") {
                Some(rows) => PromoRequest::Rows {
                    slot: list_slot(slot),
                    rows: rows.as_u64().unwrap() as u32,
                },
                None => PromoRequest::Groups {
                    slot: list_slot(slot),
                    group_rows: counts(&v["groups"]),
                },
            },
            "more" => PromoRequest::Screen {
                slot: PromoScreenSlot::More,
            },
            _ => PromoRequest::Detail {
                slot: detail_slot(slot),
                target_id: v["targetId"].as_str().unwrap().to_string(),
            },
        }
    }

    /// The record written back as the vectors' JSON.
    fn as_json(d: &PromoDraw) -> Value {
        let slots: Vec<Value> = d
            .slots
            .iter()
            .map(|s| {
                s.iter()
                    .map(|p| json!({ "before": p.before, "promoId": p.promo_id }))
                    .collect()
            })
            .collect();
        let mut out = json!({ "slots": slots });
        if let Some(ms) = d.next_change_ms {
            let at = Timestamp::from_millisecond(ms).unwrap();
            out["nextChange"] = json!(at.to_string());
        }
        out
    }

    #[test]
    fn the_records_hold_the_promo_vectors() {
        let path = concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../packages/schema/vectors/promos.json"
        );
        let doc: Value = serde_json::from_str(&std::fs::read_to_string(path).unwrap()).unwrap();
        let draws = doc["draws"].as_array().unwrap();
        for c in draws {
            let now = time::parse_instant(c["now"].as_str().unwrap()).unwrap();
            let slots = c["slots"].as_array().unwrap().iter().map(request).collect();
            let got = draw_promos(
                c["items"].to_string(),
                slots,
                now.as_millisecond(),
                c["seed"].as_u64().unwrap() as u32,
            )
            .unwrap();
            assert_eq!(as_json(&got), c["expected"], "{}", c["name"]);
        }
        assert!(!draws.is_empty());
        assert!(draw_promos("{}".into(), vec![], 0, 0).is_err());
        assert!(draw_promos("[]".into(), vec![], i64::MAX, 0).is_err());
    }
}
