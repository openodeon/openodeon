import OpenodeonCore
import XCTest
@testable import Openodeon

/// Promo items as the `promos` feed serves them, and a store holding them beside the bundle's feeds
/// and the fixture form.
enum PromoFixtures {
    static func id(_ n: Int) -> String { String(format: "9b0a0000-0000-4000-8000-%012d", n) }

    static func item(_ n: Int, _ placements: [[String: Any]]) -> [String: Any] {
        [
            "id": id(n),
            "image": ["id": "3ed1a000-0000-4000-8000-0000000000\(10 + n)", "url": "https://api.example/v1/media-files/o/m\(n)/sig", "width": 1200, "height": 360, "alt": "Promo \(n)"],
            "placements": placements,
            "updatedAt": "2027-07-01T00:00:00Z",
        ]
    }

    static func store(_ items: [[String: Any]]) throws -> ContentStore {
        let store = try Fixtures.store()
        // The bundle's feeds but its promos, which `items` replace.
        let names = try Fixtures.bundle.manifest().feeds?.filter { $0 != "promos" }
        let feeds = try Fixtures.bundle.feeds(locale: "en", names: names) + [FormFixtures.page, Fixtures.feed("promos", cursor: "1", upserts: items, full: true)]
        _ = try store.store.seed(locale: "en", bundleId: "promos", snapshot: Fixtures.bundle.snapshot(locale: "en"), feeds: feeds)
        return store
    }

    static func service(_ store: ContentStore) -> PromoService {
        PromoService(store: store, locale: "en", clock: { Fixtures.beforeFestival }, blocks: true, forms: true)
    }

    static func participants(_ count: Int) -> [ParticipantUpsert] {
        (0..<count).map { i in
            let p: [String: Any] = ["id": "9a470000-0000-4000-8000-\(String(format: "%012d", i + 100))", "kind": "person", "name": "Artist \(i)",
                                    "status": "published", "schemaVersion": 1, "position": i, "rank": 2, "updatedAt": "2027-07-01T00:00:00Z"]
            return try! JSONDecoder().decode(ParticipantUpsert.self, from: Fixtures.json(p))
        }
    }
}

/// The promos of a screen: the requests it hands the core, a tap and the impressions.
@MainActor
final class PromoTests: XCTestCase {
    private let lineupBlock = LineupBlock(id: "l", variant: "directory", props: LineupProps(query: DataQuery(source: .participants)))

    // MARK: The requests of a screen

    func testAScreenHandsEverySlotOverInOneCallInReadingOrder() async throws {
        let store = try PromoFixtures.store([PromoFixtures.item(1, [["slot": "block"], ["slot": "lineup"], ["slot": "places"]])])
        var content = ResolvedContent()
        content.blocks["l"] = .participants(PromoFixtures.participants(30))
        let placesFeed = try XCTUnwrap(JSONSerialization.jsonObject(with: Fixtures.bundle.feeds(locale: "en", names: ["places"])[0]) as? [String: Any])
        content.blocks["pl"] = .places(try JSONDecoder().decode([PlaceUpsert].self, from: Fixtures.json(placesFeed["upserts"]!)))
        let blocks: [Block] = [
            .promo(PromoBlock(id: "p1", props: PromoProps())),
            .lineup(lineupBlock),
            .schedule(ScheduleBlock(id: "empty", props: ScheduleProps(query: DataQuery(source: .sessions)))),
            .promo(PromoBlock(id: "p2", props: PromoProps())),
            .places(PlacesBlock(id: "pl", variant: "list", props: PlacesProps(query: DataQuery(source: .places)))),
            .promo(PromoBlock(id: "later", props: PromoProps(), moments: [.after])),
        ]
        let order = PromoSlots.order(blocks, content: content, moment: MomentState(moment: .before))
        XCTAssertEqual(order, ["p1", "l", "empty", "p2", "pl"], "a list without rows is a slot, a block of another moment is none")

        let service = PromoFixtures.service(store)
        let board = PromoBoard()
        board.configure(service: service, order: order, fixed: PromoSlots.requests(blocks, service: service))
        board.list("pl", PromoListShape.rows(.places, 5).request)
        board.list("l", PromoListShape.rows(.lineup, 30).request)
        board.list("elsewhere", PromoListShape.rows(.lineup, 3).request)
        await board.settled()
        XCTAssertEqual(board.drawn.map(\.key), ["p1", "l", "empty", "p2", "pl"])
        XCTAssertEqual(board.drawn.map(\.request), [.block(promoIds: nil), .rows(slot: .lineup, rows: 30), .rows(slot: .schedule, rows: 0), .block(promoIds: nil),
                                                    .rows(slot: .places, rows: 5)])
        XCTAssertEqual(board.cards("l").map(\.before), [0, 15], "one promo per full 12 rows, spread evenly")
        XCTAssertEqual(board.cards("p1").map(\.promoId), [PromoFixtures.id(1)])

        // Filtered to nothing: the list shows no promo.
        board.list("l", PromoListShape.rows(.lineup, 0).request)
        await board.settled()
        XCTAssertEqual(board.cards("l"), [])
        XCTAssertEqual(board.drawn.map(\.key), ["p1", "l", "empty", "p2", "pl"])
        let card = try XCTUnwrap(board.cards("pl").first)
        XCTAssertEqual(PromoListShape.runs(count: 0, promos: [0: card]), [], "never alone in an empty list")
        XCTAssertEqual(PromoListShape.runs(count: 30, promos: [0: card, 12: card]).map(\.units), [0..<12, 12..<30])
        XCTAssertEqual(PromoListShape.runs(count: 5, promos: [3: card]).map(\.units), [0..<3, 3..<5])
    }

