import CoreLocation
import CryptoKit
import OpenodeonCore
import SwiftUI
import XCTest
@testable import Openodeon

/// The map: what the sheet lists and how it narrows it, map links, the content a map
/// view reads, and the offline files with their download policy.
@MainActor
final class MapTests: XCTestCase {
    override func tearDown() {
        StubProtocol.handler = nil
        super.tearDown()
    }

    // MARK: A map in a store

    nonisolated static let at = "2027-07-01T10:00:00Z"
    nonisolated static let style = Data(#"{"version":8,"sources":{"basemap":{"type":"vector","url":"pmtiles://odeon://map-tiles/org/t.pmtiles"},"plan":{"type":"image","url":"odeon://media/org/img/sig/w2048.webp","coordinates":[[0,1],[1,1],[1,0],[0,0]]}},"layers":[],"sprite":"odeon://map/sprite/sprite","glyphs":"odeon://map/glyphs/{fontstack}/{range}.pbf"}"#.utf8)
    nonisolated static var styleName: String { SHA256.hash(data: style).map { String(format: "%02x", $0) }.joined() }

    nonisolated static func item(_ fields: [String: Any]) -> [String: Any] {
        fields.merging(["status": "published", "schemaVersion": 1, "updatedAt": at]) { a, _ in a }
    }

    nonisolated(unsafe) static let map = item([
        "id": "a1000000-0000-4000-8000-000000000001", "name": "Ground", "position": 0, "basemap": "streets",
        "bounds": ["west": 4.82, "south": 45.75, "east": 4.84, "north": 45.77],
        "center": ["latitude": 45.76, "longitude": 4.83], "zoom": 16, "bearing": 10, "pitch": 30,
        "tiles": ["state": "ready", "name": "t", "attribution": "© OpenStreetMap"],
        "styles": ["app": styleName, "web": "w"],
    ])

    nonisolated(unsafe) static let features: [[String: Any]] = [
        item(["id": "f1000000-0000-4000-8000-000000000001", "mapId": map["id"]!, "position": 2,
              "geometry": ["type": "Polygon", "coordinates": [[[4.831, 45.761], [4.832, 45.761], [4.832, 45.762], [4.831, 45.761]]]],
              "target": ["entity": "place", "id": "b1000000-0000-4000-8000-000000000001"]]),
        item(["id": "f1000000-0000-4000-8000-000000000002", "mapId": map["id"]!, "position": 0, "name": "River walk",
              "geometry": ["type": "LineString", "coordinates": [[4.83, 45.76], [4.835, 45.765]]]]),
        item(["id": "f1000000-0000-4000-8000-000000000003", "mapId": map["id"]!, "position": 1,
              "geometry": ["type": "Point", "coordinates": [4.833, 45.763]],
              "target": ["entity": "collection:trucks", "id": "c1000000-0000-4000-8000-000000000001"]]),
    ]

    nonisolated(unsafe) static let places: [[String: Any]] = [
        item(["id": "b1000000-0000-4000-8000-000000000001", "kind": "stage", "name": "Main stage", "position": 0,
              "latitude": 45.7615, "longitude": 4.8315, "tagIds": ["d1000000-0000-4000-8000-000000000001"],
              "description": "Facing the river."]),
        item(["id": "b1000000-0000-4000-8000-000000000002", "kind": "poi", "name": "Bar", "position": 1,
              "latitude": 45.764, "longitude": 4.834, "tagIds": ["d1000000-0000-4000-8000-000000000002", "d1000000-0000-4000-8000-000000000003"]]),
        item(["id": "b1000000-0000-4000-8000-000000000003", "kind": "room", "name": "Nowhere", "position": 2]),
    ]

    nonisolated(unsafe) static let tags: [[String: Any]] = [
        item(["id": "d1000000-0000-4000-8000-000000000001", "kind": "area", "name": "North", "position": 0]),
        item(["id": "d1000000-0000-4000-8000-000000000002", "kind": "area", "name": "South", "position": 1]),
        item(["id": "d1000000-0000-4000-8000-000000000003", "kind": "service", "name": "Drinks", "position": 2]),
    ]

    nonisolated(unsafe) static let trucks: [[String: Any]] = [
        item(["id": "c1000000-0000-4000-8000-000000000001", "collectionId": "e1000000-0000-4000-8000-000000000001", "position": 0,
              "data": ["name": "Crêpes", "menu": "Sweet and savoury crêpes, made to order.", "price": 4]]),
    ]

    /// The trucks' definition: a name, a menu as its text and a price as a field.
    nonisolated(unsafe) static let collections: [[String: Any]] = [
        ["id": "e1000000-0000-4000-8000-000000000001", "key": "trucks", "name": "Trucks", "schemaVersion": 1, "updatedAt": at,
         "jsonSchema": ["type": "object", "properties": [
             "name": ["type": "string", "x-odeon-role": "title"],
             "menu": ["type": "string", "title": "Menu", "x-odeon-role": "text"],
             "price": ["type": "number", "title": "Price"],
         ]]],
    ]

    /// Applies a page of `items` for the stored snapshot's edition, storing the bundle's snapshot
    /// first when there is none (a page for no stored snapshot is ignored).
    static func put(_ store: Store, _ collection: String, _ items: [[String: Any]], cursor: String = "1") throws {
        if try store.snapshotName(locale: "en") == nil {
            let snapshot = try Fixtures.bundle.snapshot(locale: "en")
            _ = try store.putSnapshot(locale: "en", name: ContentStore.sha256(snapshot), data: snapshot)
        }
        let since = try store.since(locale: "en", collection: collection)
        _ = try store.applyFeed(locale: "en", edition: try store.edition(locale: "en"), since: since,
                                page: Fixtures.feed(collection, cursor: cursor, upserts: items, full: since == nil))
    }

    static func mapStore(withMap: Bool = true, definitions: Bool = true) throws -> ContentStore {
        let store = try Fixtures.store()
        if withMap {
            try put(store.store, "maps", [map])
            try put(store.store, "map-features", features)
        }
        try put(store.store, "places", places)
        try put(store.store, "tags", tags)
        try put(store.store, "collection:trucks", trucks)
        if definitions { try put(store.store, "collections", collections) }
        return store
    }

    static let locations = MapStyleLocations(assets: "file:///app/assets/", apiBase: "https://odeon.test", files: "file:///files/")

    func testTheContentOfAMapIsItsFeaturesAndWhatTheyStandFor() throws {
        let store = try Self.mapStore()
        let c = MapContent.load(store: store.store, locale: "en", mapId: nil, places: nil, themeColors: "{}", at: Self.locations)
        XCTAssertEqual(c.mapId, Self.map["id"] as? String)
        XCTAssertEqual(c.name, "Ground")
        XCTAssertEqual(c.camera, MapCamera(latitude: 45.76, longitude: 4.83, zoom: 16, bearing: 10, pitch: 30))
        XCTAssertEqual(c.maxBounds, MapLngLatBounds(west: 4.82, south: 45.75, east: 4.84, north: 45.77))
        XCTAssertNil(c.style, "the style is not stored yet")
        XCTAssertEqual(c.missingStyle, Self.styleName)
        XCTAssertEqual(c.attribution, "© OpenStreetMap")
        // Drawn: the area, the path, the truck and the bar (a place with coordinates and no feature).
        XCTAssertEqual(c.items.count, 4)
        // Listed by position, then name: the path (0), the bar (its place's position, 1), the truck
        // (1), the stage (2).
        XCTAssertEqual(c.entries.map(\.name), ["River walk", "Bar", "Crêpes", "Main stage"])
        XCTAssertEqual(c.entries[3].place?.id, "b1000000-0000-4000-8000-000000000001")
        let truck = try XCTUnwrap(c.entries[2].item)
        XCTAssertEqual(truck.id, "c1000000-0000-4000-8000-000000000001")
        XCTAssertEqual(c.entries[3].route, .place("b1000000-0000-4000-8000-000000000001"))
        XCTAssertEqual(c.entries[2].route, .collectionItem("trucks", "c1000000-0000-4000-8000-000000000001"), "a custom item opens its screen")
        XCTAssertNil(c.entries[0].route, "scenery has no screen")
        XCTAssertEqual(c.feature(targeting: "place", id: "b1000000-0000-4000-8000-000000000001")?.id, "f1000000-0000-4000-8000-000000000001")
        XCTAssertEqual(c.feature(targeting: "place", id: "b1000000-0000-4000-8000-000000000002")?.id, "place:b1000000-0000-4000-8000-000000000002")
        // The sheet shows the item as its collection's schema presents it.
        XCTAssertEqual(truck.presentation.title, "Crêpes")
        XCTAssertEqual(truck.presentation.text, "Sweet and savoury crêpes, made to order.")
        XCTAssertEqual(truck.presentation.fields, [CollectionField(name: "price", label: "Price", value: .single(value: .number(value: 4)))])

        try store.store.putMapStyle(name: Self.styleName, data: Self.style)
        let stored = MapContent.load(store: store.store, locale: "en", mapId: nil, places: nil, themeColors: "{}", at: Self.locations)
        XCTAssertFalse(stored.offline, "drawn from the API until every file is there")
        XCTAssertTrue(stored.style!.contains("pmtiles://https://odeon.test/v1/map-tiles/org/t.pmtiles"))
        XCTAssertTrue(stored.style!.contains("file:///app/assets/sprite/sprite"))
    }

    func testAnItemWhoseCollectionIsNotStoredIsNamedByItsName() throws {
        let store = try Self.mapStore(definitions: false)
        let c = MapContent.load(store: store.store, locale: "en", mapId: nil, places: nil, themeColors: "{}", at: Self.locations)
        let truck = try XCTUnwrap(c.entries.first { $0.item != nil }?.item)
        XCTAssertEqual(truck.presentation.title, "Crêpes")
        XCTAssertNil(truck.presentation.text, "no schema, no roles")
        XCTAssertEqual(truck.presentation.fields, [], "no schema, no fields")
        XCTAssertNil(c.entries.first { $0.item != nil }?.route, "without its collection's definition an item has no screen")
    }

    func testPlacesWithoutAMapDrawOnTheThemesBackground() throws {
        let store = try Self.mapStore(withMap: false)
        let block = try JSONSerialization.data(withJSONObject: [Self.places[1]])
        let c = MapContent.load(store: store.store, locale: "en", mapId: nil, places: String(decoding: block, as: UTF8.self),
                                themeColors: ##"{"background":"#102030"}"##, at: Self.locations)
        XCTAssertNil(c.mapId)
        XCTAssertNil(c.camera, "framed to fit")
        XCTAssertNil(c.attribution)
        XCTAssertEqual(c.entries.map(\.name), ["Bar"], "only the block's places")
        let style = try XCTUnwrap(c.style)
        XCTAssertTrue(style.contains("#102030"))
        XCTAssertTrue(style.contains("file:///app/assets/glyphs/{fontstack}/{range}.pbf"))
        XCTAssertEqual(MapContent.extent(c.items), MapLngLatBounds(west: 4.834, south: 45.764, east: 4.834, north: 45.764))
        // It opens on the block's places, padded, as the website does.
        let opening = try XCTUnwrap(c.opening)
        XCTAssertEqual(opening.bounds, MapLngLatBounds(west: 4.834, south: 45.764, east: 4.834, north: 45.764))
        XCTAssertEqual(opening.padding, 40)
        XCTAssertEqual(opening.maxZoom, 17)
    }

    func testTheOpeningBoxIsCutToTheCamerasLimit() {
        let ground = MapLngLatBounds(west: -2.6136, south: 39.2726, east: -2.6032, north: 39.2794)
        // The grounds' features and a square in town, south of the bounds.
        let features = MapLngLatBounds(west: -2.6120, south: 39.2641, east: -2.6038, north: 39.2790)
        XCTAssertEqual(mapOpeningBox(features, limit: ground),
                       MapLngLatBounds(west: -2.6120, south: 39.2726, east: -2.6038, north: 39.2790))
        let inside = MapLngLatBounds(west: -2.61, south: 39.273, east: -2.605, north: 39.278)
        XCTAssertEqual(mapOpeningBox(inside, limit: ground), inside)
        XCTAssertEqual(mapOpeningBox(inside, limit: nil), inside)
        let town = MapLngLatBounds(west: -2.604, south: 39.26, east: -2.603, north: 39.265)
        XCTAssertEqual(mapOpeningBox(town, limit: ground), ground)
    }

    func testTheMapsInsetIsFiniteNotNegativeAndLeavesSomeMap() {
        let size = CGSize(width: 402, height: 874)
        XCTAssertEqual(mapContentInset(EdgeInsets(top: 106, leading: 0, bottom: 171.4, trailing: 0), size: size),
                       UIEdgeInsets(top: 106, left: 0, bottom: 171, right: 0))
        XCTAssertEqual(mapContentInset(EdgeInsets(top: .nan, leading: -4, bottom: .infinity, trailing: 0), size: size),
                       UIEdgeInsets(top: 0, left: 0, bottom: 0, right: 0))
        let tall = mapContentInset(EdgeInsets(top: 300, leading: 0, bottom: 900, trailing: 0), size: size)
        XCTAssertLessThanOrEqual(tall.top + tall.bottom, 874 * 0.75)
        XCTAssertGreaterThan(tall.bottom, tall.top)
        XCTAssertEqual(mapContentInset(EdgeInsets(top: 300, leading: 0, bottom: 900, trailing: 0), size: .zero),
                       UIEdgeInsets(top: 300, left: 0, bottom: 900, right: 0))
    }

    func testAGestureMayBringAnOutsideCentreBackTowardsTheBounds() {
        let ground = MapLngLatBounds(west: -2.6136, south: 39.2726, east: -2.6032, north: 39.2794)
        XCTAssertEqual(mapDistanceOutside(CLLocationCoordinate2D(latitude: 39.275, longitude: -2.61), ground), 0)
        let far = mapDistanceOutside(CLLocationCoordinate2D(latitude: 39.2641, longitude: -2.6038), ground)
        let nearer = mapDistanceOutside(CLLocationCoordinate2D(latitude: 39.27, longitude: -2.6038), ground)
        XCTAssertGreaterThan(far, nearer)
        XCTAssertEqual(nearer, 39.2726 - 39.27, accuracy: 1e-9)
    }

    // MARK: The sheet

    func testChipsOfferTheKindMostEntriesAreTaggedWith() throws {
        let store = try Self.mapStore()
        let c = MapContent.load(store: store.store, locale: "en", mapId: nil, places: nil, themeColors: "{}", at: Self.locations)
        let tags = Dictionary(uniqueKeysWithValues: try Self.tags.map { t -> (String, TagUpsert) in
            let tag = try JSONDecoder().decode(TagUpsert.self, from: JSONSerialization.data(withJSONObject: t))
            return (tag.id, tag)
        })
        let order = Self.tags.map { $0["id"] as! String }
        let kind = MapBrowse.chipKind(c.entries, tags: tags, tagOrder: order)
        XCTAssertEqual(kind, "area", "both places are tagged with an area; one with a service")
        let chips = MapBrowse.chips(c.entries, kind: kind, tags: tags, tagOrder: order)
        XCTAssertEqual(chips.map(\.name), ["North", "South"])
        XCTAssertEqual(MapBrowse.filter(c.entries, tagId: chips[1].id, matches: nil).map(\.name), ["Bar"])
        XCTAssertEqual(MapBrowse.filter(c.entries, tagId: nil, matches: nil).count, 4, "All")
        XCTAssertEqual(MapBrowse.subtitle(c.entries[1], kind: kind, tags: tags), "South")
        XCTAssertEqual(MapBrowse.subtitle(c.entries[1], kind: "service", tags: tags), "Drinks")
        XCTAssertNil(MapBrowse.subtitle(c.entries[0], kind: kind, tags: tags), "scenery")
        XCTAssertNil(MapBrowse.chipKind([], tags: tags, tagOrder: order))
    }

    func testSearchIsTheStoresRestrictedToTheMap() throws {
        let store = try Self.mapStore()
        let c = MapContent.load(store: store.store, locale: "en", mapId: nil, places: nil, themeColors: "{}", at: Self.locations)
        func found(_ text: String) -> [String] {
            let m = MapBrowse.matches(MapBrowse.search(text, store: store.store, locale: "en"), entries: c.entries)
            return MapBrowse.filter(c.entries, tagId: nil, matches: m).map(\.name)
        }
        XCTAssertEqual(found("river"), ["River walk", "Main stage"], "scenery by its own name; a place by its description")
        XCTAssertEqual(found("main"), ["Main stage"])
        XCTAssertEqual(found("nowhere"), [], "a place not on the map is not listed")
        XCTAssertEqual(found("   "), [])
        XCTAssertEqual(MapBrowse.filter(c.entries, tagId: "d1000000-0000-4000-8000-000000000001", matches: ["f1000000-0000-4000-8000-000000000002"]), [])
    }

    // MARK: Links

    func testMapLinksOpenAMapOnAFeature() {
        let scheme = "openodeon"
        func parse(_ s: String) -> AppLink? { AppLink.parse(url: URL(string: s)!, scheme: scheme) }
        XCTAssertEqual(parse("openodeon://map"), .map(nil, feature: nil))
        XCTAssertEqual(parse("openodeon://map/a1000000-0000-4000-8000-000000000001"), .map("a1000000-0000-4000-8000-000000000001", feature: nil))
        XCTAssertEqual(parse("openodeon://map/a1?feature=f1"), .map("a1", feature: "f1"))
        XCTAssertEqual(parse("openodeon://map?feature=place:b1"), .map(nil, feature: "place:b1"))
        XCTAssertNil(parse("openodeon://map/a1/b2"))
        XCTAssertNil(parse("openodeon://map?feature=a%20b"))
        XCTAssertNil(parse("other://map"))
        let url = MapLink.url(scheme: scheme, web: nil, mapId: "a1", feature: "place:b1")
        XCTAssertEqual(url?.absoluteString, "openodeon://map/a1?feature=place%3Ab1")
        XCTAssertEqual(url.flatMap { AppLink.parse(url: $0, scheme: scheme) }, .map("a1", feature: "place:b1"))
        XCTAssertEqual(MapLink.url(scheme: scheme, web: nil, mapId: nil, feature: nil)?.absoluteString, "openodeon://map")
        XCTAssertNil(MapLink.url(scheme: nil, web: nil, mapId: "a1", feature: nil))
    }

    func testALinkPushesTheMapScreen() async throws {
        let model = try Fixtures.model(try Fixtures.store())
        await model.start()
        await model.open(.map("a1", feature: "f1"))
        XCTAssertEqual(model.router.path(for: model.router.selectedTab).last, .map("a1", "f1"))
    }

    func testTheAppRendersTheMapBlock() {
        XCTAssertTrue(ClientInfo.rendered.contains("map@1"))
    }

    // MARK: Offline files

    /// A server for the map's files: the style, and two files served in byte ranges. `failAt`
    /// breaks the tile file's download once at that offset; `ranges: false` answers whole files.
    final class FileServer: @unchecked Sendable {
        let tiles = Data((0..<10_000).map { UInt8($0 % 251) })
        let image = Data(repeating: 7, count: 3_000)
        var failAt: Int?
        var ranges = true
        let lock = NSLock()

        func handle(_ r: URLRequest) -> StubProtocol.Response? {
            let path = r.url!.path
            if path == "/v1/map-styles/\(MapTests.styleName)" { return .init(body: MapTests.style) }
            let file: Data
            switch path {
            case "/v1/map-tiles/org/t.pmtiles": file = tiles
            case "/v1/media-files/org/img/sig/w2048.webp": file = image
            default: return .init(status: 404, body: Data())
            }
            guard ranges, let header = r.value(forHTTPHeaderField: "Range") else { return .init(body: file) }
            let bounds = header.dropFirst("bytes=".count).split(separator: "-").compactMap { Int($0) }
            let start = bounds[0], end = min(bounds[1], file.count - 1)
            guard start < file.count else { return .init(status: 416, body: Data()) }
            let fail: Bool = lock.withLock {
                if path.hasSuffix(".pmtiles"), let f = failAt, start >= f { failAt = nil; return true }
                return false
            }
            if fail { return nil }
            return .init(status: 206, body: file.subdata(in: start..<(end + 1)), headers: ["Content-Range": "bytes \(start)-\(end)/\(file.count)"])
        }
    }

    func files(_ store: ContentStore, network: NetworkCost = .free, free: Int64? = nil) -> MapFiles {
        let dir = FileManager.default.temporaryDirectory.appending(path: "map-\(UUID().uuidString)")
        let client = SyncClient(baseURL: URL(string: "https://odeon.test")!, client: Fixtures.client, session: StubProtocol.session())
        return MapFiles(directory: dir, client: client, store: store, network: { network }, freeSpace: { _ in free }, chunk: 4_096, reserve: 1_000)
    }

    func testFilesAreFetchedInRangesResumedAfterAnInterruptionAndDrawnOffline() async throws {
        let store = try Self.mapStore()
        let server = FileServer()
        server.failAt = 8_192
        StubProtocol.handler = { server.handle($0) }
        let files = files(store)
        let first = await files.run(.sync)
        XCTAssertEqual(first.styles, [Self.styleName])
        XCTAssertEqual(first.downloaded, ["media/org/img/sig/w2048.webp"])
        XCTAssertEqual(first.failed, ["map-tiles/org/t.pmtiles"])
        XCTAssertEqual(try Data(contentsOf: files.partURL("map-tiles/org/t.pmtiles")).count, 8_192, "the part is kept")
        XCTAssertFalse(try store.store.mapStyleJson(name: Self.styleName, at: files.locations)!.offline)

        let second = await files.run(.sync)
        XCTAssertEqual(second.downloaded, ["map-tiles/org/t.pmtiles"])
        let ranges = StubProtocol.requests.filter { $0.url!.path.hasSuffix(".pmtiles") }.compactMap { $0.value(forHTTPHeaderField: "Range") }
        XCTAssertEqual(ranges.last, "bytes=8192-12287", "resumed where it stopped")
        XCTAssertEqual(try Data(contentsOf: files.fileURL("map-tiles/org/t.pmtiles")), server.tiles)
        XCTAssertFalse(FileManager.default.fileExists(atPath: files.partURL("map-tiles/org/t.pmtiles").path))
        let drawn = try XCTUnwrap(store.store.mapStyleJson(name: Self.styleName, at: files.locations))
        XCTAssertTrue(drawn.offline)
        XCTAssertTrue(drawn.json.contains(files.fileURL("map-tiles/org/t.pmtiles").absoluteString))

        let third = await files.run(.sync)
        XCTAssertEqual(third, MapFiles.Outcome(), "nothing left to do")
    }

    func testAServerWithoutRangesSendsWholeFiles() async throws {
        let store = try Self.mapStore()
        let server = FileServer()
        server.ranges = false
        StubProtocol.handler = { server.handle($0) }
        let files = files(store)
        let outcome = await files.run(.sync)
        XCTAssertEqual(Set(outcome.downloaded), ["media/org/img/sig/w2048.webp", "map-tiles/org/t.pmtiles"])
        XCTAssertEqual(try Data(contentsOf: files.fileURL("media/org/img/sig/w2048.webp")), server.image)
    }

    func testAMeteredNetworkWaitsUntilTheMapIsOpenedAndLowDataModeAlways() async throws {
        let server = FileServer()
        StubProtocol.handler = { server.handle($0) }
        let cellular = files(try Self.mapStore(), network: NetworkCost(expensive: true))
        let background = await cellular.run(.sync)
        XCTAssertEqual(background.styles, [Self.styleName], "styles are small: always")
        XCTAssertEqual(Set(background.deferred), ["media/org/img/sig/w2048.webp", "map-tiles/org/t.pmtiles"])
        XCTAssertTrue(background.downloaded.isEmpty)
        let opened = await cellular.run(.opened)
        XCTAssertEqual(Set(opened.downloaded), ["media/org/img/sig/w2048.webp", "map-tiles/org/t.pmtiles"])

        let lowData = files(try Self.mapStore(), network: NetworkCost(expensive: true, constrained: true))
        let never = await lowData.run(.opened)
        XCTAssertEqual(never.deferred.count, 2)
        XCTAssertTrue(never.downloaded.isEmpty)
    }

    func testAFullDiskStopsTheRoundAndKeepsDrawingOnline() async throws {
        let store = try Self.mapStore()
        let server = FileServer()
        StubProtocol.handler = { server.handle($0) }
        let files = files(store, free: 2_000)
        let outcome = await files.run(.sync)
        XCTAssertTrue(outcome.outOfSpace)
        XCTAssertTrue(outcome.downloaded.isEmpty)
        XCTAssertFalse(FileManager.default.fileExists(atPath: files.partURL("map-tiles/org/t.pmtiles").path), "no partial file left")
        XCTAssertFalse(try store.store.mapStyleJson(name: Self.styleName, at: files.locations)!.offline)
        XCTAssertTrue(MapFiles.isOutOfSpace(NSError(domain: NSCocoaErrorDomain, code: NSFileWriteOutOfSpaceError)))
        XCTAssertTrue(MapFiles.isOutOfSpace(NSError(domain: NSPOSIXErrorDomain, code: Int(ENOSPC))))
        XCTAssertFalse(MapFiles.isOutOfSpace(URLError(.timedOut)))
    }

    func testFilesNoMapNamesAreDeleted() async throws {
        let store = try Self.mapStore()
        let server = FileServer()
        StubProtocol.handler = { server.handle($0) }
        let files = files(store)
        await files.run(.sync)
        XCTAssertTrue(FileManager.default.fileExists(atPath: files.fileURL("map-tiles/org/t.pmtiles").path))
        // The map is unpublished: its tombstone.
        let page = Fixtures.feed("maps", cursor: "2", tombstones: [["id": Self.map["id"]!, "deletedAt": "2027-07-02T10:00:00Z"]])
        _ = try store.store.applyFeed(locale: "en", edition: try store.store.edition(locale: "en"), since: "1", page: page)
        let outcome = await files.run(.sync)
        XCTAssertEqual(Set(outcome.deleted), ["media/org/img/sig/w2048.webp", "map-tiles/org/t.pmtiles"])
        XCTAssertFalse(FileManager.default.fileExists(atPath: files.fileURL("map-tiles/org/t.pmtiles").path))
    }

    func testContentRangeIsRead() {
        XCTAssertEqual(MapFiles.contentRange("bytes 0-99/1000").map { [$0.start, $0.end, $0.total] }, [0, 99, 1000])
        XCTAssertNil(MapFiles.contentRange("bytes */1000"))
        XCTAssertNil(MapFiles.contentRange("bytes 10-5/1000"))
        XCTAssertNil(MapFiles.contentRange("items 0-1/2"))
    }

    func testTheBundleSeedsTheMapsStylesAndFiles() throws {
        let bundle = FileManager.default.temporaryDirectory.appending(path: "bundle-\(UUID().uuidString)")
        let dir = FileManager.default.temporaryDirectory.appending(path: "files-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: bundle.appending(path: "map-styles"), withIntermediateDirectories: true)
        try FileManager.default.createDirectory(at: bundle.appending(path: "map-tiles/org"), withIntermediateDirectories: true)
        try Self.style.write(to: bundle.appending(path: "map-styles/\(Self.styleName).json"))
        try Data("tiles".utf8).write(to: bundle.appending(path: "map-tiles/org/t.pmtiles"))
        let store = try Self.mapStore()
        let manifest = BundleManifest(apiUrl: "https://odeon.test", event: "e", defaultLocale: "en", locales: ["en"], feeds: nil, mapStyles: [Self.styleName])
        MapFiles.seed(from: BundledContent(dir: bundle), manifest: manifest, store: store.store, directory: dir)
        XCTAssertNotNil(try store.store.mapStyle(name: Self.styleName))
        XCTAssertEqual(try Data(contentsOf: dir.appending(path: "map-tiles/org/t.pmtiles")), Data("tiles".utf8))
        let plan = try store.store.mapFiles(apiBase: "https://odeon.test")
        XCTAssertEqual(plan.download.map(\.path), ["media/org/img/sig/w2048.webp"], "the tile file is recorded; the image was not bundled")
    }

    func testTheLiveChannelsMapsEventFetchesTheMapsFiles() async throws {
        let store = try Fixtures.store()
        let server = FileServer()
        let edition = try JSONDecoder().decode(LayoutSnapshot.self, from: Fixtures.bundle.snapshot(locale: "en")).event.editionId!
        StubProtocol.handler = { r in
            if r.url!.path == "/v1/feeds/maps" { return .init(body: Fixtures.feed("maps", cursor: "1", upserts: [Self.map], full: true)) }
            if r.url!.path == "/v1/feeds/map-features" { return .init(body: Fixtures.feed("map-features", cursor: "1", upserts: Self.features, full: true)) }
            if r.url!.path == "/v1/feeds/collections/trucks" { return .init(body: Fixtures.feed("collection:trucks", cursor: "1", upserts: Self.trucks, full: true)) }
            if r.url!.path == "/v1/feeds/collections" { return .init(body: Fixtures.feed("collections", cursor: "1", upserts: Self.collections, full: true)) }
            return server.handle(r)
        }
        let model = try Fixtures.model(store, syncer: Fixtures.syncer(store))
        await model.start()
        XCTAssertEqual(model.event.editionId, edition)
        await model.sync(SyncRequest(pointer: false, feeds: ["maps", "map-features"], linked: []))
        XCTAssertEqual(try store.store.mapTargetFeeds(locale: "en"), ["collection:trucks", "collections"])
        XCTAssertTrue(StubProtocol.requests.contains { $0.url!.path == "/v1/feeds/collections/trucks" }, "the collection features target is synced")
        XCTAssertTrue(StubProtocol.requests.contains { $0.url!.path == "/v1/feeds/collections" }, "with the collections' definitions")
        for _ in 0..<100 where (try? store.store.mapStyle(name: Self.styleName)) == nil { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertNotNil(try store.store.mapStyle(name: Self.styleName), "the new map's style is fetched")
    }
}
