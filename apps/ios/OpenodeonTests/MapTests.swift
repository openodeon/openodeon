import CryptoKit
import OpenodeonCore
import XCTest
@testable import Openodeon

/// The map's offline files and their download policy.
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

    static func mapStore() throws -> ContentStore {
        let store = try Fixtures.store()
        try put(store.store, "maps", [map])
        return store
    }

    // MARK: Offline files

    /// A server for the map's files: the style, and two files served in byte ranges. `failAt`
    /// breaks the tile file's download once at that offset.
    final class FileServer: @unchecked Sendable {
        let tiles = Data((0..<10_000).map { UInt8($0 % 251) })
        let image = Data(repeating: 7, count: 3_000)
        var failAt: Int?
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
            guard let header = r.value(forHTTPHeaderField: "Range") else { return .init(body: file) }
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

    func files(_ store: ContentStore, network: NetworkCost = .free) -> MapFiles {
        let dir = FileManager.default.temporaryDirectory.appending(path: "map-\(UUID().uuidString)")
        let client = SyncClient(baseURL: URL(string: "https://odeon.test")!, client: Fixtures.client, session: StubProtocol.session())
        return MapFiles(directory: dir, client: client, store: store, network: { network }, freeSpace: { _ in nil }, chunk: 4_096, reserve: 1_000)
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
}