    // MARK: A tap

    func testATapCountsAClickAndOpensTheLink() async throws {
        let store = try Self.countingStore()
        let stats = StatCounter(store: store)
        var opened: [Route] = []
        var browsed: [URL] = []
        let actions = AppActions(navigate: { opened.append($0) }, browse: { browsed.append($0) }, openExternal: { _ in })
        let card = PromoCard(promoId: "9B0A0000-0000-4000-8000-000000000001", before: 0, image: PromoImage(id: "m", width: 1200, height: 360),
                             link: ResolvedLink(title: "x", destination: .route(.participant("p1"))))
        PromoView.open(card.link!, of: card, in: .lineup, stats: stats, actions: actions)
        PromoView.open(ResolvedLink(title: "x", destination: .browser(URL(string: "https://a.example")!)), of: card, in: .block, stats: stats, actions: actions)
        await stats.flush()
        XCTAssertEqual(opened, [.participant("p1")])
        XCTAssertEqual(browsed, [URL(string: "https://a.example")!])
        let counts = try Self.drained(store)
        XCTAssertEqual(counts["click/promo/9b0a0000-0000-4000-8000-000000000001"], 2)
        XCTAssertEqual(counts["click/promo_slot/9b0a0000-0000-4000-8000-000000000001:lineup"], 1)
        XCTAssertEqual(counts["click/promo_slot/9b0a0000-0000-4000-8000-000000000001:block"], 1)
    }

    // MARK: Impressions

    func testAPromoEarnsOneImpressionPerScreenViewAndSlot() async throws {
        var earned: [Sighting] = []
        let scope = ImpressionScope(dwell: .milliseconds(200)) { earned.append($0) }
        let a = UUID(), b = UUID(), c = UUID()
        scope.begin()
        scope.update(view: a, of: .promo("P", .lineup), fraction: 1)
        scope.update(view: b, of: .promo("P", .lineup), fraction: 0.5)
        scope.update(view: c, of: .promo("P", .block), fraction: 0.6)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(Set(earned), [.promo("P", .lineup), .promo("P", .block)], "twice in one list: once; in another slot: once more")
        XCTAssertEqual(earned.count, 2)

        scope.update(view: a, of: .promo("P", .lineup), fraction: 0)
        scope.update(view: a, of: .promo("P", .lineup), fraction: 1)
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(earned.count, 2, "once per screen view")

        scope.end()
        scope.begin()
        scope.update(view: a, of: .promo("P", .lineup), fraction: 0.4)
        let brief = UUID()
        scope.update(view: brief, of: .promo("Q", .lineup), fraction: 1)
        try await Task.sleep(for: .milliseconds(50))
        scope.update(view: brief, of: .promo("Q", .lineup), fraction: 0)
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(earned.count, 2, "under half, or broken before the second")
        scope.update(view: a, of: .promo("P", .lineup), fraction: 0.5)
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(earned.last, .promo("P", .lineup), "a new screen view counts again")
    }

    /// A store seeded from the bundle with a device id, so it counts.
    private static func countingStore() throws -> ContentStore {
        let store = try Fixtures.store()
        try store.seed(from: Fixtures.bundle, manifest: try Fixtures.bundle.manifest(), build: Fixtures.client.build)
        _ = try store.ensureDeviceId()
        return store
    }

    /// The pending counts, as `metric/kind/id: n`.
    private static func drained(_ store: ContentStore) throws -> [String: Int] {
        guard let body = try store.store.drainStats(nowMs: StatCounter.ms(Date())),
              let doc = try JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any] else { return [:] }
        var out: [String: Int] = [:]
        for case let hour as [String: Any] in doc["hours"] as? [Any] ?? [] {
            for case let c as [String: Any] in hour["counts"] as? [Any] ?? [] {
                let key = [c["m"] as? String, c["k"] as? String, c["id"] as? String].compactMap { $0 }.joined(separator: "/")
                out[key, default: 0] += c["n"] as? Int ?? 0
            }
        }
        return out
    }
}
