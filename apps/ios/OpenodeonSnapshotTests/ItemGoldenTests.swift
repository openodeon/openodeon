import OpenodeonCore
import SnapshotTesting
import SwiftUI
import XCTest
@testable import Openodeon

/// Golden images of a custom item's screen: an item with every role, refs and pictures,
/// and one with no title or picture, which its collection's name titles, in English, light and
/// dark. Then that item's cards with their link, which the block's fixtures do not have. Pinned simulator as BlockGoldenTests.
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
        let locale: String
        var dark = false

        var body: some View {
            let strings = Strings(localeIdentifier: locale)
            var theme = ThemeEngine.defaultTheme
            if dark { theme.colors = BlockGoldenTests.darkColors }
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
        let store = try store()
        let full = try XCTUnwrap(DetailData.collectionItem(key: "food-trucks", id: "c3000000-0000-4000-8000-000000000001", store: store, locale: "en"))
        let plain = try XCTUnwrap(DetailData.collectionItem(key: "food-trucks", id: "c3000000-0000-4000-8000-000000000002", store: store, locale: "en"))
        XCTAssertEqual(plain.card.title, "Food trucks")
        let cases: [(String, DetailData.CollectionItem, String, Bool)] = [
            ("full-en-light", full, "en", false), ("full-en-dark", full, "en", true),
            ("untitled-en-light", plain, "en", false),
        ]
        for (name, item, locale, dark) in cases {
            withSnapshotTesting(record: Golden.record) {
                assertSnapshot(of: Screen(item: item, locale: locale, dark: dark),
                               as: .image(precision: 0.99, perceptualPrecision: 0.98, layout: .fixed(width: 393, height: 1100),
                                          traits: UITraitCollection(displayScale: 1)),
                               named: name, testName: "item")
            }
        }
    }

    struct Cards: View {
        let card: CollectionCard

        var body: some View {
            let strings = Strings(localeIdentifier: "en")
            VStack(alignment: .leading, spacing: 12) {
                CollectionItemCard(card: card, layout: .tile).frame(width: 184)
                CollectionItemCard(card: card, layout: .row)
            }
            .padding(16)
            .frame(width: 393)
            .fixedSize(horizontal: false, vertical: true)
            .background(Color.white)
            .environment(\.remoteMediaEnabled, false)
            .environment(\.displayTimeZone, TimeZone(identifier: "Europe/Paris")!)
            .environment(\.strings, strings)
            .environment(\.locale, strings.locale)
            .odeonTheme(ThemeEngine.defaultTheme)
        }
    }

    func testTheCardsLink() throws {
        let full = try XCTUnwrap(DetailData.collectionItem(key: "food-trucks", id: "c3000000-0000-4000-8000-000000000001", store: try store(), locale: "en"))
        withSnapshotTesting(record: Golden.record) {
            assertSnapshot(of: Cards(card: full.card),
                           as: .image(precision: 0.99, perceptualPrecision: 0.98, layout: .sizeThatFits, traits: UITraitCollection(displayScale: 1)),
                           named: "cards-en", testName: "item")
        }
    }
}
