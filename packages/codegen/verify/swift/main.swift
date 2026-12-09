// Runtime check of the generated Swift code against verify/cases.
// Run with `pnpm --filter @openodeon/codegen verify:swift`.
import Foundation

let cases = URL(fileURLWithPath: CommandLine.arguments[1])
nonisolated(unsafe) var failures = 0

func check(_ ok: Bool, _ msg: String) {
    if !ok {
        print("FAIL: \(msg)")
        failures += 1
    }
}

func load(_ name: String) throws -> Data { try Data(contentsOf: cases.appendingPathComponent(name)) }

let feed = try JSONDecoder().decode(SessionsFeed.self, from: load("feed.json"))
check(feed.collection == "sessions", "collection")
check(feed.upserts.count == 3, "upserts")
check(feed.upserts[0].participants?.first?.billing == .headliner, "known billing")
check(feed.upserts[0].activityIds == ["ac710000-0000-4000-8000-000000000001"], "activityIds")
check(feed.upserts[0].placeId == "place-tent", "placeId")
check(feed.upserts[1].participants?.first?.billing == .unknown("opener"), "unknown billing")
check(feed.upserts[1].imageId == nil && feed.upserts[1].placeId == nil, "missing optionals")
let encoded = try JSONSerialization.jsonObject(with: JSONEncoder().encode(feed.upserts[1])) as! [String: Any]
check(((encoded["participants"] as? [[String: Any]])?.first?["billing"] as? String) == "opener", "unknown billing round trip")
check(encoded["imageId"] == nil, "nil optional not encoded")
check(feed.tombstones.count == 1, "tombstones")
check(feed.upserts[0].updatedAt == "2027-07-01T09:00:00.123456Z", "updatedAt")
check(feed.upserts[1].status == .unknown("archived"), "unknown status")
let untimed = feed.upserts[2]
check(untimed.startsAt == nil && untimed.endsAt == nil && untimed.day == "2027-07-10", "session with a day and no time")
check(untimed.links?.map(\.kind) == [.music, .unknown("fanzine")] && untimed.label == "Set surprise", "links and label")
check(untimed.participants?.count == 1 && untimed.position == 2, "participants and position")

let participants = try JSONDecoder().decode(ParticipantsFeed.self, from: load("participants.json"))
check(participants.upserts.map(\.kind) == [.group, .unknown("duo")], "participant kinds")
check(participants.upserts[0].rank == 1 && participants.upserts[1].rank == nil && participants.upserts[1].memberOfId != nil, "lineup rank and membership")

// Map features: a geometry is a union tagged by `type`; an unknown one is kept as sent.
let mapFeatures = try JSONDecoder().decode(MapFeaturesFeed.self, from: load("map-features.json"))
let shapes = mapFeatures.upserts.map(\.geometry)
check(mapFeatures.collection == "map-features" && shapes.map(\.type) == ["Point", "Polygon", "LineString", "MultiPoint"], "map: geometry types")
if case .point(let point) = shapes[0] { check(point.coordinates == [4.8312, 45.7569], "map: point") } else { check(false, "map: a point") }
if case .polygon(let polygon) = shapes[1] { check(polygon.coordinates[0].count == 4 && polygon.coordinates[0].first == polygon.coordinates[0].last, "map: closed ring") } else { check(false, "map: a polygon") }
if case .lineString(let line) = shapes[2] { check(line.coordinates.count == 2, "map: line") } else { check(false, "map: a line") }
if case .unknown = shapes[3] {} else { check(false, "map: unknown geometry") }
check(mapFeatures.upserts[0].target?.entity == "place" && mapFeatures.upserts[0].icon == .entrance && mapFeatures.upserts[0].size == .l, "map: target, icon and size")
check(mapFeatures.upserts[1].icon == .unknown("hologram") && mapFeatures.upserts[1].height == 12 && mapFeatures.upserts[2].name == "Promenade du fleuve", "map: unknown icon, height and name")
let polygonJson = try JSONSerialization.jsonObject(with: JSONEncoder().encode(shapes[1])) as! [String: Any]
check(polygonJson["type"] as? String == "Polygon" && (polygonJson["coordinates"] as? [Any])?.count == 1, "map: polygon encoded")
let unknownJson = try JSONSerialization.jsonObject(with: JSONEncoder().encode(shapes[3])) as! [String: Any]
check(unknownJson["type"] as? String == "MultiPoint" && (unknownJson["coordinates"] as? [Any])?.count == 2, "map: unknown geometry round trip")
check(try JSONDecoder().decode(MapFeaturesFeed.self, from: JSONEncoder().encode(mapFeatures)) == mapFeatures, "map: feed round trips")

