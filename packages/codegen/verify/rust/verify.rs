// Runtime check of the generated Rust code against verify/cases.
// Run with `pnpm --filter @openodeon/codegen verify:rust`.
use openodeon_generated_verify::generated::*;

const FEED: &str = include_str!("../cases/feed.json");
const SNAPSHOT: &str = include_str!("../cases/snapshot.json");
const PARTICIPANTS: &str = include_str!("../cases/participants.json");
const CUSTOM: &str = include_str!("../cases/custom.json");
const COLLECTIONS: &str = include_str!("../cases/collections.json");
const MAP_FEATURES: &str = include_str!("../cases/map-features.json");
const SITE: &str = include_str!("../cases/site.json");
const SITE_FIXTURE: &str = include_str!("../cases/site-fixture.json");
const SERVER_SNAPSHOT: &str = include_str!("../server/proto1/snapshot.json");

#[test]
fn feed_decodes_leniently() {
    let feed: SessionsFeed = serde_json::from_str(FEED).unwrap();
    assert_eq!(feed.collection, "sessions");
    assert_eq!(feed.upserts.len(), 3);
    let billing = |u: &SessionUpsert| u.participants.as_ref().unwrap()[0].billing.clone();
    assert_eq!(billing(&feed.upserts[0]), SessionBilling::Headliner);
    assert_eq!(
        feed.upserts[0].activity_ids.as_ref().unwrap()[0],
        "ac710000-0000-4000-8000-000000000001"
    );
    assert_eq!(feed.upserts[0].place_id.as_deref(), Some("place-tent"));
    let unknown = &feed.upserts[1];
    assert_eq!(billing(unknown), SessionBilling::Unknown("opener".into()));
    assert!(unknown.image_id.is_none() && unknown.place_id.is_none());
    let back = serde_json::to_value(unknown).unwrap();
    assert_eq!(back["participants"][0]["billing"], "opener");
    assert!(back.get("imageId").is_none());
    assert_eq!(feed.tombstones.len(), 1);
    assert_eq!(feed.upserts[0].updated_at, "2027-07-01T09:00:00.123456Z");
    assert_eq!(
        feed.upserts[1].status,
        PublicationStatus::Unknown("archived".into())
    );
    let untimed = &feed.upserts[2];
    assert!(untimed.starts_at.is_none() && untimed.ends_at.is_none());
    assert_eq!(untimed.day.as_deref(), Some("2027-07-10"));
    let kinds: Vec<LinkKind> = untimed.links.iter().flatten().map(|l| l.kind.clone()).collect();
    assert_eq!(kinds, [LinkKind::Music, LinkKind::Unknown("fanzine".into())]);
    assert_eq!(untimed.label.as_deref(), Some("Set surprise"));
    assert_eq!(untimed.position, 2);
}

#[test]
fn participants_feed_decodes() {
    let feed: ParticipantsFeed = serde_json::from_str(PARTICIPANTS).unwrap();
    assert_eq!(feed.upserts[0].kind, ParticipantKind::Group);
    assert_eq!(feed.upserts[1].kind, ParticipantKind::Unknown("duo".into()));
    assert_eq!(feed.upserts[0].rank, Some(1));
    assert!(feed.upserts[1].rank.is_none() && feed.upserts[1].member_of_id.is_some());
}

