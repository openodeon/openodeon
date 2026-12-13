import OpenodeonCore
import SwiftUI
import XCTest
@testable import Openodeon

/// Promo items as the `promos` feed serves them, and a store holding them beside the bundle's feeds
/// and the fixture form.
enum PromoFixtures {
    static func id(_ n: Int) -> String { String(format: "9b0a0000-0000-4000-8000-%012d", n) }

    static func item(_ n: Int, _ placements: [[String: Any]], link: [String: Any]? = nil, startsAt: String? = nil, endsAt: String? = nil) -> [String: Any] {
        var item: [String: Any] = [
            "id": id(n),
            "image": ["id": "3ed1a000-0000-4000-8000-0000000000\(10 + n)", "url": "https://api.example/v1/media-files/o/m\(n)/sig", "width": 1200, "height": 360, "alt": "Promo \(n)"],
            "placements": placements,
            "updatedAt": "2027-07-01T00:00:00Z",
        ]
        if let link { item["link"] = link }
        if let startsAt { item["startsAt"] = startsAt }
        if let endsAt { item["endsAt"] = endsAt }
        return item
    }

    static func store(_ items: [[String: Any]]) throws -> ContentStore {
        let store = try Fixtures.store()
        // The bundle's feeds but its promos, which `items` replace.
        let names = try Fixtures.bundle.manifest().feeds?.filter { $0 != "promos" }
        let feeds = try Fixtures.bundle.feeds(locale: "en", names: names) + [FormFixtures.page, Fixtures.feed("promos", cursor: "1", upserts: items, full: true)]
        _ = try store.store.seed(locale: "en", bundleId: "promos", snapshot: Fixtures.bundle.snapshot(locale: "en"), feeds: feeds)
        return store
    }

    static func service(_ store: ContentStore, at now: Date = Fixtures.beforeFestival, blocks: Bool = true, forms: Bool = true) -> PromoService {
        PromoService(store: store, locale: "en", clock: { now }, blocks: blocks, forms: forms)
    }

    static func participants(_ count: Int, headliners: Int = 0, tag: (String, Int)? = nil) -> [ParticipantUpsert] {
        (0..<count).map { i in
            var p: [String: Any] = ["id": "9a470000-0000-4000-8000-\(String(format: "%012d", i + 100))", "kind": "person", "name": "Artist \(i)",
                                    "status": "published", "schemaVersion": 1, "position": i, "rank": i < headliners ? 1 : 2, "updatedAt": "2027-07-01T00:00:00Z"]
            if let (tag, upTo) = tag, i < upTo { p["tagIds"] = [tag] }
            return try! JSONDecoder().decode(ParticipantUpsert.self, from: Fixtures.json(p))
        }
    }
}

/// The promos of a screen: the requests it hands the core, the seed, the links, the dates, the
/// switches and the counts.
@MainActor
final class PromoTests: XCTestCase {
    private let lineupBlock = LineupBlock(id: "l", variant: "directory", props: LineupProps(query: DataQuery(source: .participants)))

    // MARK: The shared vectors