let custom = try JSONDecoder().decode(CustomItemsFeed.self, from: load("custom.json"))
let data = custom.upserts[0].data
check(custom.collection == "collection:food-trucks", "custom collection name")
check(data["name"] == .string("La Crêpe Mobile") && data["vegetarian"] == .bool(true) && data["priceFrom"] == .number(4.5), "custom data scalars")
check(data["extra"] == .null && data["cuisines"] == .array([.string("crepes")]), "custom data null and array")
check(data["nested"] == .object(["a": .array([.number(1), .object(["b": .string("c")])])]), "custom data nested")
let reencoded = try JSONDecoder().decode(CustomItem.self, from: JSONEncoder().encode(custom.upserts[0]))
check(reencoded.data == data, "custom data round trip")

let collections = try JSONDecoder().decode(CustomCollectionsFeed.self, from: load("collections.json"))
let definition = collections.upserts[0]
check(collections.collection == "collections" && definition.key == "food-trucks" && definition.name == "Food trucks", "collections: definition")
check(definition.jsonSchema["properties"] == .object([
    "name": .object(["type": .string("string"), "title": .string("Name"), "x-odeon-role": .string("title")]),
    "priceFrom": .object(["type": .string("number"), "title": .string("Price from"), "minimum": .number(0)]),
]), "collections: schema as JSON")
check(collections.tombstones.count == 1, "collections: tombstone")
check(try JSONDecoder().decode(CustomCollectionsFeed.self, from: JSONEncoder().encode(collections)) == collections, "collections: feed round trips")

let snap = try JSONDecoder().decode(LayoutSnapshot.self, from: load("snapshot.json"))
let blocks = snap.screens[0].blocks
check(blocks.map(\.id) == ["b1", "b4"], "skipped blocks: \(blocks.map(\.id))")
if case .schedule(let b1) = blocks[0] {
    check(b1.props.query.filter?.when == .unknown("soon"), "unknown when")
    check(b1.props.groupBy == .place, "groupBy")
    check(b1.variant == "list", "variant")
}
if case .schedule(let b4) = blocks[1] {
    check(b4.props.query.source == .unknown("exhibitors"), "unknown source")
}
check(snap.strings.count == 1 && snap.maintenance?.message == "", "strings and maintenance")
check(snap.event.timeZone == "Europe/Paris" && snap.event.enabledLocales == ["en", "fr"] && snap.event.dayStartsAt == "06:00", "event")
let blockJson = try JSONSerialization.jsonObject(with: JSONEncoder().encode(blocks[0])) as! [String: Any]
check(blockJson["type"] as? String == "schedule@1" && blockJson["variant"] as? String == "list", "block type and variant encoded")
check(snap.capsHash == Capabilities.capsHash, "capsHash")
check(snap.killSwitches == ["block:hero@1", "block:video@1"], "kill switches")
check(snap.app?.version == 4 && snap.app?.homeScreenId == "programme" && snap.app?.name == "Festival démo", "app")
check(snap.app?.navigation.tabs.map(\.icon) == [.calendar, .unknown("hologram")] && snap.app?.navigation.more.isEmpty == true, "app: tabs")
check(snap.app?.theme.colors.background == "#ffffff" && snap.app?.theme.colors.text == nil && snap.app?.theme.density == .comfortable && snap.app?.theme.fontDesign == .rounded, "app: theme")

