// The offline store through the Swift bindings: seeding from the iOS bundle, feed pages and a
// `StoreError` crossing the boundary. crates/store/tests runs the rest.
import CryptoKit
import Foundation
import OpenodeonCore
import XCTest

private let repo = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../..")

private func json(_ value: Any) throws -> String {
    String(decoding: try JSONSerialization.data(withJSONObject: value, options: [.fragmentsAllowed]), as: UTF8.self)
}

private func parse(_ s: String) throws -> Any {
    try JSONSerialization.jsonObject(with: Data(s.utf8), options: [.fragmentsAllowed])
}

private func ids(_ s: String) throws -> [String] {
    (try parse(s) as! [[String: Any]]).map { $0["id"] as! String }
}

private func sha256(_ data: Data) -> String {
    SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
}

private func page(_ collection: String, _ cursor: String, _ upserts: [[String: Any]], _ tombstones: [[String: Any]] = []) throws -> Data {
    Data(try json(["proto": 1, "collection": collection, "cursor": cursor, "upserts": upserts, "tombstones": tombstones]).utf8)
}

private let ctx = #"{"now":"2027-07-09T12:00:00Z","timeZone":"Europe/Paris","dayStartsAt":"06:00"}"#

final class StoreTests: XCTestCase {
    private var dir: URL!

