import OpenodeonCore
import XCTest
@testable import Openodeon

/// Another edition in the app: the round that reads its feeds, and a block drawn in it.
@MainActor
final class EditionTests: XCTestCase {
    private nonisolated static let past = "ed000000-0000-4000-8000-000000002025"
    private nonisolated static let gone = "ed000000-0000-4000-8000-000000002000"
    private nonisolated static let oldBand = "9a470000-0000-4000-8000-000000002025"
    private nonisolated static let back = "9a470000-0000-4000-8000-000000000001"
    private nonisolated static let lake = "91ace000-0000-4000-8000-000000002025"
    private nonisolated static let lateSet = "5e550000-0000-4000-8000-000000002025"
    private nonisolated static let backSet = "5e550000-0000-4000-8000-000000002026"

    override func tearDown() {
        StubProtocol.handler = nil
        super.tearDown()
    }

    /// The bundled snapshot with a screen of the 2025 edition, held in London: its lineup, its
    /// programme, and a lineup of an edition the event no longer has.
    private nonisolated static func snapshot() throws -> (name: String, data: Data) {
        var object = try JSONSerialization.jsonObject(with: Fixtures.bundle.snapshot(locale: "en")) as! [String: Any]
        var event = object["event"] as! [String: Any]
        event["editions"] = [
            past: ["name": "Fest 2025", "timeZone": "Europe/London", "dayStartsAt": "06:00", "startsOn": "2025-07-04", "endsOn": "2025-07-06"],
        ]
        object["event"] = event
        func lineup(_ id: String, _ edition: String?) -> [String: Any] {
            var query: [String: Any] = ["source": "participants", "sort": "position"]
            if let edition { query["edition"] = edition }
            return ["id": id, "type": "lineup@1", "props": ["query": query, "showDays": true]]
        }
        var screens = object["screens"] as! [[String: Any]]
        screens.append(["id": "archive", "title": "Last time", "blocks": [
            lineup("past-lineup", past),
            ["id": "past-programme", "type": "schedule@1", "props": ["query": ["source": "sessions", "sort": "start", "edition": past]]],
            lineup("gone-lineup", gone),
            lineup("now-lineup", nil),
        ]])
        object["screens"] = screens
        let data = try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
        return (ContentStore.sha256(data), data)
    }

    /// What the server serves of the 2025 edition: a band of its own and one that is back this
    /// year, a stage, and a set after midnight.
    private nonisolated static func pastFeed(_ feed: String, since: String?) -> Data {
        let stamp: [String: Any] = ["schemaVersion": 1, "updatedAt": "2026-01-01T00:00:00Z"]
        let upserts: [[String: Any]]
        switch feed {
        case "participants":
            upserts = [
                ["id": oldBand, "kind": "group", "name": "The Old Band", "position": 1],
                ["id": back, "kind": "group", "name": "Les Étoiles", "position": 2],
            ]
        case "places":
            upserts = [["id": lake, "kind": "stage", "name": "Lake stage", "position": 1]]
        case "sessions":
            upserts = [
                // 01:30 in London on the 5th: the festival day of the 4th.
                ["id": lateSet, "startsAt": "2025-07-05T00:30:00Z", "endsAt": "2025-07-05T01:30:00Z",
                 "participants": [["participantId": oldBand, "billing": "headliner"]], "title": "The Old Band", "placeId": lake, "position": 1, "status": "published"],
                ["id": backSet, "startsAt": "2025-07-05T19:00:00Z", "endsAt": "2025-07-05T20:00:00Z",
                 "participants": [["participantId": back, "billing": "headliner"]], "title": "Les Étoiles", "placeId": lake, "position": 2, "status": "published"],
            ]
        default:
            upserts = []
        }
        return Fixtures.feed(feed, cursor: (since ?? "") + "7", upserts: since == nil ? upserts.map { $0.merging(stamp) { a, _ in a } } : [], full: since == nil)
    }

    /// Serves `snapshot` and the feeds of both editions.
    private nonisolated static func serve(_ snapshot: (name: String, data: Data), heads: [String: String]? = nil) {
        StubProtocol.handler = { request in
            let q = Fixtures.query(request)
            switch request.url!.path {
            case "/v1/snapshots/current": return .init(body: Fixtures.pointer(snapshot.name, heads: heads))
            case "/v1/snapshots/\(snapshot.name)": return .init(body: snapshot.data)
            case let path where path.hasPrefix("/v1/feeds/"):
                let feed = String(path.dropFirst(10))
                if q["edition"] == past { return .init(body: pastFeed(feed, since: q["since"])) }
                return .init(body: Fixtures.feed(feed, cursor: (q["since"] ?? "") + "1", full: q["since"] == nil))
            default: return nil
            }
        }
    }