/// A geometry is a union tagged by `type`; an unknown one is kept as sent.
#[test]
fn map_features_decode_with_unknown_geometry() {
    let feed: MapFeaturesFeed = serde_json::from_str(MAP_FEATURES).unwrap();
    assert_eq!(feed.collection, "map-features");
    let tags: Vec<&str> = feed.upserts.iter().map(|f| f.geometry.tag()).collect();
    assert_eq!(tags, ["Point", "Polygon", "LineString", "MultiPoint"]);
    let MapGeometry::Point(point) = &feed.upserts[0].geometry else {
        panic!("not a point")
    };
    assert_eq!(point.coordinates, [4.8312, 45.7569]);
    let MapGeometry::Polygon(polygon) = &feed.upserts[1].geometry else {
        panic!("not a polygon")
    };
    assert_eq!(polygon.coordinates[0].len(), 4);
    assert_eq!(polygon.coordinates[0].first(), polygon.coordinates[0].last());
    assert!(
        matches!(&feed.upserts[2].geometry, MapGeometry::LineString(l) if l.coordinates.len() == 2)
    );
    assert!(matches!(feed.upserts[3].geometry, MapGeometry::Unknown(_)));
    assert_eq!(feed.upserts[0].icon, Some(MapIcon::Entrance));
    assert_eq!(feed.upserts[0].size, Some(MapFeatureSize::L));
    assert_eq!(feed.upserts[1].icon, Some(MapIcon::Unknown("hologram".into())));
    assert_eq!(feed.upserts[2].name.as_deref(), Some("Promenade du fleuve"));
    let raw: serde_json::Value = serde_json::from_str(MAP_FEATURES).unwrap();
    for (i, f) in feed.upserts.iter().enumerate() {
        let back = serde_json::to_value(&f.geometry).unwrap();
        assert_eq!(back, raw["upserts"][i]["geometry"]);
    }
}

#[test]
fn custom_items_are_generic_json() {
    let feed: CustomItemsFeed = serde_json::from_str(CUSTOM).unwrap();
    assert_eq!(feed.collection, "collection:food-trucks");
    let data = &feed.upserts[0].data;
    assert_eq!(data["name"], "La Crêpe Mobile");
    assert_eq!(data["vegetarian"], true);
    assert_eq!(data["priceFrom"], 4.5);
    assert!(data["extra"].is_null());
    assert_eq!(data["nested"]["a"][1]["b"], "c");
    let back: CustomItem =
        serde_json::from_value(serde_json::to_value(&feed.upserts[0]).unwrap()).unwrap();
    assert_eq!(&back.data, data);
}

#[test]
fn collection_definitions_carry_their_schema_as_json() {
    let feed: CustomCollectionsFeed = serde_json::from_str(COLLECTIONS).unwrap();
    assert_eq!(feed.collection, "collections");
    let c = &feed.upserts[0];
    assert_eq!(c.key, "food-trucks");
    assert_eq!(c.name, "Food trucks");
    assert_eq!(c.json_schema["properties"]["name"]["x-odeon-role"], "title");
    assert_eq!(c.json_schema["x-odeon-order"][1], "priceFrom");
    assert_eq!(feed.tombstones.len(), 1);
    let back: CustomCollectionsFeed =
        serde_json::from_value(serde_json::to_value(&feed).unwrap()).unwrap();
    assert_eq!(back, feed);
}

#[test]
fn snapshot_skips_unknown_blocks() {
    let snap: LayoutSnapshot = serde_json::from_str(SNAPSHOT).unwrap();
    let blocks = &snap.screens[0].blocks;
    let ids: Vec<&str> = blocks.iter().map(|b| b.id()).collect();
    assert_eq!(ids, ["b1", "b4"]);
    let Block::Schedule(b1) = &blocks[0] else {
        panic!("b1 is not a schedule")
    };
    let filter = b1.props.query.filter.as_ref().unwrap();
    assert_eq!(filter.when, Some(QueryWhen::Unknown("soon".into())));
    assert_eq!(b1.props.group_by, Some(ScheduleGroupBy::Place));
    assert_eq!(b1.variant.as_deref(), Some("list"));
    let Block::Schedule(b4) = &blocks[1] else {
        panic!("b4 is not a schedule")
    };
    assert_eq!(b4.props.query.source, QuerySource::Unknown("exhibitors".into()));
    assert_eq!(snap.strings.len(), 1);
    let encoded = serde_json::to_value(&blocks[0]).unwrap();
    assert_eq!(encoded["type"], "schedule@1");
    assert_eq!(encoded["variant"], "list");
    assert_eq!(snap.event.time_zone, "Europe/Paris");
    assert_eq!(snap.event.day_starts_at, "06:00");
    assert_eq!(snap.caps_hash, APP_CAPS_HASH);
    assert_ne!(APP_CAPS_HASH, CAPS_HASH);
    assert!(APP_BLOCK_TYPES.iter().all(|t| BLOCK_TYPES.contains(t)));
}

