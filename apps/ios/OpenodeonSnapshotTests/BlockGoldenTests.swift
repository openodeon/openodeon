import OpenodeonCore
import SnapshotTesting
import SwiftUI
import XCTest
@testable import Openodeon

/// Golden images of every app-surface block fixture of the schema (`Resources/block-fixtures.json`,
/// from `scripts/block-fixtures.ts`), with the fixture edition's feeds (`Resources/content`), in
/// English with the fixture's palette and with a dark one, and German. A fixture marked `venue`
/// renders with the event as a venue and the venue's shows beside the edition's sessions.
///
/// References are only valid on the pinned simulator (iPhone 16 Pro, iOS 27.2; scripts/test.sh).
/// `ODEON_RECORD=1 scripts/test.sh` records the ones that changed (`Golden.record`).
@MainActor
final class BlockGoldenTests: XCTestCase {
    struct Config {
        var locale: String
        var dark = false
        var name: String { "\(locale)-\(dark ? "dark" : "light")" }
    }

    static let configs = [Config(locale: "en"), Config(locale: "en", dark: true), Config(locale: "de")]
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

    func testEveryBlockFixture() throws {
        let fixtures = try JSONSerialization.jsonObject(with: Data(contentsOf: resources.appending(path: "block-fixtures.json"))) as! [String: Any]
        let types = fixtures["types"] as! [[String: Any]]
        let paths = Dictionary(uniqueKeysWithValues: types.map { ($0["type"] as! String, $0["translatable"] as! [String]) })
        XCTAssertEqual(Set(paths.keys), Set(ClientInfo.rendered), "a fixture set per app block type it renders")

        let dir = FileManager.default.temporaryDirectory.appending(path: "golden-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let (store, base, files) = try seeded(dir)
        // A fixture marked `venue`: the event as a venue, with its seasons, and its shows beside
        // the festival's sessions.
        let venue = fixtures["venue"] as! [String: Any]
        let venueStore = try Store.open(path: dir.appending(path: "venue.sqlite").path)
        let venueFeeds = try files.map { url -> Data in
            let data = try Data(contentsOf: url)
            guard url.lastPathComponent == "sessions.json" else { return data }
            var feed = try JSONSerialization.jsonObject(with: data) as! [String: Any]
            feed["upserts"] = (feed["upserts"] as! [Any]) + (venue["sessions"] as! [Any])
            return try JSONSerialization.data(withJSONObject: feed)
        }
        _ = try venueStore.seed(locale: "en", bundleId: "golden", snapshot: base, feeds: venueFeeds)

        for config in Self.configs {
            let chain = Self.chain(config.locale)
            for venueFixtures in [false, true] {
                var blocks: [[String: Any]] = []
                var names: [String] = []
                for t in types {
                    for f in t["fixtures"] as! [[String: Any]] where (f["venue"] as? Bool ?? false) == venueFixtures {
                        blocks.append(Self.flatten(f["block"] as! [String: Any], paths: paths, chain: chain))
                        names.append("\((t["type"] as! String).replacingOccurrences(of: "@", with: "-"))-\(f["name"] as! String)")
                    }
                }
                var snapshotJSON = try JSONSerialization.jsonObject(with: base) as! [String: Any]
                snapshotJSON["screens"] = [["id": "golden", "title": "Golden", "blocks": blocks]]
                var eventJSON = snapshotJSON["event"] as! [String: Any]
                // Where the forms' pages are: a form block draws only with an address for them.
                eventJSON["formsUrl"] = "https://festival.example/form"
                // The event sells its own tickets: `tickets@1`'s `sale` style draws its types.
                eventJSON["ticketsUrl"] = "https://festival.example/tickets"
                eventJSON["ticketsCurrency"] = "EUR"
                if venueFixtures {
                    eventJSON["kind"] = "venue"
                    eventJSON["seasons"] = venue["seasons"]
                    eventJSON.removeValue(forKey: "startsOn")
                    eventJSON.removeValue(forKey: "endsOn")
                }
                snapshotJSON["event"] = eventJSON
                let snapshot = try JSONDecoder().decode(LayoutSnapshot.self, from: JSONSerialization.data(withJSONObject: snapshotJSON))
                XCTAssertEqual(snapshot.screens[0].blocks.count, blocks.count, "every fixture decodes")

                let source = venueFixtures ? venueStore : store
                let resolved = Resolver.resolve(snapshot: snapshot, store: source, locale: "en", now: Self.now)
                let event = EventInfo(snapshot.event)
                let moment = MomentState.evaluate(event, now: Self.now)
                for (block, name) in zip(snapshot.screens[0].blocks, names) {
                    var theme = snapshot.app?.theme ?? ThemeEngine.defaultTheme
                    if config.dark { theme.colors = Self.darkColors }
                    let promos = Self.promos(block, content: resolved, store: source)
                    let view = Stage(block: block, theme: theme, content: resolved,
                                     event: event, moment: moment, locale: config.locale, promos: promos)
                    withSnapshotTesting(record: Golden.record) {
                        assertSnapshot(of: view, as: .image(precision: 0.99, perceptualPrecision: 0.98, layout: .sizeThatFits,
                                                            traits: UITraitCollection(displayScale: 1)),
                                       named: "\(name)-\(config.name)", testName: "block")
                    }
                }
            }
        }
    }

    /// A store in `dir` with the fixture edition's feeds, its snapshot and the feeds' files.
    private func seeded(_ dir: URL) throws -> (Store, Data, [URL]) {
        let store = try Store.open(path: dir.appending(path: "s.sqlite").path)
        let content = resources.appending(path: "content/en")
        let base = try Data(contentsOf: content.appending(path: "snapshot.json"))
        let files = try FileManager.default.contentsOfDirectory(at: content, includingPropertiesForKeys: nil)
            .filter { $0.lastPathComponent != "snapshot.json" }
        _ = try store.seed(locale: "en", bundleId: "golden", snapshot: base, feeds: files.map { try Data(contentsOf: $0) })
        return (store, base, files)
    }

    /// A few blocks in a theme's families: titles in the headings family and the rest in the text
    /// family, for a pair of variable files and for a headings family of one cut.
    func testThemeFonts() throws {
        let fixtures = try JSONSerialization.jsonObject(with: Data(contentsOf: resources.appending(path: "block-fixtures.json"))) as! [String: Any]
        let types = fixtures["types"] as! [[String: Any]]
        let paths = Dictionary(uniqueKeysWithValues: types.map { ($0["type"] as! String, $0["translatable"] as! [String]) })
        let dir = FileManager.default.temporaryDirectory.appending(path: "golden-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let (store, base, _) = try seeded(dir)

        var blocks: [[String: Any]] = []
        var names: [String] = []
        for type in ["hero@1", "richText@1", "countdown@1", "lineup@1", "schedule@1"] {
            let t = try XCTUnwrap(types.first { $0["type"] as? String == type })
            let f = try XCTUnwrap((t["fixtures"] as! [[String: Any]]).first { ($0["venue"] as? Bool ?? false) == false })
            blocks.append(Self.flatten(f["block"] as! [String: Any], paths: paths, chain: Self.chain("en")))
            names.append("\(type.replacingOccurrences(of: "@", with: "-"))-\(f["name"] as! String)")
        }
        var json = try JSONSerialization.jsonObject(with: base) as! [String: Any]
        json["screens"] = [["id": "golden", "title": "Golden", "blocks": blocks]]
        var eventJSON = json["event"] as! [String: Any]
        eventJSON["ticketsUrl"] = "https://festival.example/tickets"
        eventJSON["ticketsCurrency"] = "EUR"
        json["event"] = eventJSON
        let snapshot = try JSONDecoder().decode(LayoutSnapshot.self, from: JSONSerialization.data(withJSONObject: json))
        let resolved = Resolver.resolve(snapshot: snapshot, store: store, locale: "en", now: Self.now)
        let event = EventInfo(snapshot.event)
        let moment = MomentState.evaluate(event, now: Self.now)
        let pairs: [(String, ThemeFonts)] = [
            ("unbounded-spaceGrotesk", ThemeFonts(display: .unbounded, body: .spaceGrotesk)),
            ("archivoBlack-inter", ThemeFonts(display: .archivoBlack, body: .inter)),
            ("playfairDisplay", ThemeFonts(display: .playfairDisplay)),
        ]
        for (pair, fonts) in pairs {
            for (block, name) in zip(snapshot.screens[0].blocks, names) {
                var theme = snapshot.app?.theme ?? ThemeEngine.defaultTheme
                theme.fonts = fonts
                let view = Stage(block: block, theme: theme, content: resolved, event: event, moment: moment, locale: "en")
                withSnapshotTesting(record: Golden.record) {
                    assertSnapshot(of: view, as: .image(precision: 0.99, perceptualPrecision: 0.98, layout: .sizeThatFits,
                                                        traits: UITraitCollection(displayScale: 1)),
                                   named: "\(name)-\(pair)", testName: "fonts")
                }
            }
        }
    }

    /// The hero's `logo` fixture once its logo has loaded (a wordmark of the fixture's 240 by 80
    /// points), in each style and palette: the logo where the heading would be, named by the
    /// heading for VoiceOver. The fixtures above draw no remote picture, so show the heading.
    func testTheHeroLogo() async throws {
        let fixtures = try JSONSerialization.jsonObject(with: Data(contentsOf: resources.appending(path: "block-fixtures.json"))) as! [String: Any]
        let hero = (fixtures["types"] as! [[String: Any]]).first { $0["type"] as? String == "hero@1" }!
        let logo = (hero["fixtures"] as! [[String: Any]]).first { $0["name"] as? String == "logo" }!["block"] as! [String: Any]
        let paths = ["hero@1": hero["translatable"] as! [String]]

        let dir = FileManager.default.temporaryDirectory.appending(path: "golden-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let (store, base, _) = try seeded(dir)
        Self.enableAccessibility()

        // The logo, held as every rendition the server would send.
        let wordmark = UIGraphicsImageRenderer(size: CGSize(width: 720, height: 240)).image { _ in
            UIColor(red: 0.89, green: 0.34, blue: 0.18, alpha: 1).setFill()
            UIBezierPath(roundedRect: CGRect(x: 0, y: 0, width: 720, height: 240), cornerRadius: 48).fill()
            let text = NSAttributedString(string: "DEMO FEST", attributes: [
                .font: UIFont.systemFont(ofSize: 120, weight: .black), .foregroundColor: UIColor.white,
            ])
            let size = text.size()
            text.draw(at: CGPoint(x: (720 - size.width) / 2, y: (240 - size.height) / 2))
        }
        let snapshotJSON = try JSONSerialization.jsonObject(with: base) as! [String: Any]
        for variant in ["image", "minimal"] {
            for config in [Config(locale: "en"), Config(locale: "en", dark: true)] {
                var block = Self.flatten(logo, paths: paths, chain: Self.chain(config.locale))
                block["variant"] = variant
                var json = snapshotJSON
                json["screens"] = [["id": "golden", "title": "Golden", "blocks": [block]]]
                let snapshot = try JSONDecoder().decode(LayoutSnapshot.self, from: JSONSerialization.data(withJSONObject: json))
                let resolved = Resolver.resolve(snapshot: snapshot, store: store, locale: "en", now: Self.now)
                let media = try XCTUnwrap(resolved.media["3ed1a000-0000-4000-8000-000000000003"], "the logo is resolved")
                for width in MediaVariants.widths {
                    await ImageCache.shared.keep(wordmark, for: URL(string: "\(media.url!)/w\(width).webp")!)
                }
                let event = EventInfo(snapshot.event)
                var theme = snapshot.app?.theme ?? ThemeEngine.defaultTheme
                if config.dark { theme.colors = Self.darkColors }
                let stage = Stage(block: snapshot.screens[0].blocks[0], theme: theme, content: resolved, event: event,
                                  moment: MomentState.evaluate(event, now: Self.now), locale: config.locale, remoteMedia: true)

                let host = UIHostingController(rootView: stage)
                host.safeAreaRegions = []
                let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 393, height: 900))
                window.rootViewController = host
                window.makeKeyAndVisible()
                try await Task.sleep(for: .milliseconds(600))
                let size = host.sizeThatFits(in: CGSize(width: 393, height: CGFloat.greatestFiniteMagnitude))
                host.view.frame = CGRect(origin: .zero, size: size)
                host.view.layoutIfNeeded()

                withSnapshotTesting(record: Golden.record) {
                    assertSnapshot(of: host.view, as: .image(precision: 0.99, perceptualPrecision: 0.98, size: size,
                                                                         traits: UITraitCollection(displayScale: 1)),
                                   named: "hero-1-logo-\(variant)-\(config.name)", testName: "logo")
                }
                let heading = try XCTUnwrap(Self.element(in: host.view, label: "Demo Festival"), "the heading names the logo")
                XCTAssertTrue(heading.accessibilityTraits.contains(.header), "the logo is the heading")
                XCTAssertFalse(heading.accessibilityTraits.contains(.staticText), "the logo, not the heading's text, is drawn")

                window.isHidden = true
            }
        }
    }

    /// Turns on the app's accessibility, as VoiceOver does, so SwiftUI builds its elements (what
    /// AccessibilitySnapshot does; libAccessibility is the simulator's).
    static func enableAccessibility() {
        guard let lib = dlopen("/usr/lib/libAccessibility.dylib", RTLD_NOW),
              let set = dlsym(lib, "_AXSApplicationAccessibilitySetEnabled") else { return }
        unsafeBitCast(set, to: (@convention(c) (Bool) -> Void).self)(true)
    }

    /// The first accessibility element under `view` labelled `label`.
    static func element(in view: NSObject, label: String) -> NSObject? {
        if view.isAccessibilityElement, view.accessibilityLabel == label { return view }
        let count = view.accessibilityElementCount()
        if count != NSNotFound, count > 0 {
            for i in 0..<count {
                if let child = view.accessibilityElement(at: i) as? NSObject, let found = element(in: child, label: label) { return found }
            }
        }
        if let children = view.accessibilityElements as? [NSObject] {
            for child in children { if let found = element(in: child, label: label) { return found } }
        }
        if let view = view as? UIView {
            for sub in view.subviews { if let found = element(in: sub, label: label) { return found } }
        }
        return nil
    }

    /// One block at phone width on the theme's background, with every input fixed.
    struct Stage: View {
        let block: Block
        let theme: AppTheme
        let content: ResolvedContent
        let event: EventInfo
        let moment: MomentState
        let locale: String
        var promos: PromoBoard?
        /// Whether pictures load: only those held in `ImageCache` do in tests.
        var remoteMedia = false

        var body: some View {
            let strings = Strings(localeIdentifier: locale)
            Inner(block: block)
                .environment(\.ticketSale, BlockGoldenTests.sale)
                .environment(\.promoBoard, promos)
                .environment(\.content, content)
                .environment(\.event, event)
                .environment(\.displayTimeZone, event.timeZone)
                .environment(\.now, BlockGoldenTests.now)
                .environment(\.moment, moment)
                .environment(\.liveClock, false)
                .environment(\.remoteMediaEnabled, remoteMedia)
                .environment(\.favorites, Favorites(store: nil, initial: ["session:5e550000-0000-4000-8000-000000000004"]))
                .environment(\.strings, strings)
                .environment(\.locale, strings.locale)
                .odeonTheme(theme)
        }

        struct Inner: View {
            let block: Block
            @Environment(\.odeonTheme) private var theme

            var body: some View {
                // Moments are left to the shell: every fixture renders here.
                (BlockRegistry.app.render(block) ?? AnyView(EmptyView()))
                    .padding(.vertical, 16)
                    .frame(width: 393)
                    .fixedSize(horizontal: false, vertical: true)
                    .background(theme.colors.background)
            }
        }
    }

    /// What a block's promo slot shows on its screen, drawn from the fixture's `promos` feed with
    /// the seed 1: a `promo@1` block's promo, and the promos of a lineup's list without filters
    /// (the fixture promo is placed in `block` and `lineup`).
    static func promos(_ block: Block, content: ResolvedContent, store: Store) -> PromoBoard {
        let board = PromoBoard()
        let request: PromoRequest?
        switch block {
        case .promo(let b): request = .block(promoIds: b.props.promoIds)
        case .lineup(let b):
            let groups = LineupBlockView.groups(content.participants(b.id), block: b, content: content, other: "Other")
            request = LineupBlockView.layout(groups, variant: b.variant, columns: 2).shape.request
        default: request = nil
        }
        if let request {
            let drawn = PromoLoader.load(store: store, locale: "en", requests: [request], nowMs: StatCounter.ms(now), seed: 1, forms: true)
            board.apply(drawn, keys: [block.id])
        }
        return board
    }

    /// The locale's fallback chain, ending in the event's default (`en`), as the core builds it.
    static func chain(_ locale: String) -> [String] {
        localeChain(requested: locale, defaultLocale: "en")
    }

    /// A stored block flattened to one locale along `chain`: each translatable path picks the first
    /// locale it holds, or is left out.
    static func flatten(_ block: [String: Any], paths: [String: [String]], chain: [String]) -> [String: Any] {
        var out = block
        out.removeValue(forKey: "moments")
        var props = block["props"] as? [String: Any] ?? [:]
        for path in paths[block["type"] as? String ?? ""] ?? [] {
            props = flattenPath(props, path.split(separator: ".").map(String.init), chain: chain) as? [String: Any] ?? props
        }
        out["props"] = props
        return out
    }

    private static func flattenPath(_ value: Any, _ path: [String], chain: [String]) -> Any? {
        guard let head = path.first else {
            guard let map = value as? [String: Any] else { return value }
            return chain.lazy.compactMap { map[$0] as? String }.first
        }
        if head == "*", let list = value as? [Any] {
            return list.map { flattenPath($0, Array(path.dropFirst()), chain: chain) ?? $0 }
        }
        guard var object = value as? [String: Any], let child = object[head] else { return value }
        object[head] = flattenPath(child, Array(path.dropFirst()), chain: chain)
        return object
    }
}
