import OpenodeonCore
import SnapshotTesting
import SwiftUI
import XCTest
@testable import Openodeon

/// Golden image of a custom item's screen: an item with every role, refs and pictures, in
/// English with a dark palette. Pinned simulator as BlockGoldenTests.
@MainActor
final class ItemGoldenTests: XCTestCase {
    static let at = "2027-07-01T10:00:00Z"
    static let trucksId = "e3000000-0000-4000-8000-000000000001"
    static let placeId = "b3000000-0000-4000-8000-000000000001"

    static func item(_ fields: [String: Any]) -> [String: Any] {
        fields.merging(["status": "published", "schemaVersion": 1, "updatedAt": at]) { a, _ in a }
    }

    func store() throws -> Store {
        let dir = FileManager.default.temporaryDirectory.appending(path: "item-golden-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let store = try Store.open(path: dir.appending(path: "s.sqlite").path)
        try MapGoldenTests.put(store, "collections", [Self.item([
            "id": Self.trucksId, "key": "food-trucks", "name": "Food trucks",
            "jsonSchema": [
                "type": "object",
                "properties": [
                    "name": ["type": "string", "title": "Name", "x-odeon-role": "title"],
                    "tagline": ["type": "string", "title": "Tagline", "x-odeon-role": "subtitle"],
                    "photo": ["type": "string", "x-odeon-ref": "media", "x-odeon-role": "image"],
                    "menu": ["type": "string", "title": "Menu", "x-odeon-role": "text"],
                    "site": ["type": "string", "format": "uri", "x-odeon-role": "link"],
                    "pitch": ["type": "string", "title": "Pitch", "x-odeon-ref": "place"],
                    "vegetarian": ["type": "boolean", "title": "Vegetarian"],
                    "cash": ["type": "boolean", "title": "Cash only"],
                    "priceFrom": ["type": "number", "title": "Price from"],
                    "cuisines": ["type": "array", "title": "Cuisines", "items": ["type": "string", "enum": ["crepes", "galettes", "cider"]]],
                    "opens": ["type": "string", "title": "Opens", "format": "date-time"],
                    "instagram": ["type": "string", "title": "Instagram", "format": "uri"],
                    "gallery": ["type": "array", "title": "Gallery", "items": ["type": "string", "x-odeon-ref": "media"]],
                ],
                "x-odeon-order": ["name", "tagline", "photo", "menu", "site", "pitch", "vegetarian", "cash", "priceFrom", "cuisines", "opens", "instagram", "gallery"],
            ],
        ])])
        try MapGoldenTests.put(store, "places", [Self.item(["id": Self.placeId, "kind": "poi", "name": "Food court", "position": 0])])
        try MapGoldenTests.put(store, "collection:food-trucks", [
            Self.item(["id": "c3000000-0000-4000-8000-000000000001", "collectionId": Self.trucksId, "position": 1, "data": [
                "name": "La Crêpe Mobile", "tagline": "Breton crêpes since 1998", "photo": "3ed1b000-0000-4000-8000-000000000001",
                "menu": "Sweet and savoury crêpes, made to order on cast-iron griddles.\n\nGluten-free buckwheat galettes on request.",
                "site": "https://www.crepe-mobile.example/menu", "pitch": Self.placeId, "vegetarian": true, "cash": false,
                "priceFrom": 4.5, "cuisines": ["crepes", "galettes", "cider"], "opens": "2027-07-09T16:00:00Z",
                "instagram": "https://instagram.com/crepemobile",
                "gallery": ["3ed1b000-0000-4000-8000-000000000002", "3ed1b000-0000-4000-8000-000000000003"],
            ]]),
            Self.item(["id": "c3000000-0000-4000-8000-000000000002", "collectionId": Self.trucksId, "position": 2, "data": [
                "menu": "Lemonade and iced tea.", "priceFrom": 3,
            ]]),
        ])
        return store
    }

    struct Screen: View {
        let item: DetailData.CollectionItem

        var body: some View {
            let strings = Strings(localeIdentifier: "en")
            var theme = ThemeEngine.defaultTheme
            theme.colors = BlockGoldenTests.darkColors
            return CollectionItemScreen(item: item)
                .frame(width: 393, height: 1100)
                .environment(\.remoteMediaEnabled, false)
                .environment(\.displayTimeZone, TimeZone(identifier: "Europe/Paris")!)
                .environment(\.strings, strings)
                .environment(\.locale, strings.locale)
                .odeonTheme(theme)
        }
    }

    func testTheItemScreen() throws {
        let full = try XCTUnwrap(DetailData.collectionItem(key: "food-trucks", id: "c3000000-0000-4000-8000-000000000001", store: try store(), locale: "en"))
        withSnapshotTesting(record: Golden.record) {
            assertSnapshot(of: Screen(item: full),
                           as: .image(precision: 0.99, perceptualPrecision: 0.98, layout: .fixed(width: 393, height: 1100),
                                      traits: UITraitCollection(displayScale: 1)),
                           named: "full-en-dark", testName: "item")
        }
    }
}