    private nonisolated static func feedRequests(edition: String) -> [String] {
        StubProtocol.requests.filter { $0.url!.path.hasPrefix("/v1/feeds/") && Fixtures.query($0)["edition"] == edition }
            .map { String($0.url!.path.dropFirst(10)) }
    }

    private func synced() async throws -> (ContentStore, AppModel) {
        let store = try Fixtures.store()
        let model = try Fixtures.model(store, syncer: Fixtures.syncer(store))
        await model.start()
        Self.serve(try Self.snapshot())
        await model.sync()
        return (store, model)
    }

    func testARoundReadsTheFeedsOfAListedEditionByCursorAndHoldsThemUnderItsName() async throws {
        let (store, model) = try await synced()
        let asked = Set(Self.feedRequests(edition: Self.past))
        XCTAssertEqual(asked, ["sessions", "activities", "participants", "places", "partners", "promos", "articles", "faqs", "maps", "map-features"],
                       "the feeds that differ by edition, and none of those every edition shares")
        XCTAssertTrue(Self.feedRequests(edition: Self.gone).isEmpty, "an edition the snapshot does not list is never asked for")
        XCTAssertFalse(StubProtocol.requests.contains { $0.url!.path == "/v1/live" })
        let held = editionFeed(feed: "participants", edition: Self.past)
        XCTAssertEqual(held, "participants@\(Self.past)")
        XCTAssertEqual(try store.store.count(locale: "en", collection: held), 2)
        XCTAssertEqual(editionFeed(feed: "tags", edition: Self.past), "tags", "a feed every edition shares has one name")
        XCTAssertEqual(try store.store.editions(locale: "en").map(\.id), [Self.past])
        XCTAssertFalse(model.isOffline)

        // The pointer's heads are the snapshot's edition's: at its head or not, a listed
        // edition's feed is read from its own cursor.
        let cursor = try XCTUnwrap(try store.store.since(locale: "en", collection: held))
        var heads: [String: String] = [:]
        for feed in model.feedPlan() { heads[feed] = try store.store.since(locale: "en", collection: feed) }
        Self.serve(try Self.snapshot(), heads: heads)
        await model.sync()
        let again = StubProtocol.requests.filter { $0.url!.path == "/v1/feeds/participants" }.map { Fixtures.query($0) }
        XCTAssertEqual(again.map { $0["edition"] }, [Self.past], "the snapshot's own lineup is at its head and is not read")
        XCTAssertEqual(again.first?["since"], cursor)
    }

    func testABlockThatNamesAListedEditionShowsItsItemsInItsZone() async throws {
        let (_, model) = try await synced()
        let content = model.content
        XCTAssertEqual(content.participants("past-lineup").map(\.name), ["The Old Band", "Les Étoiles"])
        XCTAssertFalse(content.participants("now-lineup").contains { $0.id == Self.oldBand })
        XCTAssertEqual(content.sessions("past-programme").map(\.id), [Self.lateSet, Self.backSet])

        // The lookups of its rows are that edition's: its stage, and when its bands played.
        XCTAssertNil(content.places[Self.lake], "the snapshot's edition has no such stage")
        let scoped = try XCTUnwrap(content.scoped(to: Self.past))
        XCTAssertEqual(scoped.places[Self.lake]?.name, "Lake stage")
        XCTAssertEqual(scoped.scopedEdition, Self.past)
        XCTAssertEqual(scoped.tags, content.tags, "tags are the same in every edition")
        let scope = try XCTUnwrap(content.editions[Self.past])
        XCTAssertEqual(scope.event.timeZoneId, "Europe/London")
        XCTAssertEqual(scope.event.editionName, "Fest 2025")
        XCTAssertEqual(scope.event.editionId, Self.past)
        // A set at 01:30 in London belongs to the evening before, by that edition's day start.
        XCTAssertEqual(scoped.playingDays[Self.oldBand], ["2025-07-04"])
        XCTAssertEqual(scoped.performances[Self.oldBand]?.first?.placeId, Self.lake)
        XCTAssertNil(content.playingDays[Self.oldBand])
        XCTAssertEqual(model.event.timeZoneId, "Europe/Paris")
        XCTAssertNil(model.event.editionName)
    }
}
