import OpenodeonCore
import SnapshotTesting
import SwiftUI
import XCTest
@testable import Openodeon

/// Golden images of two screens of the schema's block fixtures (`Resources/block-fixtures.json`,
/// from `scripts/block-fixtures.ts`), which between them draw every block type the app renders,
/// with the fixture edition's feeds (`Resources/content`), in English: a home screen with the
/// fixture's palette and with a dark one, and a programme.
///
/// References are only valid on the pinned simulator (iPhone 16 Pro, iOS 27.2; scripts/test.sh).
/// `ODEON_RECORD=1 scripts/test.sh` records the ones that changed (`Golden.record`).
@MainActor
final class BlockGoldenTests: XCTestCase {
    /// A dark palette, the border set too: the shell's own colours are light.
    static let darkColors = ThemeColors(background: "#0a0a0a", surface: "#171717", border: "#2E2E36", text: "#fafafa",
                                        muted: "#a3a3a3", primary: "#ff3d8b", onPrimary: "#0a0a0a")
    /// A week before the fixture edition: countdowns run, "next" is the first session.
    static let now = try! Date("2027-07-02T10:00:00Z", strategy: .iso8601)

    private var resources: URL { Bundle(for: Self.self).bundleURL.appending(path: "Resources") }

    /// The fixture edition's sale as the `ticket-types` feed and the availability endpoint give
    /// it: a pass, day tickets (one with few left, one sold out), a free kids' pass, one whose sale
    /// opens later; a hidden-by-code type and one whose sale ended are left out.
    static let sale: TicketSale = {
        func type(_ id: String, _ name: String, scope: Openodeon.TicketScope, price: Int, position: Int, days: [String]? = nil, description: String? = nil,
                  saleFrom: String? = nil, saleUntil: String? = nil, requiresCode: Bool? = nil) -> TicketTypeUpsert {
            TicketTypeUpsert(id: id, name: name, description: description, kind: .admission, scope: scope, days: days, price: price,
                             saleFrom: saleFrom, saleUntil: saleUntil, requiresCode: requiresCode, position: position, status: .published,
                             schemaVersion: 1, updatedAt: "2027-06-01T00:00:00Z")
        }
        return TicketSale(types: [
            type("71000000-0000-4000-8000-000000000001", "Full festival pass", scope: .edition, price: 12_000, position: 0,
                 description: "Every day of the festival, camping not included."),
            type("71000000-0000-4000-8000-000000000002", "Friday", scope: .days, price: 4_550, position: 1, days: ["2027-07-09"]),
            type("71000000-0000-4000-8000-000000000003", "Saturday", scope: .days, price: 4_550, position: 2, days: ["2027-07-10"]),
            type("71000000-0000-4000-8000-000000000004", "Kids' pass", scope: .edition, price: 0, position: 3, description: "Under 12, with an adult."),
            type("71000000-0000-4000-8000-000000000005", "Sunday", scope: .days, price: 4_550, position: 4, days: ["2027-07-11"], saleFrom: "2027-07-05T08:00:00Z"),
            type("71000000-0000-4000-8000-000000000006", "Crew", scope: .edition, price: 0, position: 5, requiresCode: true),
            type("71000000-0000-4000-8000-000000000007", "Early bird", scope: .edition, price: 9_000, position: 6, saleUntil: "2027-05-01T00:00:00Z"),
        ], availability: EventAvailability(open: true, ticketTypes: [
            "71000000-0000-4000-8000-000000000001": "onSale", "71000000-0000-4000-8000-000000000002": "fewLeft",
            "71000000-0000-4000-8000-000000000003": "soldOut", "71000000-0000-4000-8000-000000000004": "inCheckout",
        ]), checkedAt: nil, fresh: true)
    }()