// A web snapshot: site, navigation, theme and pages, with values this build doesn't know.
let site = try JSONDecoder().decode(LayoutSnapshot.self, from: load("site.json"))
check(site.screens.isEmpty && site.event.startsOn == "2027-07-09" && site.event.endsOn == "2027-07-11", "site: event dates")
check(site.site?.version == 2 && site.site?.title == "Festival démo" && site.site?.seo.description == "Trois jours de musique." && site.site?.seo.title == nil, "site: document")
check(site.site?.headerButton?.kind == .url && site.site?.headerButton?.label == "Billets", "site: header button")
check(site.site?.design.settings["columns"] == .number(3) && site.site?.design.settings["wideHeader"] == .bool(true), "site: design settings")
check(site.site?.redirects.first?.from == "/blog/*" && site.site?.detailPages?.participants != nil, "site: redirects and detail pages")
check(site.navigation?.header[0].label == "Plus" && site.navigation?.header[0].link == nil && site.navigation?.header[0].children[0].link.kind == .page, "site: sub-menu")
check(site.navigation?.header[1].link?.kind == .unknown("carrier-pigeon") && site.navigation?.footer.text == "Fait avec *openodeon*.", "site: unknown link kind and footer")
check(site.theme?.colors.primary == "#ff3d8b" && site.theme?.fonts.display == .unbounded && site.theme?.fonts.body == .unknown("comicSans"), "site: theme colors and fonts")
check(site.theme?.radius == .unknown("huge") && site.theme?.motion == .subtle, "site: theme radius and motion")
let page = site.pages![0]
check(page.slug == "accueil" && page.slugs["en"] == "home" && page.draft == true && page.noindex == nil, "site: page")
check(page.blocks.map(\.id) == ["hero", "section", "tickets", "empty-section"], "site: skipped blocks: \(page.blocks.map(\.id))")
if case .hero(let hero) = page.blocks[0] {
    check(hero.variant == "poster" && hero.props.shade == .unknown("pitch-black") && hero.props.link?.entity == .unknown("hologram"), "site: hero")
    check(hero.moments == [.before, .unknown("someday")], "site: moments")
} else {
    check(false, "site: first block is a hero")
}
if case .section(let section) = page.blocks[1] {
    check(section.props.background == .accent && section.children.map(\.id) == ["text", "img"], "site: section children")
    if case .image(let image) = section.children[1] {
        check(image.props.items[0].caption == "L'an dernier" && image.props.items[1].caption == nil, "site: image items")
    } else {
        check(false, "site: second child is an image")
    }
} else {
    check(false, "site: second block is a section")
}
if case .tickets(let tickets) = page.blocks[2] {
    check(tickets.props.items[0].price == 129.5 && tickets.props.items[0].availability == .unknown("waitlist"), "site: tickets")
} else {
    check(false, "site: third block is tickets")
}
if case .section(let empty) = page.blocks[3] {
    check(empty.children.isEmpty && empty.moments == nil, "site: empty section")
} else {
    check(false, "site: fourth block is a section")
}
let sectionJson = try JSONSerialization.jsonObject(with: JSONEncoder().encode(page.blocks[1])) as! [String: Any]
check(sectionJson["type"] as? String == "section@1" && (sectionJson["children"] as? [[String: Any]])?.last?["type"] as? String == "image@1" && sectionJson["moments"] == nil, "site: section encoded")
let heroJson = try JSONSerialization.jsonObject(with: JSONEncoder().encode(page.blocks[0])) as! [String: Any]
check((heroJson["moments"] as? [String]) == ["before", "someday"], "site: moments encoded")

// The schema's own web fixture: every fixture of every block decodes, none is skipped.
let fixtureData = try load("site-fixture.json")
let fixture = try JSONDecoder().decode(LayoutSnapshot.self, from: fixtureData)
let fixtureRaw = try JSONSerialization.jsonObject(with: fixtureData) as! [String: Any]
var fixtureTypes = Set<String>()
for (page, rawPage) in zip(fixture.pages ?? [], fixtureRaw["pages"] as! [[String: Any]]) {
    let rawBlocks = rawPage["blocks"] as! [[String: Any]]
    check(page.blocks.count == rawBlocks.count, "fixture: no block skipped on \(page.slug)")
    for (block, rawBlock) in zip(page.blocks, rawBlocks) {
        fixtureTypes.insert(block.type)
        if case .section(let section) = block {
            check(section.children.count == (rawBlock["children"] as? [Any])?.count ?? 0, "fixture: no child skipped in \(block.id)")
        }
        let decoded = try JSONDecoder().decode(Block.self, from: JSONEncoder().encode(block))
        check(decoded == block, "fixture: \(block.id) round trips")
    }
}
check(Set(Capabilities.blockTypes).isSubset(of: Set(fixtureTypes)) && fixtureTypes.count == 22, "fixture: every block type")
check(fixture.site?.title == "Festival démo", "fixture: site")

