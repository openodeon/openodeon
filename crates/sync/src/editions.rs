//! The feeds of other editions than the one a snapshot is of.
//!
//! A snapshot reads the feeds of one edition, `event.editionId`, and lists in `event.editions`
//! the others its blocks name (`DataQuery.edition`). A client holds those too, each under the
//! name `<feed>@<edition id>`: `sessions@<id>`, `collection:<key>@<id>`. The feeds that serve
//! the same items whatever the edition asked ([`WIDE_FEEDS`]) are held once, under their own
//! name, from the snapshot's edition. The website names feeds the same way
//! (`packages/renderer-web/src/editions.ts`).

/// Feeds that serve the same items whatever the edition asked.
pub const WIDE_FEEDS: [&str; 8] = [
    "media",
    "tags",
    "categories",
    "seasons",
    "activity-types",
    "pages",
    "forms",
    "collections",
];

/// Whether `feed` serves the same items in every edition.
pub fn is_wide_feed(feed: &str) -> bool {
    WIDE_FEEDS.contains(&feed)
}

/// The name of `feed` as `edition` serves it: `sessions@<id>`. `feed` itself without an edition,
/// and for a feed every edition shares.
pub fn edition_feed(feed: &str, edition: Option<&str>) -> String {
    match edition {
        Some(id) if !id.is_empty() && !is_wide_feed(feed) => format!("{feed}@{id}"),
        _ => feed.to_string(),
    }
}

/// The feed and the edition a name holds. No edition: the snapshot's.
pub fn split_edition_feed(name: &str) -> (&str, Option<&str>) {
    match name.rsplit_once('@') {
        Some((feed, edition)) => (feed, Some(edition)),
        None => (name, None),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_a_feed_of_another_edition_and_reads_the_name_back() {
        assert_eq!(edition_feed("sessions", Some("e1")), "sessions@e1");
        assert_eq!(
            edition_feed("collection:food", Some("e1")),
            "collection:food@e1"
        );
        assert_eq!(edition_feed("sessions", None), "sessions");
        assert_eq!(split_edition_feed("sessions@e1"), ("sessions", Some("e1")));
        assert_eq!(
            split_edition_feed("collection:food@e1"),
            ("collection:food", Some("e1"))
        );
        assert_eq!(split_edition_feed("sessions"), ("sessions", None));
    }

    #[test]
    fn a_feed_every_edition_shares_has_one_name() {
        for feed in WIDE_FEEDS {
            assert_eq!(edition_feed(feed, Some("e1")), feed);
        }
        assert!(!is_wide_feed("sessions"));
        assert!(!is_wide_feed("activities"));
        assert_eq!(edition_feed("activity-types", Some("e1")), "activity-types");
        assert!(!is_wide_feed("collection:collections"));
    }
}