#[test]
fn site_snapshot_decodes_leniently() {
    let snap: LayoutSnapshot = serde_json::from_str(SITE).unwrap();
    assert!(snap.screens.is_empty());
    assert_eq!(snap.event.starts_on.as_deref(), Some("2027-07-09"));
    assert_eq!(snap.event.ends_on.as_deref(), Some("2027-07-11"));
    let site = snap.site.as_ref().unwrap();
    assert_eq!((site.version, site.title.as_str()), (2, "Festival démo"));
    assert_eq!(site.seo.description.as_deref(), Some("Trois jours de musique."));
    assert!(site.seo.title.is_none() && site.logo_id.is_none());
    let button = site.header_button.as_ref().unwrap();
    assert_eq!(button.kind, LinkTargetKind::Url);
    assert_eq!(button.label.as_deref(), Some("Billets"));
    assert_eq!(site.design.settings["columns"], 3);
    assert_eq!(site.design.settings["wideHeader"], true);
    assert_eq!(site.redirects[0].from, "/blog/*");
    assert!(site.detail_pages.as_ref().unwrap().participants.is_some());
    let nav = snap.navigation.as_ref().unwrap();
    assert_eq!(nav.header[0].label.as_deref(), Some("Plus"));
    assert!(nav.header[0].link.is_none());
    assert_eq!(nav.header[0].children[0].link.kind, LinkTargetKind::Page);
    assert_eq!(
        nav.header[1].link.as_ref().unwrap().kind,
        LinkTargetKind::Unknown("carrier-pigeon".into())
    );
    assert_eq!(nav.footer.text.as_deref(), Some("Fait avec *openodeon*."));
    let theme = snap.theme.as_ref().unwrap();
    assert_eq!(theme.colors.primary.as_deref(), Some("#ff3d8b"));
    assert_eq!(theme.fonts.display, Some(ThemeFont::Unbounded));
    assert_eq!(theme.fonts.body, Some(ThemeFont::Unknown("comicSans".into())));
    assert_eq!(theme.radius, Some(ThemeRadius::Unknown("huge".into())));
    assert_eq!(theme.motion, ThemeMotion::Subtle);

    let page = &snap.pages.as_ref().unwrap()[0];
    assert_eq!((page.slug.as_str(), page.slugs["en"].as_str()), ("accueil", "home"));
    assert_eq!(page.draft, Some(true));
    assert!(page.noindex.is_none());
    let ids: Vec<&str> = page.blocks.iter().map(|b| b.id()).collect();
    assert_eq!(ids, ["hero", "section", "tickets", "empty-section"]);
    let Block::Hero(hero) = &page.blocks[0] else {
        panic!("not a hero")
    };
    assert_eq!(hero.variant.as_deref(), Some("poster"));
    assert_eq!(hero.props.shade, Some(HeroShade::Unknown("pitch-black".into())));
    assert_eq!(
        hero.props.link.as_ref().unwrap().entity,
        Some(LinkTargetEntity::Unknown("hologram".into()))
    );
    assert_eq!(
        hero.moments.as_deref(),
        Some(&[Moment::Before, Moment::Unknown("someday".into())][..])
    );
    let Block::Section(section) = &page.blocks[1] else {
        panic!("not a section")
    };
    assert_eq!(section.props.background, Some(SectionBackground::Accent));
    let children: Vec<&str> = section.children.iter().map(|b| b.id()).collect();
    assert_eq!(children, ["text", "img"]);
    let Block::Image(image) = &section.children[1] else {
        panic!("not an image")
    };
    assert_eq!(image.props.items[0].caption.as_deref(), Some("L'an dernier"));
    assert!(image.props.items[1].caption.is_none());
    let Block::Tickets(tickets) = &page.blocks[2] else {
        panic!("not tickets")
    };
    let pass = &tickets.props.items[0];
    assert_eq!(pass.price, Some(129.5));
    assert_eq!(
        pass.availability,
        Some(TicketAvailability::Unknown("waitlist".into()))
    );
    let Block::Section(empty) = &page.blocks[3] else {
        panic!("not a section")
    };
    assert!(empty.children.is_empty() && empty.moments.is_none());

    let back = serde_json::to_value(&page.blocks[1]).unwrap();
    assert_eq!(back["type"], "section@1");
    assert_eq!(back["children"][1]["type"], "image@1");
    assert!(back.get("moments").is_none());
    let hero_back = serde_json::to_value(&page.blocks[0]).unwrap();
    assert_eq!(hero_back["moments"][1], "someday");
    assert!(hero_back.get("children").is_none());
}

