import OpenodeonCore
import XCTest
@testable import Openodeon

/// `collection@1` and custom items: what a block's query resolves to, offline from the
/// store, what a card shows of an item, its screen, and search.
@MainActor
final class CollectionTests: XCTestCase {
    nonisolated static let at = "2027-07-01T10:00:00Z"
    static let trucksId = "e2000000-0000-4000-8000-000000000001"
    static let stallsId = "e2000000-0000-4000-8000-000000000002"
    static let placeId = "b2000000-0000-4000-8000-000000000001"
    static let stallId = "c2100000-0000-4000-8000-000000000001"

    static func item(_ id: String, _ collectionId: String, position: Int, _ data: [String: Any]) -> [String: Any] {
        ["id": id, "collectionId": collectionId, "position": position, "status": "published", "schemaVersion": 1, "updatedAt": at, "data": data]
    }

    static let definitions: [[String: Any]] = [
        ["id": trucksId, "key": "trucks", "name": "Trucks", "schemaVersion": 1, "updatedAt": at, "jsonSchema": [
            "type": "object",
            "properties": [
                "name": ["type": "string", "x-odeon-role": "title"],
                "tagline": ["type": "string", "x-odeon-role": "subtitle"],
                "photo": ["type": "string", "x-odeon-ref": "media", "x-odeon-role": "image"],
                "menu": ["type": "string", "x-odeon-role": "text"],
                "site": ["type": "string", "format": "uri", "x-odeon-role": "link"],
                "pitch": ["type": "string", "title": "Pitch", "x-odeon-ref": "place"],
                "neighbour": ["type": "string", "title": "Next to", "x-odeon-ref": "collection:stalls"],
                "vegetarian": ["type": "boolean", "title": "Vegetarian"],
                "price": ["type": "number", "title": "Price from"],
                "opens": ["type": "string", "title": "Opens", "format": "date-time"],
            ],
            "x-odeon-order": ["name", "tagline", "photo", "menu", "site", "pitch", "neighbour", "vegetarian", "price", "opens"],
        ]],
        ["id": stallsId, "key": "stalls", "name": "Stalls", "schemaVersion": 1, "updatedAt": at, "jsonSchema": [
            "type": "object", "properties": ["label": ["type": "string", "x-odeon-role": "title"]],
        ]],
    ]

    static let trucks: [[String: Any]] = [
        item("c2000000-0000-4000-8000-000000000002", trucksId, position: 2, ["name": "Burger Bus", "vegetarian": false, "pitch": "b2000000-0000-4000-8000-00000000dead"]),
        item("c2000000-0000-4000-8000-000000000001", trucksId, position: 1, [
            "name": "La Crêpe Mobile", "tagline": "Since 1998", "photo": "3ed1a000-0000-4000-8000-000000000001",
            "menu": "Sweet and savoury crêpes.\n\nGluten-free on request.", "site": "https://www.crepe.example/menu",
            "pitch": placeId, "neighbour": stallId, "vegetarian": true, "price": 4.5, "opens": "2027-07-09T16:00:00Z",
        ]),
        // Nothing a card could show.
        item("c2000000-0000-4000-8000-000000000003", trucksId, position: 3, ["price": 3]),
    ]

    static func store(definitions: Bool = true) throws -> ContentStore {
        let store = try Fixtures.store()
        try MapTests.put(store.store, "places", [MapTests.item(["id": placeId, "kind": "poi", "name": "Food court", "position": 0])])
        try MapTests.put(store.store, "collection:trucks", trucks)
        try MapTests.put(store.store, "collection:stalls", [item(stallId, stallsId, position: 0, ["label": "Lemonade"])])
        try MapTests.put(store.store, "media", [MapTests.item(["id": "3ed1a000-0000-4000-8000-000000000001", "fileId": "f", "contentType": "image/jpeg", "size": 1])])
        if definitions { try MapTests.put(store.store, "collections", Self.definitions) }
        return store
    }