    override func setUpWithError() throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent("store-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }

    override func tearDownWithError() throws {
        try? FileManager.default.removeItem(at: dir)
    }

    private func open() throws -> Store {
        try Store.open(path: dir.appendingPathComponent("event.sqlite").path)
    }

    func testSeedsFromTheBundleAndAppliesPages() throws {
        let store = try open()
        XCTAssertNil(store.recovery())
        let bundle = repo.appendingPathComponent("apps/ios/Bundle")
        for locale in ["en", "fr"] {
            let snapshot = try Data(contentsOf: bundle.appendingPathComponent("\(locale)/snapshot.json"))
            let sessions = try Data(contentsOf: bundle.appendingPathComponent("\(locale)/sessions.json"))
            XCTAssertTrue(try store.seed(locale: locale, bundleId: "1", snapshot: snapshot, feeds: [sessions]))
            XCTAssertFalse(try store.seed(locale: locale, bundleId: "1", snapshot: snapshot, feeds: [sessions]))
            XCTAssertEqual(try store.snapshot(locale: locale)?.data, snapshot)
            XCTAssertEqual(try store.snapshotName(locale: locale), sha256(snapshot))
            let feed = try JSONSerialization.jsonObject(with: sessions) as! [String: Any]
            XCTAssertEqual(try store.since(locale: locale, collection: "sessions"), feed["cursor"] as? String)
            XCTAssertEqual(Int(try store.count(locale: locale, collection: "sessions")), (feed["upserts"] as! [Any]).count)
        }

        let edition = try store.edition(locale: "en")
        let since = try store.since(locale: "en", collection: "sessions")
        let id = "5e550000-0000-4000-8000-000000000001"
        // The cursors after the bundle's, whatever content it was refreshed with.
        let next = increment(try XCTUnwrap(since)), after = increment(next)
        let applied = try store.applyFeed(
            locale: "en", edition: edition, since: since,
            page: page("sessions", next, [], [["id": id, "deletedAt": "2027-01-01T00:00:00Z"]]))
        XCTAssertTrue(applied.changed && applied.done && !applied.ignored && !applied.refilling)
        XCTAssertEqual(applied.since, next)
        XCTAssertGreaterThan(store.feedRevision(locale: "en", collection: "sessions"), 0)
        XCTAssertFalse(try ids(store.query(locale: "en", query: #"{"source":"sessions"}"#, context: ctx)).contains(id))
        XCTAssertTrue(try ids(store.query(locale: "fr", query: #"{"source":"sessions"}"#, context: ctx)).contains(id))
        XCTAssertThrowsError(try store.applyFeed(locale: "en", edition: edition, since: nil, page: Data("{}".utf8))) { error in
            guard case StoreError.InvalidInput = error else { return XCTFail("unexpected \(error)") }
        }
        // A page in another protocol than this build's.
        let proto2 = Data(try json(["proto": 2, "collection": "sessions", "cursor": after, "upserts": [], "tombstones": []]).utf8)
        XCTAssertThrowsError(try store.applyFeed(locale: "en", edition: edition, since: applied.since, page: proto2)) { error in
            guard case StoreError.Protocol = error else { return XCTFail("unexpected \(error)") }
        }
        // A page requested for another edition than the stored snapshot's is ignored.
        let other = try store.applyFeed(locale: "en", edition: "another", since: nil, page: page("sessions", "1", []))
        XCTAssertTrue(other.ignored && !other.changed)
        XCTAssertEqual(try store.since(locale: "en", collection: "sessions"), next)
    }

    /// A cursor's digits plus one.
    private func increment(_ cursor: String) -> String {
        var digits = Array(cursor)
        var i = digits.count - 1
        while i >= 0 {
            if digits[i] == "9" { digits[i] = "0"; i -= 1; continue }
            digits[i] = Character(String(digits[i].wholeNumberValue! + 1))
            return String(digits)
        }
        return "1" + String(digits)
    }

    /// Another edition the snapshot lists: its feeds under `<feed>@<id>`, a query that names it,
    /// and where an item is found.
    func testHoldsAnotherEditionTheSnapshotLists() throws {
        let store = try open()
        let snapshot = Data(try json([
            "proto": 1, "schemaVersion": 1, "locale": "en", "capsHash": String(repeating: "0", count: 64),
            "minSupportedBuild": 0, "recommendedBuild": 0, "strings": [:] as [String: String], "screens": [] as [Any],
            "event": [
                "id": "e0000000-0000-4000-8000-000000000001", "perpetual": false, "timeZone": "Europe/Paris",
                "dayStartsAt": "00:00", "defaultLocale": "en", "enabledLocales": ["en"],
                "editionId": "ed000000-0000-4000-8000-000000002027",
                "editions": ["ed000000-0000-4000-8000-000000002026": [
                    "name": "Fest 2026", "timeZone": "Pacific/Auckland", "dayStartsAt": "06:00", "startsOn": "2026-07-03",
                ]],
            ] as [String: Any],
        ]).utf8)
        _ = try store.putSnapshot(locale: "en", name: sha256(snapshot), data: snapshot)
        let past = "ed000000-0000-4000-8000-000000002026"
        XCTAssertEqual(try store.editions(locale: "en"), [StoreEdition(
            id: past, name: "Fest 2026", timeZone: "Pacific/Auckland", dayStartsAt: "06:00", startsOn: "2026-07-03", endsOn: nil)])

        // The round's plan names the feed to ask for, the edition to ask it of and the name it is held under.
        let plan = planEditionFeeds(
            needed: ["sessions", "collection:stands"], editions: [past],
            request: SyncRequest(pointer: true, feeds: nil, linked: []), snapshotChanged: false)
        XCTAssertEqual(plan.first, EditionFeed(edition: past, feed: "sessions", name: "sessions@\(past)"))
        XCTAssertEqual(plan.last?.name, "collection:stands@\(past)")
        XCTAssertEqual(editionFeed(feed: "sessions", edition: past), "sessions@\(past)")
        XCTAssertEqual(editionFeed(feed: "media", edition: past), "media")
        XCTAssertEqual(splitEditionFeed(name: "sessions@\(past)"), FeedName(feed: "sessions", edition: past))
        XCTAssertTrue(isWideFeed(feed: "tags"))
        XCTAssertTrue(isWideFeed(feed: "activity-types"))
        XCTAssertFalse(isWideFeed(feed: "activities"))

        let set: [String: Any] = [
            "id": "s1", "title": "Set", "label": "Set", "position": 0, "status": "published", "schemaVersion": 1,
            "updatedAt": "2026-07-01T10:00:00Z", "startsAt": "2026-07-04T19:00:00Z",
        ]
        let name = plan[0].name
        let applied = try store.applyFeed(
            locale: "en", edition: plan[0].edition, since: try store.since(locale: "en", collection: name),
            page: page(plan[0].feed, "1", [set]))
        XCTAssertTrue(applied.changed && applied.done && !applied.ignored)
        XCTAssertEqual(applied.collection, name)
        XCTAssertEqual(try store.count(locale: "en", collection: "sessions"), 0)
        XCTAssertEqual(try ids(store.items(locale: "en", collection: name, ids: ["s1"])), ["s1"])
        // 19:00 UTC on the 4th is 07:00 on the 5th in Auckland, whatever zone the context names.
        let day = { (d: String) in #"{"source":"sessions","edition":"\#(past)","filter":{"day":"\#(d)"}}"# }
        XCTAssertEqual(try ids(store.query(locale: "en", query: day("2026-07-05"), context: ctx)), ["s1"])
        XCTAssertEqual(try ids(store.query(locale: "en", query: day("2026-07-04"), context: ctx)), [])
        XCTAssertEqual(try ids(store.query(locale: "en", query: #"{"source":"sessions"}"#, context: ctx)), [])
        let found = try XCTUnwrap(store.findItem(locale: "en", feed: "sessions", id: "s1"))
        XCTAssertEqual(found.edition, past)
        XCTAssertEqual(found.collection, name)
        XCTAssertNil(try store.findItem(locale: "en", feed: "sessions", id: "nobody"))
        XCTAssertTrue(try store.search(locale: "en", text: "set", perCollection: 5).isEmpty)
    }
}