    func testTheScreens() throws {
        let fixtures = try JSONSerialization.jsonObject(with: Data(contentsOf: resources.appending(path: "block-fixtures.json"))) as! [String: Any]
        let paths = fixtures["translatable"] as! [String: [String]]
        XCTAssertEqual(Set(paths.keys), Set(ClientInfo.rendered), "every block type the app renders is on a screen")

        let dir = FileManager.default.temporaryDirectory.appending(path: "golden-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = try Store.open(path: dir.appending(path: "s.sqlite").path)
        let content = resources.appending(path: "content/en")
        let base = try Data(contentsOf: content.appending(path: "snapshot.json"))
        let feeds = try FileManager.default.contentsOfDirectory(at: content, includingPropertiesForKeys: nil)
            .filter { $0.lastPathComponent != "snapshot.json" }.map { try Data(contentsOf: $0) }
        _ = try store.seed(locale: "en", bundleId: "golden", snapshot: base, feeds: feeds)

        for screen in fixtures["screens"] as! [[String: Any]] {
            let name = screen["name"] as! String
            let blocks = (screen["blocks"] as! [[String: Any]]).map { Self.flatten($0, paths: paths) }
            var snapshotJSON = try JSONSerialization.jsonObject(with: base) as! [String: Any]
            snapshotJSON["screens"] = [["id": "golden", "title": "Golden", "blocks": blocks]]
            var eventJSON = snapshotJSON["event"] as! [String: Any]
            // Where the forms' pages are: a form block draws only with an address for them.
            eventJSON["formsUrl"] = "https://festival.example/form"
            // The event sells its own tickets: `tickets@1`'s `sale` style draws its types.
            eventJSON["ticketsUrl"] = "https://festival.example/tickets"
            eventJSON["ticketsCurrency"] = "EUR"
            snapshotJSON["event"] = eventJSON
            let snapshot = try JSONDecoder().decode(LayoutSnapshot.self, from: JSONSerialization.data(withJSONObject: snapshotJSON))
            XCTAssertEqual(snapshot.screens[0].blocks.count, blocks.count, "every fixture decodes")

            let resolved = Resolver.resolve(snapshot: snapshot, store: store, locale: "en", now: Self.now)
            let event = EventInfo(snapshot.event)
            let promos = Self.promos(snapshot.screens[0].blocks, content: resolved, store: store)
            for dark in name == "home" ? [false, true] : [false] {
                var theme = snapshot.app?.theme ?? ThemeEngine.defaultTheme
                if dark { theme.colors = Self.darkColors }
                let view = Stage(blocks: snapshot.screens[0].blocks, theme: theme, content: resolved, event: event,
                                 moment: MomentState.evaluate(event, now: Self.now), promos: promos)
                withSnapshotTesting(record: Golden.record) {
                    assertSnapshot(of: view, as: .image(precision: 0.99, perceptualPrecision: 0.98, layout: .sizeThatFits,
                                                        traits: UITraitCollection(displayScale: 1)),
                                   named: "\(name)-en-\(dark ? "dark" : "light")", testName: "screen")
                }
            }
        }
    }

    /// A screen's blocks one under the other at phone width on the theme's background, with every
    /// input fixed.
    struct Stage: View {
        let blocks: [Block]
        let theme: AppTheme
        let content: ResolvedContent
        let event: EventInfo
        let moment: MomentState
        let promos: PromoBoard

        var body: some View {
            let strings = Strings(localeIdentifier: "en")
            Inner(blocks: blocks)
                .environment(\.ticketSale, BlockGoldenTests.sale)
                .environment(\.promoBoard, promos)
                .environment(\.content, content)
                .environment(\.event, event)
                .environment(\.displayTimeZone, event.timeZone)
                .environment(\.now, BlockGoldenTests.now)
                .environment(\.moment, moment)
                .environment(\.liveClock, false)
                .environment(\.remoteMediaEnabled, false)
                .environment(\.favorites, Favorites(store: nil, initial: ["session:5e550000-0000-4000-8000-000000000004"]))
                .environment(\.strings, strings)
                .environment(\.locale, strings.locale)
                .odeonTheme(theme)
        }

        struct Inner: View {
            let blocks: [Block]
            @Environment(\.odeonTheme) private var theme

            var body: some View {
                // Moments are left to the shell: every fixture renders here.
                VStack(spacing: 0) {
                    ForEach(Array(blocks.enumerated()), id: \.offset) { _, block in
                        (BlockRegistry.app.render(block) ?? AnyView(EmptyView()))
                            .padding(.vertical, 16)
                            .frame(width: 393)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                }
                .background(theme.colors.background)
            }
        }
    }

    /// What the promo slots of a screen's blocks show, drawn from the fixture's `promos` feed with
    /// the seed 1: a `promo@1` block's promo, and the promos of a lineup's list without filters
    /// (the fixture promo is placed in `block` and `lineup`).
    static func promos(_ blocks: [Block], content: ResolvedContent, store: Store) -> PromoBoard {
        let board = PromoBoard()
        var keys: [String] = []
        var requests: [PromoRequest] = []
        for block in blocks {
            switch block {
            case .promo(let b):
                keys.append(b.id)
                requests.append(.block(promoIds: b.props.promoIds))
            case .lineup(let b):
                let groups = LineupBlockView.groups(content.participants(b.id), block: b, content: content, other: "Other")
                keys.append(b.id)
                requests.append(LineupBlockView.layout(groups, variant: b.variant, columns: 2).shape.request)
            default: break
            }
        }
        board.apply(PromoLoader.load(store: store, locale: "en", requests: requests, nowMs: StatCounter.ms(now), seed: 1, forms: true), keys: keys)
        return board
    }

    /// A stored block flattened to English: each translatable path picks its English value, or is
    /// left out.
    static func flatten(_ block: [String: Any], paths: [String: [String]]) -> [String: Any] {
        var out = block
        out.removeValue(forKey: "moments")
        var props = block["props"] as? [String: Any] ?? [:]
        for path in paths[block["type"] as? String ?? ""] ?? [] {
            props = flattenPath(props, path.split(separator: ".").map(String.init)) as? [String: Any] ?? props
        }
        out["props"] = props
        return out
    }

    private static func flattenPath(_ value: Any, _ path: [String]) -> Any? {
        guard let head = path.first else {
            guard let map = value as? [String: Any] else { return value }
            return map["en"] as? String
        }
        if head == "*", let list = value as? [Any] {
            return list.map { flattenPath($0, Array(path.dropFirst())) ?? $0 }
        }
        guard var object = value as? [String: Any], let child = object[head] else { return value }
        object[head] = flattenPath(child, Array(path.dropFirst()))
        return object
    }
}