    static func snapshot(_ query: DataQuery, variant: String? = nil) throws -> LayoutSnapshot {
        var snapshot = try JSONDecoder().decode(LayoutSnapshot.self, from: Fixtures.bundle.snapshot(locale: "en"))
        snapshot.screens = [Screen(id: "x", title: "x", blocks: [.collection(CollectionBlock(id: "c", variant: variant, props: CollectionProps(heading: "Food", query: query)))])]
        return snapshot
    }

    static let query = DataQuery(source: .custom, collection: "trucks", sort: .position)

    // MARK: Resolution

    func testTheQueryResolvesToCardsPresentedWithTheCollectionsSchema() throws {
        let store = try Self.store()
        let content = Resolver.resolve(snapshot: try Self.snapshot(Self.query), store: store.store, locale: "en", now: Fixtures.beforeFestival)
        let cards = content.collectionItems("c")
        XCTAssertEqual(cards.map(\.presentation.title), ["La Crêpe Mobile", "Burger Bus"], "by position; an item with nothing to show is left out")
        let crepe = cards[0].presentation
        XCTAssertEqual(crepe.subtitle, "Since 1998")
        XCTAssertEqual(crepe.imageId, "3ed1a000-0000-4000-8000-000000000001")
        XCTAssertEqual(crepe.link, "https://www.crepe.example/menu")
        XCTAssertEqual(crepe.fields.map(\.name), ["pitch", "neighbour", "vegetarian", "price", "opens"])
        XCTAssertEqual(crepe.fields[3].value, .single(value: .number(value: 4.5)), "a number stays a number")
        XCTAssertEqual(crepe.fields[2].value, .single(value: .boolean(value: true)))
        // Refs are named from their feeds: a place, and an item of another collection by its title.
        XCTAssertEqual(cards[0].refName(target: "place", id: Self.placeId), "Food court")
        XCTAssertEqual(cards[0].refName(target: "collection:stalls", id: Self.stallId), "Lemonade")
        XCTAssertEqual(cards[1].refNames, [:], "a place the app does not have has no name")
        XCTAssertTrue(content.media.keys.contains("3ed1a000-0000-4000-8000-000000000001"), "the picture is resolved with the media")
        XCTAssertTrue(BlockRegistry.hasContent(.collection(CollectionBlock(id: "c", props: CollectionProps(query: Self.query))),
                                               content: content, moment: MomentState(moment: .before), now: Fixtures.beforeFestival))
    }

    func testTheQuerysFilterAndLimitApply() throws {
        let store = try Self.store()
        let vegetarian = DataQuery(source: .custom, collection: "trucks", filter: DataQueryFilter(data: ["vegetarian": .bool(true)]), sort: .position)
        let content = Resolver.resolve(snapshot: try Self.snapshot(vegetarian), store: store.store, locale: "en", now: Fixtures.beforeFestival)
        XCTAssertEqual(content.collectionItems("c").map(\.id), ["c2000000-0000-4000-8000-000000000001"])
        let one = DataQuery(source: .custom, collection: "trucks", sort: .position, limit: 1)
        let limited = Resolver.resolve(snapshot: try Self.snapshot(one), store: store.store, locale: "en", now: Fixtures.beforeFestival)
        XCTAssertEqual(limited.collectionItems("c").count, 1)
    }

    func testAMissingCollectionHidesTheBlock() throws {
        let block = Block.collection(CollectionBlock(id: "c", props: CollectionProps(heading: "Food", query: Self.query)))
        let moment = MomentState(moment: .before)
        // No definition: the app does not have the collection.
        let undefined = Resolver.resolve(snapshot: try Self.snapshot(Self.query), store: try Self.store(definitions: false).store, locale: "en", now: Fixtures.beforeFestival)
        XCTAssertEqual(undefined.collectionItems("c"), [])
        XCTAssertFalse(BlockRegistry.hasContent(block, content: undefined, moment: moment, now: Fixtures.beforeFestival))
        // A collection with no items, and a query of another source.
        for q in [DataQuery(source: .custom, collection: "nothing"), DataQuery(source: .places)] {
            let content = Resolver.resolve(snapshot: try Self.snapshot(q), store: try Self.store().store, locale: "en", now: Fixtures.beforeFestival)
            XCTAssertEqual(content.collectionItems("c"), [], "\(q)")
        }
        XCTAssertFalse(BlockRegistry.hasContent(block, content: .empty, moment: moment, now: Fixtures.beforeFestival))
    }

