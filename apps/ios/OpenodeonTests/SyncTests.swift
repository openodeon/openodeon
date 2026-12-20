import OpenodeonCore
import XCTest
@testable import Openodeon

@MainActor
final class SyncTests: XCTestCase {
    override func tearDown() {
        StubProtocol.handler = nil
        super.tearDown()
    }

    func testFirstLaunchSeedsEveryLocaleAndShowsOffline() async throws {
        let store = try Fixtures.store()
        let model = try Fixtures.model(store)
        await model.start()
        XCTAssertEqual(model.phase, .ready)
        XCTAssertEqual(model.locale, "en")
        XCTAssertEqual(model.snapshotSource, "bundle")
        XCTAssertEqual(model.app?.navigation.tabs.map(\.id), ["home", "programme"])
        XCTAssertFalse(model.content.sessions("schedule-upcoming").isEmpty, "the schedule shows before any network")
        for locale in try Fixtures.bundle.manifest().locales {
            XCTAssertNotNil(try store.store.snapshot(locale: locale), "\(locale) is seeded")
            XCTAssertGreaterThan(try store.store.count(locale: locale, collection: "participants"), 0)
        }
        XCTAssertNotNil(try store.store.deviceId(), "a device id for favorites")
    }

    func testANewSnapshotIsStoredAndFeedsArePagedFromTheCursor() async throws {
        let store = try Fixtures.store()
        let model = try Fixtures.model(store, syncer: Fixtures.syncer(store))
        await model.start()
        var object = try JSONSerialization.jsonObject(with: Fixtures.bundle.snapshot(locale: "en")) as! [String: Any]
        var screens = object["screens"] as! [[String: Any]]
        screens[0]["title"] = "Programme, revised"
        object["screens"] = screens
        let data = try JSONSerialization.data(withJSONObject: object, options: [.sortedKeys])
        let name = ContentStore.sha256(data)
        let since = try XCTUnwrap(try store.store.since(locale: "en", collection: "sessions"))
        let pageOne = since + "5"
        let night = "5e550000-0000-4000-8000-000000000004"
        StubProtocol.handler = { request in
            let q = Fixtures.query(request)
            switch request.url!.path {
            case "/v1/snapshots/current": return .init(body: Fixtures.pointer(name))
            case "/v1/snapshots/\(name)": return .init(body: data)
            case "/v1/feeds/sessions":
                if q["since"] == since {
                    // A short page that says there is more.
                    let gone = [["id": "00000000-0000-4000-8000-000000000000", "deletedAt": "2030-01-01T00:00:00Z"]]
                    return .init(body: Fixtures.feed("sessions", cursor: pageOne, tombstones: gone, more: true))
                }
                XCTAssertEqual(q["since"], pageOne)
                return .init(body: Fixtures.feed("sessions", cursor: pageOne + "1", upserts: [[
                    "id": night, "title": "Night Shift (moved)", "kind": "performance", "startsAt": "2027-07-09T21:30:00Z",
                    "endsAt": "2027-07-09T22:30:00Z", "position": 0, "status": "published", "schemaVersion": 1, "updatedAt": "2030-01-01T00:00:00Z",
                ]]))
            case let path where path.hasPrefix("/v1/feeds/"):
                return .init(body: Fixtures.feed(String(path.dropFirst(10)), cursor: (q["since"] ?? "") + "1", full: q["since"] == nil))
            default: return nil
            }
        }
        await model.sync()
        XCTAssertEqual(model.snapshot?.screens[0].title, "Programme, revised")
        XCTAssertEqual(model.snapshotSource, "remote")
        XCTAssertEqual(StubProtocol.requests.filter { $0.url!.path == "/v1/feeds/sessions" }.count, 2)
        let titles = model.content.blocks.values.flatMap { data -> [String] in if case .sessions(let s) = data { s.map(\.title) } else { [] } }
        XCTAssertTrue(titles.contains("Night Shift (moved)"))
    }