/// The schema's own web fixture: every fixture of every block decodes, none is skipped.
#[test]
fn every_block_fixture_decodes() {
    let raw: serde_json::Value = serde_json::from_str(SITE_FIXTURE).unwrap();
    let snap: LayoutSnapshot = serde_json::from_str(SITE_FIXTURE).unwrap();
    let pages = snap.pages.as_ref().unwrap();
    let mut types = std::collections::BTreeSet::new();
    for (page, raw_page) in pages.iter().zip(raw["pages"].as_array().unwrap()) {
        let raw_blocks = raw_page["blocks"].as_array().unwrap();
        assert_eq!(page.blocks.len(), raw_blocks.len());
        for (block, raw_block) in page.blocks.iter().zip(raw_blocks) {
            types.insert(block.block_type());
            if let Block::Section(section) = block {
                let raw_children = raw_block["children"].as_array().map_or(0, Vec::len);
                assert_eq!(section.children.len(), raw_children);
            }
            let mut back = serde_json::to_value(block).unwrap();
            if raw_block.get("children").is_none() {
                back.as_object_mut().unwrap().remove("children");
            }
            assert_eq!(&back, raw_block, "{} does not round trip", block.id());
        }
    }
    assert_eq!(types.into_iter().collect::<Vec<_>>(), BLOCK_TYPES);
    assert_eq!(snap.site.unwrap().title, "Festival démo");
}