    func testTheBlockRendersInBothVariants() throws {
        for variant in [nil, "grid", "list", "unknown"] {
            XCTAssertNotNil(BlockRegistry.app.render(.collection(CollectionBlock(id: "c", variant: variant, props: CollectionProps(query: Self.query)))))
        }
        XCTAssertTrue(ClientInfo.rendered.contains("collection@1"))
    }

    // MARK: A card

    static let paris = TimeZone(identifier: "Europe/Paris")!

    func card() throws -> CollectionCard {
        let content = Resolver.resolve(snapshot: try Self.snapshot(Self.query), store: try Self.store().store, locale: "en", now: Fixtures.beforeFestival)
        return try XCTUnwrap(content.collectionItems("c").first)
    }

    func testACardShowsItsFirstFieldsWithTrueBooleansAsBadges() throws {
        let card = try card()
        XCTAssertEqual(CollectionFormat.flags(card), ["Vegetarian"])
        let lines = CollectionFormat.lines(card, limit: 3, timeZone: Self.paris, locale: Locale(identifier: "en_GB"))
        XCTAssertEqual(lines, [
            .init(name: "pitch", label: "Pitch", value: "Food court"),
            .init(name: "neighbour", label: "Next to", value: "Lemonade"),
            .init(name: "price", label: "Price from", value: "4.5"),
        ], "the boolean is a badge, not a line")
        XCTAssertEqual(CollectionFormat.lines(card, limit: 1, timeZone: Self.paris, locale: Locale(identifier: "en_GB")).map(\.name), ["pitch"])
        // A ref the app has no name for is left out, and the next field takes its place.
        var unnamed = card
        unnamed.refNames = [:]
        XCTAssertEqual(CollectionFormat.lines(unnamed, limit: 2, timeZone: Self.paris, locale: Locale(identifier: "en_GB")).map(\.name), ["price", "opens"])
        XCTAssertEqual(CollectionFormat.excerpt(try XCTUnwrap(card.presentation.text)), "Sweet and savoury crêpes. Gluten-free on request.")
        let link = try XCTUnwrap(CollectionFormat.link(card.presentation.link))
        XCTAssertEqual(link.title, "crepe.example")
        XCTAssertEqual(link.destination, .browser(URL(string: "https://www.crepe.example/menu")!))
        XCTAssertNil(CollectionFormat.link("mailto:a@b.example"), "only web addresses")
    }

    func testValuesAreFormattedInTheLocaleAndTheEventsTimeZone() {
        let card = CollectionCard(id: "x", presentation: CollectionItemPresentation(title: "x", subtitle: nil, imageId: nil, text: nil, link: nil, fields: []))
        let de = Locale(identifier: "de_DE"), en = Locale(identifier: "en_US")
        func f(_ v: CollectionScalarValue, _ locale: Locale, _ tz: TimeZone = Self.paris) -> String? {
            CollectionFormat.value(.single(value: v), card: card, timeZone: tz, locale: locale)
        }
        XCTAssertEqual(f(.number(value: 4.5), de), "4,5")
        XCTAssertEqual(f(.integer(value: 12000), en), "12,000")
        XCTAssertEqual(f(.date(value: "2027-07-09"), en), "July 9, 2027", "a calendar date, in no time zone")
        XCTAssertEqual(f(.date(value: "2027-07-09"), en, TimeZone(identifier: "Pacific/Kiritimati")!), "July 9, 2027")
        // 16:00Z is 18:00 in Paris.
        XCTAssertTrue(f(.dateTime(value: "2027-07-09T16:00:00Z"), de)!.contains("18:00"))
        XCTAssertEqual(f(.url(value: "https://www.example.org/a/b"), en), "example.org/a/b")
        XCTAssertEqual(f(.enumValue(value: "crepes"), en), "crepes")
        XCTAssertNil(f(.ref(target: "place", id: "nope"), en))
        XCTAssertNil(f(.boolean(value: true), en))
        let list = CollectionFieldValue.multiple(items: [.enumValue(value: "burgers"), .ref(target: "place", id: "nope"), .enumValue(value: "vegan")])
        XCTAssertEqual(CollectionFormat.value(list, card: card, timeZone: Self.paris, locale: en), "burgers, vegan", "a list as the locale lists things, unnamed refs left out")
    }