    /// packages/schema/vectors/promos.json through the core the app links: the app draws what the
    /// website and Android draw.
    func testTheSharedVectorsHold() throws {
        let file = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appending(path: "../../../packages/schema/vectors/promos.json")
        let doc = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(contentsOf: file)) as? [String: Any])
        let draws = try XCTUnwrap(doc["draws"] as? [[String: Any]])
        func ms(_ s: String) -> Int64 { StatCounter.ms(EventTime.parse(s)!) }
        let lists: [String: PromoListSlot] = ["lineup": .lineup, "schedule": .schedule, "places": .places, "search": .search, "favorites": .favorites]
        let details: [String: PromoDetailSlot] = ["participant": .participant, "session": .session, "place": .place, "activity": .activity]
        for c in draws {
            let slots: [PromoRequest] = try (c["slots"] as! [[String: Any]]).map { v in
                let s = v["slot"] as! String
                if s == "block" { return .block(promoIds: v["promoIds"] as? [String]) }
                if s == "more" { return .screen(slot: .more) }
                if let list = lists[s] {
                    if let rows = v["rows"] as? Int { return .rows(slot: list, rows: UInt32(rows)) }
                    return .groups(slot: list, groupRows: (v["groups"] as! [Int]).map { UInt32($0) })
                }
                return .detail(slot: try XCTUnwrap(details[s], "a slot the test does not know: \(s)"), targetId: v["targetId"] as! String)
            }
            let items = String(decoding: try JSONSerialization.data(withJSONObject: c["items"]!), as: UTF8.self)
            let got = try drawPromos(items: items, slots: slots, nowMs: ms(c["now"] as! String), seed: (c["seed"] as! NSNumber).uint32Value)
            let expected = c["expected"] as! [String: Any]
            let want = (expected["slots"] as! [[[String: Any]]]).map { $0.map { "\($0["before"]!):\($0["promoId"]!)" } }
            XCTAssertEqual(got.slots.map { $0.map { "\($0.before):\($0.promoId)" } }, want, c["name"] as! String)
            XCTAssertEqual(got.nextChangeMs, (expected["nextChange"] as? String).map(ms), c["name"] as! String)
        }
        XCTAssertGreaterThan(draws.count, 40)
    }

    // MARK: The requests of a screen

    func testALineupAsksForTheRowsItShowsAfterItsFilters() {
        let all = PromoFixtures.participants(30)
        XCTAssertEqual(LineupBlockView.layout([("", "", all)], variant: "directory", columns: 2).shape.request, .rows(slot: .lineup, rows: 30))
        XCTAssertEqual(LineupBlockView.layout([("", "", all)], variant: "list", columns: 2).shape.request, .groups(slot: .lineup, groupRows: [30]),
                       "the poster is never split: a promo above it")

        let searched = LineupBlockView.search(all, query: "artist 1")
        XCTAssertEqual(searched.count, 11, "Artist 1, 10 to 19")
        XCTAssertEqual(LineupBlockView.layout([("", "", searched)], variant: "directory", columns: 2).shape.request, .rows(slot: .lineup, rows: 11))
        let none = LineupBlockView.search(all, query: "nobody")
        XCTAssertEqual(LineupBlockView.layout([("", "", none)], variant: "directory", columns: 2).shape.request, .rows(slot: .lineup, rows: 0),
                       "a list filtered to nothing asks for no promo, and keeps its place")
        let playing = [all[3].id: ["2027-07-10"], all[4].id: ["2027-07-11"]]
        let days = VisitorFilter(id: "day", name: "Day", options: [.init(value: "2027-07-10", label: "Sat 10"), .init(value: "2027-07-11", label: "Sun 11")])
        let byDay = VisitorFilters.apply(all, filters: [days], state: FilterState(picks: ["day": ["2027-07-10"]]),
                                         values: { LineupBlockView.values($0, playingDays: playing, months: false) }, title: nil).kept
        XCTAssertEqual(byDay.map(\.id), [all[3].id])
    }

    func testALineupGridPutsAPromoBeforeALineAndAGroupedOneBeforeAGroup() {
        let all = PromoFixtures.participants(9, headliners: 2)
        // Two headliners each on a line, then lines of two.
        XCTAssertEqual(LineupBlockView.layout([("", "", all)], variant: "grid", columns: 2).shape.request, .groups(slot: .lineup, groupRows: [1, 1, 2, 2, 2, 1]))
        XCTAssertEqual(LineupBlockView.layout([("", "", all)], variant: nil, columns: 1).shape.request, .rows(slot: .lineup, rows: 9), "one column: nobody stands out")

        let tagged = PromoFixtures.participants(9, tag: ("t1", 4))
        var content = ResolvedContent()
        content.tags["t1"] = try! JSONDecoder().decode(TagUpsert.self, from: Fixtures.json(["id": "t1", "kind": "genre", "name": "Rock", "position": 1, "schemaVersion": 1, "updatedAt": "2027-07-01T00:00:00Z"]))
        content.tagOrder = ["t1"]
        var block = lineupBlock
        block.props.groupByTagKind = "genre"
        let groups = LineupBlockView.groups(tagged, block: block, content: content, other: "Other")
        XCTAssertEqual(groups.map(\.label), ["Rock", "Other"])
        XCTAssertEqual(LineupBlockView.layout(groups, variant: "grid", columns: 2).shape.request, .groups(slot: .lineup, groupRows: [4, 5]))
    }

    /// 72 cards take the six promos of 72 rows when the columns divide 12, and otherwise as many as
    /// fit between lines 12 cards apart (packages/schema/vectors/promos.json), as on Android. A line
    /// counted as one row would give one.
    func testAGridsPromosFollowItsCardsNotItsLines() throws {
        let all = PromoFixtures.participants(72)
        let items = String(decoding: try JSONSerialization.data(withJSONObject: [PromoFixtures.item(1, [["slot": "lineup"]]), PromoFixtures.item(2, [["slot": "lineup"]])]), as: UTF8.self)
        for (columns, count) in [1: 6, 2: 6, 3: 6, 4: 6, 5: 5, 6: 6, 7: 6].sorted(by: { $0.key < $1.key }) {
            let shape = LineupBlockView.layout([("", "", all)], variant: "grid", columns: columns).shape
            let starts = shape.units.reduce(into: [0]) { $0.append($0.last! + $1) }
            let request = shape.request
            let drawn = try drawPromos(items: items, slots: [request], nowMs: 0, seed: 5).slots[0].map { Int($0.before) }
            let cards = if case .groups = request { drawn.map { starts[$0] } } else { drawn }
            XCTAssertEqual(cards.count, count, "\(columns) columns")
            XCTAssertEqual(cards.first, 0, "\(columns) columns")
            XCTAssertTrue(cards.allSatisfy { $0 % columns == 0 }, "\(columns) columns: before a line, \(cards)")
            XCTAssertTrue(zip(cards, cards.dropFirst()).allSatisfy { $1 - $0 >= 12 }, "\(columns) columns: 12 cards apart, \(cards)")
        }
    }

    func testPlacesAskForRowsLinesOrGroups() {
        XCTAssertEqual(PlacesBlockView.shape([5], labelled: false, grid: false).request, .rows(slot: .places, rows: 5))
        XCTAssertEqual(PlacesBlockView.shape([5], labelled: false, grid: true).request, .groups(slot: .places, groupRows: [2, 2, 1]))
        XCTAssertEqual(PlacesBlockView.shape([3, 2], labelled: true, grid: true).request, .groups(slot: .places, groupRows: [3, 2]))
    }

    func testTheScheduleAsksForWhatItsFiltersLeaveAndNothingInTheGrid() throws {
        let store = try PromoFixtures.store([])
        let snapshot = try JSONDecoder().decode(LayoutSnapshot.self, from: Fixtures.bundle.snapshot(locale: "en"))
        let content = Resolver.resolve(snapshot: snapshot, store: store.store, locale: "en", now: Fixtures.beforeFestival)
        let event = EventInfo(snapshot.event)
        let block = try XCTUnwrap(snapshot.screens.flatMap(\.blocks).compactMap { if case .schedule(let b) = $0, b.id == "fx-schedule-by-day" { b } else { nil } }.first)
        let filters = ScheduleFilters()
        let mode = filters.mode
        defer { filters.mode = mode }
        func shape(fillsScreen: Bool, favorites: Set<String>? = nil, block: ScheduleBlock = block) -> (ScheduleData, PromoRequest) {
            let data = ScheduleData(block: block, fillsScreen: fillsScreen, filters: filters, content: content, event: event, now: Fixtures.beforeFestival, favorites: favorites)
            let groups = data.scoped ? [] : ScheduleData.groups(data.shown, by: block.props.groupBy, event: event, content: content, locale: Locale(identifier: "en"), other: "-")
            return (data, ScheduleBody.shape(data, groups: groups).request)
        }

        // A block among others: a group per day.
        let (all, byDay) = shape(fillsScreen: false)
        let days = ScheduleData.groups(all.shown, by: .day, event: event, content: content, locale: Locale(identifier: "en"), other: "-")
        XCTAssertGreaterThan(days.count, 1)
        XCTAssertEqual(byDay, .groups(slot: .schedule, groupRows: days.map { UInt32($0.sessions.count) }))

        // The screen that is the schedule: one day, a unit per timed session and one for those without a time.
        let (day, scoped) = shape(fillsScreen: true)
        XCTAssertTrue(day.scoped)
        let timed = day.shown.filter { day.day(of: $0) != nil && $0.startsAt != nil }.count
        let untimed = day.shown.filter { $0.startsAt == nil }.count
        XCTAssertEqual(scoped, PromoListShape(slot: .schedule, units: Array(repeating: 1, count: timed) + (untimed > 0 ? [untimed] : [])).request)
        XCTAssertLessThan(day.shown.count, all.shown.count, "the rows of the day shown, not of the query")

        // Favorites only, with none: nothing shows, no promo.
        filters.favoritesOnly = true
        XCTAssertEqual(shape(fillsScreen: false, favorites: []).1, .rows(slot: .schedule, rows: 0))
        filters.favoritesOnly = false

        // The timetable's grid has none; its list has.
        var timetable = block
        timetable.variant = "timetable"
        filters.mode = .grid
        XCTAssertEqual(shape(fillsScreen: false, block: timetable).1, .rows(slot: .schedule, rows: 0), "the grid keeps the list's place")
        filters.mode = .list
        XCTAssertNotEqual(shape(fillsScreen: false, block: timetable).1, .rows(slot: .schedule, rows: 0))
    }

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

    /// A request's index in the call is part of its random stream: one showing of a screen hands
    /// the core the same requests in the same order whatever its filters, search and presentation
    /// leave, so a list filtered to nothing does not move the slots after it onto other streams.
    func testAListFilteredToNothingKeepsItsPlaceAndTheSlotsAfterItTheirPromos() async throws {
        let store = try PromoFixtures.store((1...6).map { PromoFixtures.item($0, [["slot": "block"], ["slot": "lineup"]]) })
        let all = PromoFixtures.participants(30)
        var content = ResolvedContent()
        content.blocks["l"] = .participants(all)
        let blocks: [Block] = [.lineup(lineupBlock), .promo(PromoBlock(id: "p", props: PromoProps()))]
        let service = PromoFixtures.service(store)
        let board = PromoBoard()
        board.configure(service: service, order: PromoSlots.order(blocks, content: content, moment: MomentState(moment: .before)),
                        fixed: PromoSlots.requests(blocks, service: service))
        func shown(_ query: String) -> PromoListShape {
            let rows = LineupBlockView.search(all, query: query)
            return LineupBlockView.layout([("", "", rows)], variant: "directory", columns: 2).shape
        }
        for _ in 0..<20 {
            board.begin()
            board.list("l", shown("").request)
            await board.settled()
            let requests = board.drawn.map(\.key)
            let promo = board.cards("p")
            XCTAssertEqual(promo.count, 1)

            board.list("l", shown("nobody").request)
            await board.settled()
            XCTAssertEqual(board.drawn.map(\.key), requests, "the empty list keeps its place in the call")
            XCTAssertEqual(board.cards("l"), [])
            XCTAssertEqual(board.cards("p"), promo, "the block below it shows what it showed")

            board.list("l", shown("").request)
            await board.settled()
            XCTAssertEqual(board.cards("p"), promo)
        }
    }

    func testTwoPromoBlocksShowTwoPromosAndOneWithoutCandidateShowsNothing() async throws {
        let store = try PromoFixtures.store([PromoFixtures.item(1, [["slot": "block"]]), PromoFixtures.item(2, [["slot": "block"]])])
        let board = PromoBoard()
        let fixed: [String: PromoRequest] = ["a": .block(promoIds: nil), "b": .block(promoIds: nil), "c": .block(promoIds: [PromoFixtures.id(9)])]
        board.configure(service: PromoFixtures.service(store), order: ["a", "b", "c"], fixed: fixed)
        await board.settled()
        XCTAssertEqual(Set(board.cards("a").map(\.promoId) + board.cards("b").map(\.promoId)), [PromoFixtures.id(1), PromoFixtures.id(2)])
        XCTAssertEqual(board.cards("c"), [])
        let block = Block.promo(PromoBlock(id: "c", props: PromoProps(promoIds: [PromoFixtures.id(9)])))
        XCTAssertFalse(BlockRegistry.hasContent(block, content: ResolvedContent(), moment: MomentState(moment: .before), now: Fixtures.beforeFestival, promos: board))
        XCTAssertTrue(BlockRegistry.hasContent(.promo(PromoBlock(id: "a", props: PromoProps())), content: ResolvedContent(), moment: MomentState(moment: .before),
                                               now: Fixtures.beforeFestival, promos: board))
    }

    // MARK: The seed

    func testTheSeedIsKeptWhileTheScreenStaysAndNewWhenItComesBack() async throws {
        let store = try PromoFixtures.store((1...6).map { PromoFixtures.item($0, [["slot": "block"], ["slot": "lineup"]]) })
        let board = PromoBoard()
        board.configure(service: PromoFixtures.service(store), order: ["a", "l"], fixed: ["a": .block(promoIds: nil)])
        board.begin()
        let seed = board.seed
        board.list("l", PromoListShape.rows(.lineup, 40).request)
        await board.settled()
        let first = board.cards("a")

        // A sync or a filter changes the rows: the same seed, the block's promo where it was.
        board.list("l", PromoListShape.rows(.lineup, 25).request)
        await board.settled()
        XCTAssertEqual(board.seed, seed)
        XCTAssertEqual(board.cards("a"), first)
        XCTAssertEqual(board.cards("l").count, 2)

        // Away and back: a new seed.
        board.end()
        board.begin()
        XCTAssertNotEqual(board.seed, seed)
    }

    // MARK: Links

    func testALinkOpensWhereItsKindLeads() async throws {
        let participant = "9a470000-0000-4000-8000-000000000001"
        let items = [
            PromoFixtures.item(1, [["slot": "block"]], link: ["kind": "url", "url": "https://brasserie.example/festival"]),
            PromoFixtures.item(2, [["slot": "block"]], link: ["kind": "entity", "entity": "participant", "id": participant]),
            PromoFixtures.item(3, [["slot": "block"]], link: ["kind": "form", "formId": FormFixtures.formId]),
            PromoFixtures.item(4, [["slot": "block"]]),
            PromoFixtures.item(5, [["slot": "block"]], link: ["kind": "entity", "entity": "participant", "id": "9a470000-0000-4000-8000-000000000999"]),
        ]
        let store = try PromoFixtures.store(items)
        func links(forms: Bool) -> [ResolvedLink.Destination?] {
            let requests = (1...5).map { PromoRequest.block(promoIds: [PromoFixtures.id($0)]) }
            let drawn = PromoLoader.load(store: store.store, locale: "en", requests: requests, nowMs: StatCounter.ms(Fixtures.beforeFestival), seed: 7, forms: forms)
            return drawn.slots.map { $0.first?.link?.destination }
        }
        XCTAssertEqual(links(forms: true), [
            .browser(URL(string: "https://brasserie.example/festival")!), .route(.participant(participant)), .route(.form(FormFixtures.formId)), nil, nil,
        ])
        XCTAssertEqual(links(forms: false)[2], nil, "block:form@1 off: the form does not open")
    }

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

    // MARK: Dates

    func testDatesStartAndStopAPromoOnTime() throws {
        let store = try PromoFixtures.store([PromoFixtures.item(1, [["slot": "lineup"]], startsAt: "2027-07-10T10:00:00Z", endsAt: "2027-07-10T12:00:00Z")])
        func draw(_ at: String) -> PromoLoader.Result {
            PromoLoader.load(store: store.store, locale: "en", requests: [.rows(slot: .lineup, rows: 5)], nowMs: StatCounter.ms(EventTime.parse(at)!), seed: 1, forms: true)
        }
        let before = draw("2027-07-10T09:59:59Z")
        XCTAssertEqual(before.slots, [[]])
        XCTAssertEqual(before.nextChangeMs, StatCounter.ms(EventTime.parse("2027-07-10T10:00:00Z")!))
        let during = draw("2027-07-10T10:00:00Z")
        XCTAssertEqual(during.slots.map { $0.map(\.promoId) }, [[PromoFixtures.id(1)]], "from its start")
        XCTAssertEqual(during.nextChangeMs, StatCounter.ms(EventTime.parse("2027-07-10T12:00:00Z")!))
        let after = draw("2027-07-10T12:00:00Z")
        XCTAssertEqual(after.slots, [[]], "until its end, excluded")
        XCTAssertNil(after.nextChangeMs)
    }

    func testTheBoardDrawsAgainWhenAPromoStartsWhileTheScreenStays() async throws {
        // Whole seconds, as the feed's dates.
        let start = Date(timeIntervalSince1970: (Date().timeIntervalSince1970 + 1.5).rounded(.up))
        let store = try PromoFixtures.store([PromoFixtures.item(1, [["slot": "block"]], startsAt: EventTime.iso(start))])
        let board = PromoBoard()
        board.configure(service: PromoService(store: store, locale: "en", clock: { Date() }), order: ["a"], fixed: ["a": .block(promoIds: nil)])
        board.begin()
        await board.settled()
        XCTAssertEqual(board.cards("a"), [], "not yet")
        for _ in 0..<80 where board.cards("a").isEmpty { try await Task.sleep(for: .milliseconds(50)) }
        XCTAssertEqual(board.cards("a").map(\.promoId), [PromoFixtures.id(1)], "on time, with nothing else happening")
    }

    func testAListThatShowsAFewOfItsItemsHoldsNoSlot() throws {
        let store = try PromoFixtures.store([PromoFixtures.item(1, [["slot": "lineup"], ["slot": "schedule"]])])
        let sessions = { (id: String, when: QueryWhen?, limit: Int?) in
            Block.schedule(ScheduleBlock(id: id, props: ScheduleProps(query: DataQuery(source: .sessions, filter: DataQueryFilter(when: when), limit: limit))))
        }
        let blocks: [Block] = [
            .lineup(LineupBlock(id: "preview", variant: "grid", props: LineupProps(query: DataQuery(source: .participants, limit: 6)))),
            sessions("now", .now, nil),
            sessions("next", .next, 5),
            sessions("today", .today, nil),
            .lineup(lineupBlock),
        ]
        XCTAssertEqual(PromoSlots.order(blocks, content: ResolvedContent(), moment: MomentState(moment: .during)), ["today", "l"])
        XCTAssertEqual(Set(PromoSlots.requests(blocks, service: PromoFixtures.service(store)).keys), ["today", "l"])
    }

    // MARK: Switches

    func testTheSwitches() async throws {
        let store = try PromoFixtures.store([PromoFixtures.item(1, [["slot": "block"], ["slot": "lineup"]])])
        let blocksOff = PromoService.make(KillSwitches(["block:promo@1"]), store: store, locale: "en", formPages: true, clock: { Date() })
        XCTAssertFalse(blocksOff.blocks)
        XCTAssertTrue(blocksOff.forms)
        XCTAssertFalse(PromoService.make(KillSwitches(["block:form@1"]), store: store, locale: "en", formPages: true, clock: { Date() }).forms)
        XCTAssertFalse(PromoService.make(KillSwitches(), store: store, locale: "en", formPages: false, clock: { Date() }).forms, "no address for the forms' pages")
        let blocks: [Block] = [.promo(PromoBlock(id: "a", props: PromoProps()))]
        XCTAssertEqual(PromoSlots.requests(blocks, service: blocksOff), [:], "block:promo@1: no block draws")
        XCTAssertEqual(PromoSlots.requests(blocks, service: nil), [:])

        // Without a service the board shows nothing, and stops showing what it showed.
        let board = PromoBoard()
        board.configure(service: PromoFixtures.service(store), order: ["a"], fixed: ["a": .block(promoIds: nil)])
        await board.settled()
        XCTAssertEqual(board.cards("a").count, 1)
        board.configure(service: nil, order: ["a"], fixed: ["a": .block(promoIds: nil)])
        await board.settled()
        XCTAssertEqual(board.shown, [:])
    }

    // MARK: Counting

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

    /// A promo on screen for longer than the dwell earns its impression once its picture is there,
    /// and none while only the fill that holds its place shows (offline, a picture that fails).
    func testAPromoWhosePictureNeverLoadedEarnsNoImpression() async throws {
        let picture = UIGraphicsImageRenderer(size: CGSize(width: 12, height: 4)).image { ctx in
            UIColor.red.setFill()
            ctx.fill(CGRect(x: 0, y: 0, width: 12, height: 4))
        }
        let held = "https://media.example/promo-\(UUID().uuidString)"
        for width in MediaVariants.widths { await ImageCache.shared.keep(picture, for: URL(string: "\(held)/w\(width).webp")!) }

        func impressions(_ url: String) async throws -> Int {
            let store = try Self.countingStore()
            let stats = StatCounter(store: store)
            let card = PromoCard(promoId: PromoFixtures.id(1), before: 0, image: PromoImage(id: "m", url: url, width: 1200, height: 360))
            // Drawn once the screen's scope is there, as a promo comes after its screen's draw.
            let view = Later { PromoView(card: card, slot: .block) }
                .impressionScope()
                .environment(\.stats, stats)
                .environment(\.scenePhase, .active)
            let window = UIWindow(frame: CGRect(x: 0, y: 0, width: 390, height: 800))
            window.rootViewController = UIHostingController(rootView: view)
            window.makeKeyAndVisible()
            try await Task.sleep(for: .milliseconds(1600))
            await stats.flush()
            window.isHidden = true
            return try Self.drained(store)["impression/promo/\(PromoFixtures.id(1))"] ?? 0
        }
        // Not a web address: the load fails at once, as offline.
        let missing = try await impressions(FileManager.default.temporaryDirectory.appending(path: "missing-\(UUID().uuidString)").absoluteString)
        XCTAssertEqual(missing, 0, "a grey box is no impression")
        let loaded = try await impressions(held)
        XCTAssertEqual(loaded, 1)
    }

    func testAnImpressionIsRecordedByPromoAndBySlot() async throws {
        let store = try Self.countingStore()
        let stats = StatCounter(store: store)
        stats.impression(promo: "9B0A0000-0000-4000-8000-000000000001", slot: .participant)
        await stats.flush()
        let counts = try Self.drained(store)
        XCTAssertEqual(counts["impression/promo/9b0a0000-0000-4000-8000-000000000001"], 1)
        XCTAssertEqual(counts["impression/promo_slot/9b0a0000-0000-4000-8000-000000000001:participant"], 1)
    }

    func testVoiceOverReadsTheImagesAltTextAlone() {
        let image = PromoImage(id: "3ed1a000-0000-4000-8000-000000000011", url: "https://api.example/m", width: 1200, height: 360, alt: " Brasserie du Coin ")
        var card = PromoCard(promoId: PromoFixtures.id(1), before: 0, image: image, link: ResolvedLink(title: "Win two passes", destination: .route(.form("f"))))
        XCTAssertEqual(PromoView.spoken(card), "Brasserie du Coin", "no label before it")
        card.image.alt = nil
        XCTAssertEqual(PromoView.spoken(card), "Win two passes", "without alt text a link still names its button")
        card.link = nil
        XCTAssertNil(PromoView.spoken(card), "neither: decoration")
    }

    // MARK: The app's own screens

    func testSearchAsksForItsMessageAsOneRowAndItsResultsByGroup() {
        let groups = [SearchView.ResultGroup(id: "participants", hits: []), SearchView.ResultGroup(id: "sessions", hits: [])]
        XCTAssertEqual(SearchView.shown(text: " ", searched: "", groups: 0), .start)
        XCTAssertEqual(SearchView.shown(text: "lak", searched: "lak", groups: 0), .noResults)
        XCTAssertEqual(SearchView.shown(text: "lak", searched: "la", groups: 0), .searching)
        XCTAssertEqual(SearchView.shown(text: "lak", searched: "la", groups: 2), .results, "the last results stay while the next search runs")
        XCTAssertEqual(SearchView.promoRequest(.start, groups: []), .rows(slot: .search, rows: 1))
        XCTAssertEqual(SearchView.promoRequest(.noResults, groups: []), .rows(slot: .search, rows: 1))
        XCTAssertNil(SearchView.promoRequest(.searching, groups: []), "nothing shows: the last request stays")
        var full = groups
        full[0].hits = Array(repeating: .faq(try! JSONDecoder().decode(FaqUpsert.self, from: Fixtures.json(
            ["id": "fa000000-0000-4000-8000-000000000001", "question": "Q", "answer": "A", "position": 1, "status": "published", "schemaVersion": 1, "updatedAt": "2027-07-01T00:00:00Z"]))), count: 3)
        full[1].hits = Array(full[0].hits.prefix(2))
        XCTAssertEqual(SearchView.promoRequest(.results, groups: full), .groups(slot: .search, groupRows: [3, 2]))
    }

    func testFavoritesAskForTheirDaysThenPeopleThenPlacesAndTheMessageAsOneRow() {
        XCTAssertEqual(FavoritesView.promoRequest(days: [3, 2], people: 4, places: 1), .groups(slot: .favorites, groupRows: [3, 2, 4, 1]))
        XCTAssertEqual(FavoritesView.promoRequest(days: [], people: 2, places: 0), .groups(slot: .favorites, groupRows: [2]), "what does not show is left out")
        XCTAssertEqual(FavoritesView.promoRequest(days: [], people: 0, places: 0), .rows(slot: .favorites, rows: 1))
    }

    func testTheAppsScreensSlotsDrawAndKeepTheirSeedAsTheQueryChanges() async throws {
        let store = try PromoFixtures.store([
            PromoFixtures.item(1, [["slot": "search"]]), PromoFixtures.item(2, [["slot": "search"]]), PromoFixtures.item(3, [["slot": "search"]]),
            PromoFixtures.item(4, [["slot": "favorites"]]), PromoFixtures.item(5, [["slot": "more"], ["slot": "block"]]),
        ])
        let search = PromoBoard()
        search.configure(service: PromoFixtures.service(store), order: [SearchView.promoKey], fixed: [SearchView.promoKey: .rows(slot: .search, rows: 1)])
        search.begin()
        let seed = search.seed
        await search.settled()
        let above = try XCTUnwrap(search.cards(SearchView.promoKey).first)
        XCTAssertEqual(above.before, 0)
        XCTAssertTrue([1, 2, 3].map(PromoFixtures.id).contains(above.promoId))
        // Typing: results come, the seed stays, and the promo above the message is the one above
        // the first group.
        search.list(SearchView.promoKey, .groups(slot: .search, groupRows: [8, 3, 5]))
        await search.settled()
        XCTAssertEqual(search.seed, seed)
        XCTAssertEqual(search.cardsByUnit(SearchView.promoKey)[0]?.promoId, above.promoId)
        search.list(SearchView.promoKey, .rows(slot: .search, rows: 1))
        await search.settled()
        XCTAssertEqual(search.cards(SearchView.promoKey).first?.promoId, above.promoId)

        let favorites = PromoBoard()
        favorites.configure(service: PromoFixtures.service(store), order: [FavoritesView.promoKey], fixed: [FavoritesView.promoKey: .rows(slot: .favorites, rows: 1)])
        await favorites.settled()
        XCTAssertEqual(favorites.cards(FavoritesView.promoKey).map(\.promoId), [PromoFixtures.id(4)])

        let more = PromoBoard()
        more.configure(service: PromoFixtures.service(store), order: [MoreView.promoKey], fixed: [MoreView.promoKey: .screen(slot: .more)])
        await more.settled()
        XCTAssertEqual(more.cards(MoreView.promoKey).map(\.promoId), [PromoFixtures.id(5)])
        XCTAssertEqual(more.cards(MoreView.promoKey).first?.before, 0)

        // Without a service none of them draws.
        more.configure(service: nil, order: [MoreView.promoKey], fixed: [MoreView.promoKey: .screen(slot: .more)])
        await more.settled()
        XCTAssertEqual(more.shown, [:])
    }

    func testTheAppsScreensCountUnderTheirSlots() async throws {
        let store = try Self.countingStore()
        let stats = StatCounter(store: store)
        let id = "9B0A0000-0000-4000-8000-000000000001"
        stats.impression(promo: id, slot: .search)
        stats.click(promo: id, slot: .favorites)
        stats.impression(promo: id, slot: .more)
        await stats.flush()
        let counts = try Self.drained(store)
        XCTAssertEqual(counts["impression/promo/9b0a0000-0000-4000-8000-000000000001"], 2)
        XCTAssertEqual(counts["impression/promo_slot/9b0a0000-0000-4000-8000-000000000001:search"], 1)
        XCTAssertEqual(counts["click/promo_slot/9b0a0000-0000-4000-8000-000000000001:favorites"], 1)
        XCTAssertEqual(counts["impression/promo_slot/9b0a0000-0000-4000-8000-000000000001:more"], 1)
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

/// `content` a moment after it appears.
private struct Later<Content: View>: View {
    @ViewBuilder let content: () -> Content
    @State private var shown = false

    var body: some View {
        Color.clear
            .overlay(alignment: .top) { if shown { content() } }
            .task {
                try? await Task.sleep(for: .milliseconds(50))
                shown = true
            }
    }
}
