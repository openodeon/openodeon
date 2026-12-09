import OpenodeonCore
import SnapshotTesting
import SwiftUI
import XCTest
@testable import Openodeon

/// Golden images of the map screen's sheet (browse at half height, collapsed, an item chosen) and
/// of an inline map, over the flat stand-in golden tests draw instead of MapLibre (no GPU tiles).
/// Pinned simulator as BlockGoldenTests.
@MainActor
final class MapGoldenTests: XCTestCase {
    static let at = "2027-07-01T10:00:00Z"

    static func item(_ fields: [String: Any]) -> [String: Any] {
        fields.merging(["status": "published", "schemaVersion": 1, "updatedAt": at]) { a, _ in a }
    }

    /// Applies a full page for `edition`, storing a snapshot of it first when there is none (pages
    /// apply to the edition of the stored snapshot).
    static func put(_ store: Store, _ collection: String, _ items: [[String: Any]]) throws {
        if try store.snapshotName(locale: "en") == nil {
            // The golden content's snapshot, for `edition`: the store takes only one that decodes.
            let base = Bundle(for: MapGoldenTests.self).bundleURL.appending(path: "Resources/content/en/snapshot.json")
            var doc = try JSONSerialization.jsonObject(with: Data(contentsOf: base)) as! [String: Any]
            var event = doc["event"] as! [String: Any]
            event["editionId"] = edition
            doc["event"] = event
            let snapshot = try JSONSerialization.data(withJSONObject: doc)
            _ = try store.putSnapshot(locale: "en", name: ContentStore.sha256(snapshot), data: snapshot)
        }
        let page = try JSONSerialization.data(withJSONObject: ["proto": 1, "collection": collection, "cursor": "1", "epoch": 0, "full": true,
                                                               "upserts": items, "tombstones": []])
        _ = try store.applyFeed(locale: "en", edition: edition, since: nil, page: page)
    }

    static let edition = "ed100000-0000-4000-8000-000000000000"

    /// A small ground: two stages, a bar and a path, tagged by area.
    func content() throws -> (MapContent, ResolvedContent) {
        let dir = FileManager.default.temporaryDirectory.appending(path: "map-golden-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let store = try Store.open(path: dir.appending(path: "s.sqlite").path)
        let mapId = "a1000000-0000-4000-8000-000000000001"
        try Self.put(store, "maps", [Self.item(["id": mapId, "name": "Festival map", "position": 0, "basemap": "none",
                                                "center": ["latitude": 45.76, "longitude": 4.83], "zoom": 16])])
        func place(_ n: Int, _ kind: String, _ name: String, _ tag: Int, _ description: String? = nil) -> [String: Any] {
            var p: [String: Any] = ["id": "b100000\(n)-0000-4000-8000-000000000000", "kind": kind, "name": name, "position": n,
                                    "latitude": 45.76 + Double(n) / 1000, "longitude": 4.83, "tagIds": ["d100000\(tag)-0000-4000-8000-000000000000"]]
            if let description { p["description"] = description }
            return Self.item(p)
        }
        try Self.put(store, "places", [place(1, "stage", "Main stage", 1, "The main stage, facing the lake. Open air, standing only."),
                                       place(2, "stage", "Club tent", 2), place(3, "poi", "Lake bar", 2)])
        try Self.put(store, "tags", [Self.item(["id": "d1000001-0000-4000-8000-000000000000", "kind": "area", "name": "North", "position": 0]),
                                     Self.item(["id": "d1000002-0000-4000-8000-000000000000", "kind": "area", "name": "South", "position": 1])])
        try Self.put(store, "map-features", [
            Self.item(["id": "f1000001-0000-4000-8000-000000000000", "mapId": mapId, "position": 0,
                       "geometry": ["type": "Point", "coordinates": [4.83, 45.761]], "icon": "stage", "color": "#e4572e",
                       "target": ["entity": "place", "id": "b1000001-0000-4000-8000-000000000000"]]),
            Self.item(["id": "f1000002-0000-4000-8000-000000000000", "mapId": mapId, "position": 3, "name": "Lake path",
                       "geometry": ["type": "LineString", "coordinates": [[4.83, 45.76], [4.84, 45.765]]], "color": "#3a7ca5"]),
        ])
        let at = MapStyleLocations(assets: "file:///assets/", apiBase: "https://odeon.test", files: nil)
        let map = MapContent.load(store: store, locale: "en", mapId: nil, places: nil, themeColors: "{}", at: at)
        var resolved = ResolvedContent()
        let tags: [TagUpsert] = Resolver.items(store, "en", "tags", ["d1000001-0000-4000-8000-000000000000", "d1000002-0000-4000-8000-000000000000"])
        resolved.tags = Dictionary(uniqueKeysWithValues: tags.map { ($0.id, $0) })
        resolved.tagOrder = tags.map(\.id)
        return (map, resolved)
    }

    struct Screen: View {
        let content: MapContent
        let resolved: ResolvedContent
        var selected: String?
        var detent: MapSheetDetent

        var body: some View {
            let strings = Strings(localeIdentifier: "en")
            ZStack(alignment: .bottom) {
                MapStandIn()
                MapSheet(content: content, selected: .constant(selected), detent: .constant(detent), height: .constant(0),
                         available: 700, onPick: { _ in })
            }
            .frame(width: 393, height: 700)
            .environment(\.content, resolved)
            .environment(\.remoteMediaEnabled, false)
            .environment(\.favorites, Favorites(store: nil))
            .environment(\.strings, strings)
            .environment(\.locale, strings.locale)
            .odeonTheme(ThemeEngine.defaultTheme)
        }
    }

    func testTheSheet() throws {
        let (content, resolved) = try content()
        XCTAssertEqual(content.entries.map(\.name), ["Main stage", "Club tent", "Lake bar", "Lake path"])
        let cases: [(String, String?, MapSheetDetent)] = [
            ("browse-half", nil, .half), ("browse-collapsed", nil, .collapsed),
            ("item", "f1000001-0000-4000-8000-000000000000", .half),
        ]
        for (name, selected, detent) in cases {
            withSnapshotTesting(record: Golden.record) {
                assertSnapshot(of: Screen(content: content, resolved: resolved, selected: selected, detent: detent),
                               as: .image(precision: 0.99, perceptualPrecision: 0.98, layout: .fixed(width: 393, height: 700),
                                          traits: UITraitCollection(displayScale: 1)),
                               named: name, testName: "map-sheet")
            }
        }
    }
}