    // MARK: An item's screen

    static let crepeId = "c2000000-0000-4000-8000-000000000001"

    func testAnItemIsReadWithItsCollectionsDefinition() throws {
        let store = try Self.store()
        let item = try XCTUnwrap(DetailData.collectionItem(key: "trucks", id: Self.crepeId, store: store.store, locale: "en"))
        XCTAssertEqual(item.card.key, "trucks")
        XCTAssertEqual(item.card.collectionName, "Trucks")
        XCTAssertEqual(item.card.title, "La Crêpe Mobile")
        XCTAssertEqual(item.card.route, .collectionItem("trucks", Self.crepeId))
        XCTAssertEqual(Set(item.media.keys), ["3ed1a000-0000-4000-8000-000000000001"], "its picture")
        XCTAssertEqual(item.card.refName(target: "place", id: Self.placeId), "Food court")
        // Not in the feed, in another collection's feed, or without the collection's definition.
        XCTAssertNil(DetailData.collectionItem(key: "trucks", id: "c2000000-0000-4000-8000-0000000000ff", store: store.store, locale: "en"))
        XCTAssertNil(DetailData.collectionItem(key: "stalls", id: Self.crepeId, store: store.store, locale: "en"))
        XCTAssertNil(DetailData.collectionItem(key: "trucks", id: Self.crepeId, store: try Self.store(definitions: false).store, locale: "en"))
    }

    func testAnItemWithoutATitleIsTitledWithItsCollectionsName() {
        let card = CollectionCard(id: "x", presentation: CollectionItemPresentation(title: "", subtitle: nil, imageId: nil, text: nil, link: nil, fields: []),
                                  key: "trucks", collectionName: "Trucks")
        XCTAssertEqual(card.title, "Trucks")
        var unknown = card
        unknown.key = ""
        XCTAssertNil(unknown.route, "no definition, no screen")
    }

    func testRefsOpenTheScreensOfTheItemsTheAppHas() throws {
        let card = try card()
        XCTAssertEqual(card.route(target: "place", id: Self.placeId), .place(Self.placeId))
        XCTAssertEqual(card.route(target: "collection:stalls", id: Self.stallId), .collectionItem("stalls", Self.stallId))
        XCTAssertNil(card.route(target: "place", id: "b2000000-0000-4000-8000-00000000dead"), "an item the app does not have")
        var named = card
        named.refNames = ["participant/p1": "Ada", "session/s1": "Opening", "media/m1": "x"]
        XCTAssertEqual(named.route(target: "participant", id: "p1"), .participant("p1"))
        XCTAssertEqual(named.route(target: "session", id: "s1"), .session("s1"))
        XCTAssertNil(named.route(target: "media", id: "m1"), "a picture has no screen")
    }