check((try? JSONDecoder().decode(SessionItem.self, from: Data(#"{"id":"x"}"#.utf8))) == nil, "missing required field fails")
check(WireProtocol.current == 1 && Capabilities.blockTypes.count == 20 && Capabilities.blockTypes.contains("schedule@1") && !Capabilities.blockTypes.contains("embed@1"), "protocol and capabilities")
check(SessionBilling(rawValue: "support") == .support && SessionBilling.known.count == 2, "enum helpers")

// The current server's output in the current protocol (written by apps/server/test/v1/decoders.test.ts).
let server = URL(fileURLWithPath: CommandLine.arguments[2])

// The app snapshot of a client that renders every app block: no block is skipped, children
// included, and every app block type is there.
let serverSnapData = try Data(contentsOf: server.appendingPathComponent("snapshot.json"))
let serverSnap = try JSONDecoder().decode(LayoutSnapshot.self, from: serverSnapData)
check(serverSnap.proto == WireProtocol.current && serverSnap.event.timeZone == "Europe/Paris" && serverSnap.event.dayStartsAt == "06:00", "server snapshot")
if case .schedule(let b) = serverSnap.screens[0].blocks[0] {
    check(b.variant == "list", "server block variant")
} else {
    check(false, "server: first block is a schedule")
}
func withChildren(_ blocks: [Block]) -> [Block] {
    blocks.flatMap { block -> [Block] in
        if case .section(let section) = block { return [block] + withChildren(section.children) }
        return [block]
    }
}
func rawCount(_ blocks: [[String: Any]]) -> Int {
    blocks.reduce(0) { $0 + 1 + rawCount(($1["children"] as? [[String: Any]]) ?? []) }
}
let serverRawScreens = (try JSONSerialization.jsonObject(with: serverSnapData) as! [String: Any])["screens"] as! [[String: Any]]
check(serverSnap.screens.count == serverRawScreens.count, "server snapshot: screens")
var serverTypes = Set<String>()
for (screen, rawScreen) in zip(serverSnap.screens, serverRawScreens) {
    let decoded = withChildren(screen.blocks)
    let raw = rawCount(rawScreen["blocks"] as! [[String: Any]])
    check(decoded.count == raw, "server snapshot: \(decoded.count) of \(raw) blocks decoded on \(screen.id)")
    serverTypes.formUnion(decoded.map(\.type))
}
check(serverTypes == Set(Capabilities.blockTypes), "server snapshot: every app block type: \(serverTypes.sorted())")

// Every feed the server serves, by its path under /v1/feeds: every upsert decodes into its item.
let feedsDir = server.appendingPathComponent("feeds")
typealias FeedRead = (proto: Int, collection: String, upserts: Int)
func feed<F: Decodable>(_ type: F.Type, _ read: @escaping (F) -> FeedRead) -> (Data) throws -> FeedRead {
    { read(try JSONDecoder().decode(F.self, from: $0)) }
}
let serverFeeds: [(path: String, collection: String, decode: (Data) throws -> FeedRead)] = [
    ("sessions", "sessions", feed(SessionsFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("participants", "participants", feed(ParticipantsFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("activities", "activities", feed(ActivitiesFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("activity-types", "activity-types", feed(ActivityTypesFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("places", "places", feed(PlacesFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("categories", "categories", feed(CategoriesFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("seasons", "seasons", feed(SeasonsFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("tags", "tags", feed(TagsFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("partners", "partners", feed(PartnersFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("articles", "articles", feed(ArticlesFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("faqs", "faqs", feed(FaqsFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("pages", "pages", feed(PagesFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("media", "media", feed(MediaFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("forms", "forms", feed(FormsFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("promos", "promos", feed(PromosFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("maps", "maps", feed(EventMapsFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("map-features", "map-features", feed(MapFeaturesFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("collections", "collections", feed(CustomCollectionsFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("ticket-types", "ticket-types", feed(TicketTypesFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
    ("collections/food-trucks", "collection:food-trucks", feed(CustomItemsFeed.self) { ($0.proto, $0.collection, $0.upserts.count) }),
]
let feedFiles = try FileManager.default.subpathsOfDirectory(atPath: feedsDir.path)
    .filter { $0.hasSuffix(".json") }
    .map { String($0.dropLast(".json".count)) }
check(Set(feedFiles) == Set(serverFeeds.map(\.path)), "server feeds: files \(feedFiles.sorted())")
for served in serverFeeds {
    do {
        let data = try Data(contentsOf: feedsDir.appendingPathComponent("\(served.path).json"))
        let raw = ((try JSONSerialization.jsonObject(with: data) as! [String: Any])["upserts"] as! [Any]).count
        let got = try served.decode(data)
        check(got.proto == WireProtocol.current && got.collection == served.collection, "server feed \(served.path): proto and collection")
        check(raw > 0 && got.upserts == raw, "server feed \(served.path): \(got.upserts) of \(raw) upserts decoded")
    } catch {
        check(false, "server feed \(served.path): \(error)")
    }
}
let serverFeed = try JSONDecoder().decode(SessionsFeed.self, from: Data(contentsOf: feedsDir.appendingPathComponent("sessions.json")))
check(serverFeed.upserts.count == 12 && serverFeed.tombstones.count == 1, "server feed")
check(serverFeed.upserts.contains { $0.startsAt == nil && $0.day == nil }, "server feed: a session without times")

if failures > 0 {
    print("swift verify: \(failures) failure(s)")
    exit(1)
}
print("swift verify: ok")