#[test]
fn missing_required_field_fails() {
    assert!(serde_json::from_str::<SessionItem>(r#"{"id":"x"}"#).is_err());
}

#[test]
fn catalog() {
    assert_eq!(PROTOCOL_CURRENT, 1);
    assert_eq!(BLOCK_TYPES.len(), 22);
    assert!(BLOCK_TYPES.is_sorted() && BLOCK_TYPES.contains(&"schedule@1"));
    let info = block_info("schedule@1").unwrap();
    assert_eq!(info.fallback, BlockFallback::Hide);
    assert_eq!(info.translatable, ["heading", "filterLabel"]);
    let section = block_info("section@1").unwrap();
    assert!(section.children && !info.children);
    assert_eq!(section.fallback, BlockFallback::Unwrap);
    assert_eq!(block_info("form@1").unwrap().surfaces, ["web", "app"]);
    assert_eq!(
        block_info("image@1").unwrap().translatable,
        ["heading", "items.*.caption"]
    );
    assert_eq!(SessionBilling::KNOWN.len(), 2);
}

fn with_children(blocks: &[Block]) -> Vec<&Block> {
    blocks
        .iter()
        .flat_map(|b| {
            let children = match b {
                Block::Section(section) => with_children(&section.children),
                _ => Vec::new(),
            };
            std::iter::once(b).chain(children)
        })
        .collect()
}

fn raw_count(blocks: &serde_json::Value) -> usize {
    blocks
        .as_array()
        .unwrap()
        .iter()
        .map(|b| 1 + b.get("children").map_or(0, raw_count))
        .sum()
}

/// The app snapshot of a client that renders every app block: no block is skipped, children
/// included, and every app block type is there.
#[test]
fn current_decoders_read_the_servers_snapshot() {
    let raw: serde_json::Value = serde_json::from_str(SERVER_SNAPSHOT).unwrap();
    let snap: LayoutSnapshot = serde_json::from_str(SERVER_SNAPSHOT).unwrap();
    assert_eq!(snap.proto, PROTOCOL_CURRENT as i64);
    assert_eq!(snap.event.time_zone, "Europe/Paris");
    assert_eq!(snap.event.day_starts_at, "06:00");
    let Block::Schedule(b) = &snap.screens[0].blocks[0] else {
        panic!("not a schedule")
    };
    assert_eq!(b.variant.as_deref(), Some("list"));
    let raw_screens = raw["screens"].as_array().unwrap();
    assert_eq!(snap.screens.len(), raw_screens.len());
    let mut types = std::collections::BTreeSet::new();
    for (screen, raw_screen) in snap.screens.iter().zip(raw_screens) {
        let decoded = with_children(&screen.blocks);
        assert_eq!(
            decoded.len(),
            raw_count(&raw_screen["blocks"]),
            "blocks decoded on {}",
            screen.id
        );
        types.extend(decoded.iter().map(|b| b.block_type()));
    }
    assert_eq!(types.into_iter().collect::<Vec<_>>(), APP_BLOCK_TYPES);
}

/// What a feed's file decodes to: its protocol, its collection and how many upserts.
type FeedRead = (i64, String, usize);

macro_rules! served_feed {
    ($path:expr, $collection:expr, $ty:ty) => {
        ($path, $collection, |text: &str| {
            serde_json::from_str::<$ty>(text)
                .map(|f| (f.proto, f.collection.clone(), f.upserts.len()))
                .map_err(|e| e.to_string())
        })
    };
}

/// Every feed the server serves, by its path under /v1/feeds: every upsert decodes into its item.
#[test]
fn current_decoders_read_every_served_feed() {
    type Decode = fn(&str) -> Result<FeedRead, String>;
    let feeds: [(&str, &str, Decode); 20] = [
        served_feed!("sessions", "sessions", SessionsFeed),
        served_feed!("participants", "participants", ParticipantsFeed),
        served_feed!("activities", "activities", ActivitiesFeed),
        served_feed!("activity-types", "activity-types", ActivityTypesFeed),
        served_feed!("places", "places", PlacesFeed),
        served_feed!("categories", "categories", CategoriesFeed),
        served_feed!("seasons", "seasons", SeasonsFeed),
        served_feed!("tags", "tags", TagsFeed),
        served_feed!("partners", "partners", PartnersFeed),
        served_feed!("articles", "articles", ArticlesFeed),
        served_feed!("faqs", "faqs", FaqsFeed),
        served_feed!("pages", "pages", PagesFeed),
        served_feed!("media", "media", MediaFeed),
        served_feed!("forms", "forms", FormsFeed),
        served_feed!("promos", "promos", PromosFeed),
        served_feed!("maps", "maps", EventMapsFeed),
        served_feed!("map-features", "map-features", MapFeaturesFeed),
        served_feed!("collections", "collections", CustomCollectionsFeed),
        served_feed!("ticket-types", "ticket-types", TicketTypesFeed),
        served_feed!(
            "collections/food-trucks",
            "collection:food-trucks",
            CustomItemsFeed
        ),
    ];
    let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("server/proto1/feeds");
    let mut files = Vec::new();
    let mut dirs = vec![dir.clone()];
    while let Some(d) = dirs.pop() {
        for entry in std::fs::read_dir(&d).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                dirs.push(path);
            } else if let Some(rel) = path.strip_prefix(&dir).unwrap().to_str()
                && let Some(name) = rel.strip_suffix(".json")
            {
                files.push(name.replace('\\', "/"));
            }
        }
    }
    files.sort();
    let mut expected: Vec<String> = feeds.iter().map(|f| f.0.to_string()).collect();
    expected.sort();
    assert_eq!(files, expected, "feed files");
    for (path, collection, decode) in feeds {
        let text = std::fs::read_to_string(dir.join(format!("{path}.json"))).unwrap();
        let raw: serde_json::Value = serde_json::from_str(&text).unwrap();
        let raw_upserts = raw["upserts"].as_array().unwrap().len();
        let (proto, got, upserts) = decode(&text).unwrap_or_else(|e| panic!("{path}: {e}"));
        assert_eq!(proto, PROTOCOL_CURRENT as i64, "{path}");
        assert_eq!(got, collection, "{path}");
        assert!(raw_upserts > 0, "{path}: no upsert");
        assert_eq!(upserts, raw_upserts, "{path}: upserts decoded");
    }
    let text = std::fs::read_to_string(dir.join("sessions.json")).unwrap();
    let sessions: SessionsFeed = serde_json::from_str(&text).unwrap();
    assert_eq!((sessions.upserts.len(), sessions.tombstones.len()), (12, 1));
    assert!(
        sessions
            .upserts
            .iter()
            .any(|u| u.starts_at.is_none() && u.day.is_none())
    );
}