    func testTheScreenListsEveryFieldInTheSchemasOrder() throws {
        let card = try card()
        let rows = CollectionFormat.rows(card, timeZone: Self.paris, locale: Locale(identifier: "en_GB"))
        XCTAssertEqual(rows.map(\.name), ["pitch", "neighbour", "price", "opens"], "every field but the boolean, which is a badge")
        XCTAssertEqual(rows[0], .init(name: "pitch", label: "Pitch", values: [.init(text: "Food court", destination: .route(.place(Self.placeId)))]))
        XCTAssertEqual(rows[1].values, [.init(text: "Lemonade", destination: .route(.collectionItem("stalls", Self.stallId)))])
        XCTAssertEqual(rows[2].values, [.init(text: "4.5")])
        XCTAssertTrue(rows[3].values[0].text.contains("18:00"), "in the edition's time zone: \(rows[3].values[0].text)")
        XCTAssertEqual(CollectionFormat.paragraphs(try XCTUnwrap(card.presentation.text)), ["Sweet and savoury crêpes.", "Gluten-free on request."])
    }

    func testLinksListsAndPicturesOnTheScreen() {
        func field(_ name: String, _ value: CollectionFieldValue) -> CollectionField { CollectionField(name: name, label: name.capitalized, value: value) }
        let card = CollectionCard(id: "x", presentation: CollectionItemPresentation(title: "x", subtitle: nil, imageId: nil, text: nil, link: nil, fields: [
            field("site", .single(value: .url(value: "https://www.example.org/menu"))),
            field("cuisines", .multiple(items: [.enumValue(value: "burgers"), .enumValue(value: "vegan")])),
            field("photos", .multiple(items: [.ref(target: "media", id: "m1"), .ref(target: "media", id: "m2")])),
            field("hosts", .multiple(items: [.ref(target: "place", id: "a"), .ref(target: "place", id: "gone"), .ref(target: "place", id: "b")])),
            field("nobody", .single(value: .ref(target: "participant", id: "gone"))),
            field("open", .single(value: .boolean(value: false))),
        ]), refNames: ["place/a": "Stage A", "place/b": "Stage B"], key: "k", collectionName: "K")
        let rows = CollectionFormat.rows(card, timeZone: Self.paris, locale: Locale(identifier: "en_US"))
        XCTAssertEqual(rows.map(\.name), ["site", "cuisines", "photos", "hosts"], "a ref to nothing the app has and a false boolean say nothing")
        XCTAssertEqual(rows[0].values, [.init(text: "example.org/menu", destination: .browser(URL(string: "https://www.example.org/menu")!))])
        XCTAssertEqual(rows[1].values, [.init(text: "burgers, vegan")], "a list without links is one value")
        XCTAssertEqual(rows[2].pictures, ["m1", "m2"])
        XCTAssertEqual(rows[3].values.map(\.text), ["Stage A", "Stage B"], "a value per link")
    }

    // MARK: Search

    func testSearchGroupsCustomHitsPerCollectionAfterTheBuiltInKinds() throws {
        let store = try Self.store()
        try MapTests.put(store.store, "places", [MapTests.item(["id": "b2000000-0000-4000-8000-000000000002", "kind": "stage", "name": "Lantern stage", "position": 1])], cursor: "2")
        let results = SearchView.search("l", store: store.store, locale: "en")
        XCTAssertEqual(results.groups.map(\.id), ["places", "collection:stalls", "collection:trucks"], "custom collections after the kinds, by name")
        XCTAssertEqual(results.groups.map(\.title), [nil, "Stalls", "Trucks"])
        guard case .custom(let crepe) = results.groups[2].hits.first else { return XCTFail("a custom hit") }
        XCTAssertEqual(crepe.title, "La Crêpe Mobile")
        XCTAssertEqual(crepe.presentation.subtitle, "Since 1998")
        XCTAssertEqual(crepe.route, .collectionItem("trucks", Self.crepeId))
        XCTAssertEqual(results.media.keys.sorted(), ["3ed1a000-0000-4000-8000-000000000001"], "its picture")
        // Without the collections' definitions the app does not show their items.
        XCTAssertEqual(SearchView.search("l", store: try Self.store(definitions: false).store, locale: "en").groups.map(\.id), [])
    }
}