    func testThePointersBuildNumbersGateAndHoldOffline() async throws {
        let store = try Fixtures.store()
        let model = try Fixtures.model(store, syncer: Fixtures.syncer(store))
        await model.start()
        let name = try XCTUnwrap(try store.store.snapshotName(locale: "en"))
        StubProtocol.handler = { request in
            request.url!.path == "/v1/snapshots/current" ? .init(body: Fixtures.pointer(name, recommended: 12)) : nil
        }
        await model.sync()
        XCTAssertEqual(model.gate, .recommendUpdate(build: 12))
        model.dismissRecommendedUpdate()
        XCTAssertEqual(model.gate, .open)

        StubProtocol.handler = { request in
            request.url!.path == "/v1/snapshots/current" ? .init(body: Fixtures.pointer(name, min: 11)) : nil
        }
        await model.sync()
        XCTAssertEqual(model.gate, .forceUpdate)
        // A relaunch offline remembers the last pointer.
        StubProtocol.handler = nil
        try await Task.sleep(for: .milliseconds(100))
        let again = try Fixtures.model(store, syncer: Fixtures.syncer(store))
        await again.start()
        XCTAssertEqual(again.gate, .forceUpdate)
    }

    func testTheTimeFormatSettingSetsTheClockOfTimes() async throws {
        let store = try Fixtures.store()
        let model = try Fixtures.model(store)
        await model.start()
        let paris = TimeZone(identifier: "Europe/Paris")!
        let start = try Date("2027-07-09T14:00:00Z", strategy: .iso8601), end = try Date("2027-07-09T15:30:00Z", strategy: .iso8601)
        await model.setTimeFormat(.h24)
        XCTAssertEqual(EventTime.time(start, timeZone: paris, locale: model.strings.locale), "16:00")
        XCTAssertEqual(EventTime.range(start, end, timeZone: paris, locale: model.strings.locale).filter(\.isNumber), "16001730")
        XCTAssertEqual(EventTime.hour(start, timeZone: paris, locale: model.strings.locale), "16h")
        XCTAssertEqual(EventTime.hour(start.addingTimeInterval(8 * 3600), timeZone: paris, locale: model.strings.locale), "0h", "midnight")
        XCTAssertEqual(EventTime.hour(start, timeZone: paris, locale: Locale(identifier: "fr_FR")), "16 h", "a locale's own way stays")
        XCTAssertEqual(model.strings("app.tab.more"), "More", "the interface language is the same")
        let again = try Fixtures.model(store)
        await again.start()
        XCTAssertEqual(again.timeFormat, .h24, "the choice is kept")
        await again.setTimeFormat(.h12)
        XCTAssertTrue(EventTime.time(start, timeZone: paris, locale: again.strings.locale).hasPrefix("4:00"), EventTime.time(start, timeZone: paris, locale: again.strings.locale))
        XCTAssertTrue(EventTime.hour(start, timeZone: paris, locale: again.strings.locale).hasPrefix("4"))
        await again.setTimeFormat(nil)
        XCTAssertNil(again.timeFormat)
        XCTAssertEqual(again.strings.locale, Strings(localeIdentifier: "en", region: Locale.current.region?.identifier).locale, "the language's own clock again")
    }

    func testASuspendedOrganizationHidesTheContentAcrossARestart() async throws {
        let store = try Fixtures.store()
        let model = try Fixtures.model(store, syncer: Fixtures.syncer(store))
        await model.start()
        let name = try XCTUnwrap(try store.store.snapshotName(locale: "en"))
        StubProtocol.handler = { request in
            request.url!.path == "/v1/snapshots/current"
                ? .init(body: Fixtures.pointer(name))
                : .init(status: 503, body: Fixtures.json(["error": ["code": "organization_suspended"]]))
        }
        await model.sync()
        XCTAssertTrue(model.suspended)
        XCTAssertEqual(model.gate, .maintenance(message: ""), "the app's own text")
        XCTAssertFalse(model.isOffline, "an answer, not an outage")
        try await Task.sleep(for: .milliseconds(100))
        let again = try Fixtures.model(store, syncer: Fixtures.syncer(store))
        await again.start()
        XCTAssertEqual(again.gate, .maintenance(message: ""), "kept across a restart")
        // Resumed: the next pointer check without the answer shows the content again.
        StubProtocol.handler = { request in
            let q = Fixtures.query(request)
            return request.url!.path == "/v1/snapshots/current"
                ? .init(body: Fixtures.pointer(name))
                : .init(body: Fixtures.feed(String(request.url!.path.dropFirst(10)), cursor: (q["since"] ?? "") + "1", full: q["since"] == nil))
        }
        await again.sync()
        XCTAssertFalse(again.suspended)
        XCTAssertEqual(again.gate, .open)
    }
}
