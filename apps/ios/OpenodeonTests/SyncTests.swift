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

    func testTheDeviceLanguagesPickTheLocale() async throws {
        let model = try Fixtures.model(try Fixtures.store(), languages: ["fr-CA", "en"])
        await model.start()
        XCTAssertEqual(model.locale, "fr")
        XCTAssertEqual(model.snapshot?.locale, "fr")
    }

    func testOfflineKeepsWhatIsShown() async throws {
        StubProtocol.handler = nil
        let model = try Fixtures.model(try Fixtures.store(), syncer: Fixtures.syncer(try Fixtures.store()))
        await model.start()
        let before = model.content.sessions("schedule-upcoming").count
        await model.sync()
        XCTAssertTrue(model.isOffline)
        XCTAssertFalse(model.isSyncing)
        XCTAssertEqual(model.content.sessions("schedule-upcoming").count, before)
        XCTAssertEqual(model.gate, .open)
    }

    func testAServerThatAnswersWithAnErrorIsNotOffline() async throws {
        StubProtocol.handler = { _ in .init(status: 500, body: Fixtures.json(["error": ["code": "internal"]])) }
        let store = try Fixtures.store()
        let model = try Fixtures.model(store, syncer: Fixtures.syncer(store))
        await model.start()
        await model.sync()
        XCTAssertFalse(model.isOffline, "the server answered")
        XCTAssertTrue(model.scheduler.isBehind(), "the round did not succeed")
    }

    func testAnUnknownCapsHashIsRetriedWithTheBlockList() async throws {
        let store = try Fixtures.store()
        let model = try Fixtures.model(store, syncer: Fixtures.syncer(store))
        await model.start()
        let name = try XCTUnwrap(try store.store.snapshotName(locale: "en"))
        StubProtocol.handler = { request in
            let q = Fixtures.query(request)
            switch request.url!.path {
            case "/v1/snapshots/current":
                return q["caps"] == nil
                    ? .init(status: 400, body: Fixtures.json(["error": ["code": "caps_unknown"]]))
                    : .init(body: Fixtures.pointer(name))
            case let path where path.hasPrefix("/v1/feeds/"):
                return .init(body: Fixtures.feed(String(path.dropFirst("/v1/feeds/".count)), cursor: (q["since"] ?? "") + "1", full: q["since"] == nil))
            default: return nil
            }
        }
        await model.sync()
        let pointers = StubProtocol.requests.filter { $0.url!.path == "/v1/snapshots/current" }
        XCTAssertEqual(pointers.count, 2)
        XCTAssertNil(Fixtures.query(pointers[0])["caps"])
        XCTAssertEqual(Fixtures.query(pointers[1])["caps"], ClientInfo.rendered.joined(separator: ","))
        XCTAssertEqual(Fixtures.query(pointers[0])["surface"], "app")
        XCTAssertTrue(pointers[0].value(forHTTPHeaderField: "X-Odeon-Client")!.contains("caps \(ClientInfo.renderedHash)"))
        XCTAssertFalse(StubProtocol.requests.contains { $0.url!.path == "/v1/snapshots/\(name)" }, "same name: no download")
        let feeds = Set(StubProtocol.requests.compactMap { $0.url!.path.hasPrefix("/v1/feeds/") ? String($0.url!.path.dropFirst(10)) : nil })
        XCTAssertEqual(feeds, Set(model.feedPlan()))
        XCTAssertFalse(model.isOffline)
        XCTAssertNotNil(model.lastSync)
    }

    func testAFeedAtTheHeadThePointerGivesIsNotRead() async throws {
        let store = try Fixtures.store()
        let model = try Fixtures.model(store, syncer: Fixtures.syncer(store))
        await model.start()
        let name = try XCTUnwrap(try store.store.snapshotName(locale: "en"))
        let needed = model.feedPlan()
        // Every stored cursor is its feed's head, but for participants, which moved on.
        var stored: [String: String] = [:]
        for feed in needed { stored[feed] = try store.store.since(locale: "en", collection: feed) }
        XCTAssertNotNil(stored["sessions"])
        XCTAssertNotNil(stored["participants"])
        var heads = stored
        heads["participants"] = "9" + String(repeating: "0", count: 45)
        let pointer = Fixtures.pointer(name, heads: heads)
        StubProtocol.handler = { request in
            let q = Fixtures.query(request)
            switch request.url!.path {
            case "/v1/snapshots/current": return .init(body: pointer)
            case let path where path.hasPrefix("/v1/feeds/"):
                return .init(body: Fixtures.feed(String(path.dropFirst(10)), cursor: (q["since"] ?? "") + "1", full: q["since"] == nil))
            default: return nil
            }
        }
        let before = StubProtocol.requests.count
        await model.sync()
        let read = Set(StubProtocol.requests.dropFirst(before).compactMap { $0.url!.path.hasPrefix("/v1/feeds/") ? String($0.url!.path.dropFirst(10)) : nil })
        // The feed that moved, and those the store holds no cursor for.
        XCTAssertEqual(read, Set(needed.filter { $0 == "participants" || stored[$0] == nil }))
        XCTAssertTrue(read.contains("participants"))
        XCTAssertFalse(read.contains("sessions"))
        XCTAssertFalse(model.isOffline)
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

    func testFeedsStopWhenTheStoredSnapshotIsOfAnotherEdition() async throws {
        let store = try Fixtures.store()
        let model = try Fixtures.model(store)
        await model.start()
        let edition = try XCTUnwrap(model.event.editionId)
        // A snapshot of the next edition is stored while the first page is in flight.
        var next = try JSONSerialization.jsonObject(with: Fixtures.bundle.snapshot(locale: "en")) as! [String: Any]
        var event = next["event"] as! [String: Any]
        event["editionId"] = "ed200000-0000-4000-8000-000000000000"
        next["event"] = event
        let data = try JSONSerialization.data(withJSONObject: next)
        StubProtocol.handler = { _ in
            _ = try? store.store.putSnapshot(locale: "en", name: ContentStore.sha256(data), data: data)
            let gone = [["id": "00000000-0000-4000-8000-000000000000", "deletedAt": "2030-01-01T00:00:00Z"]]
            return .init(body: Fixtures.feed("sessions", cursor: "9", tombstones: gone, more: true))
        }
        let reports = await Fixtures.syncer(store).syncFeeds(["sessions"], locale: "en", edition: edition)
        XCTAssertEqual(reports, [FeedReport(feed: "sessions", outcome: .editionMoved)])
        XCTAssertEqual(StubProtocol.requests.count, 1, "the ignored page is not asked for again")

        let again = await Fixtures.syncer(store).syncFeeds(["sessions", "places"], locale: "en", edition: edition)
        let outcome = foldRound(request: syncRequestEveryFeed(), pointer: .notAsked, feeds: again)
        XCTAssertTrue(outcome.editionMoved)
        XCTAssertEqual(outcome.failed, [])
        XCTAssertEqual(StubProtocol.requests.count, 1, "nothing is asked for an edition the store does not hold")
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

    func testAServerAnsweringInALaterProtocolForcesTheUpdateAndNothingOfItIsRead() async throws {
        let store = try Fixtures.store()
        let model = try Fixtures.model(store, syncer: Fixtures.syncer(store))
        await model.start()
        let bundled = try XCTUnwrap(try store.store.snapshotName(locale: "en"))
        let later = String(repeating: "f", count: 64)
        StubProtocol.handler = { request in
            request.url!.path == "/v1/snapshots/current" ? .init(body: Fixtures.pointer(later, proto: 2)) : nil
        }
        await model.sync()
        XCTAssertEqual(model.gate, .forceUpdate)
        XCTAssertFalse(StubProtocol.requests.contains { $0.url!.path.hasSuffix(later) || $0.url!.path.hasPrefix("/v1/feeds/") })
        XCTAssertEqual(try store.store.snapshotName(locale: "en"), bundled)
        // A relaunch offline remembers the last pointer.
        StubProtocol.handler = nil
        try await Task.sleep(for: .milliseconds(100))
        let again = try Fixtures.model(store, syncer: Fixtures.syncer(store))
        await again.start()
        XCTAssertEqual(again.gate, .forceUpdate)
    }

    func testAFeedInAnotherProtocolIsReportedSoThePointerIsCheckedNext() async throws {
        let store = try Fixtures.store()
        let model = try Fixtures.model(store)
        await model.start()
        let edition = try XCTUnwrap(model.event.editionId)
        let before = try store.store.since(locale: "en", collection: "sessions")
        StubProtocol.handler = { _ in .init(body: Fixtures.feed("sessions", cursor: "9", proto: 2)) }
        let reports = await Fixtures.syncer(store).syncFeeds(["sessions"], locale: "en", edition: edition)
        XCTAssertEqual(reports, [FeedReport(feed: "sessions", outcome: .otherProtocol)])
        XCTAssertEqual(try store.store.since(locale: "en", collection: "sessions"), before)
    }

    func testTheLanguageOverrideShowsThatLocale() async throws {
        let store = try Fixtures.store()
        let model = try Fixtures.model(store)
        await model.start()
        await model.setLocaleOverride("fr")
        XCTAssertEqual(model.locale, "fr")
        XCTAssertEqual(model.snapshot?.locale, "fr")
        XCTAssertEqual(model.strings("app.tab.more"), "Plus")
        let again = try Fixtures.model(store)
        await again.start()
        XCTAssertEqual(again.locale, "fr", "the override is kept")
        await again.setLocaleOverride(nil)
        XCTAssertEqual(again.locale, "en")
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

    func testFavoritesAreKeptInTheStore() async throws {
        let store = try Fixtures.store()
        let model = try Fixtures.model(store)
        await model.start()
        model.favorites.toggle("session:5e550000-0000-4000-8000-000000000004")
        XCTAssertTrue(model.favorites.contains("session:5e550000-0000-4000-8000-000000000004"))
        for _ in 0..<50 where (try? store.store.favoriteIds())?.isEmpty ?? true { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(try store.store.favoriteIds(), ["session:5e550000-0000-4000-8000-000000000004"])
        XCTAssertNotEqual(try store.store.pendingFavorites(limit: 10), "[]", "pending until uploaded")
    }

    func testACustomCollectionsFeedHasItsOwnPath() {
        XCTAssertEqual(SyncClient.feedPath("collection:food"), "feeds/collections/food")
    }

    func testAFailingFeedDoesNotStopTheOthers() async throws {
        let store = try Fixtures.store()
        let model = try Fixtures.model(store, syncer: Fixtures.syncer(store))
        await model.start()
        let name = try XCTUnwrap(try store.store.snapshotName(locale: "en"))
        StubProtocol.handler = { request in
            let q = Fixtures.query(request)
            switch request.url!.path {
            case "/v1/snapshots/current": return .init(body: Fixtures.pointer(name))
            case "/v1/feeds/sessions": return .init(status: 500, body: Fixtures.json(["error": ["code": "internal"]]))
            case let path where path.hasPrefix("/v1/feeds/"):
                return .init(body: Fixtures.feed(String(path.dropFirst(10)), cursor: (q["since"] ?? "") + "1", full: q["since"] == nil))
            default: return nil
            }
        }
        await model.sync()
        let feeds = Set(StubProtocol.requests.compactMap { $0.url!.path.hasPrefix("/v1/feeds/") ? String($0.url!.path.dropFirst(10)) : nil })
        XCTAssertEqual(feeds, Set(model.feedPlan()), "every feed after sessions was read")
        XCTAssertFalse(model.isOffline, "the server was reached")
        XCTAssertTrue(model.scheduler.isBehind(), "the round did not succeed")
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

    /// The live channel's I/O against a stubbed stream: lines reach the core's policy, its
    /// `connect` sends the last event id, its `sync` reaches the model's scheduler.
    func testTheStreamSendsTheLastEventIdAndPerformsThePolicysActions() async throws {
        let bodies = [
            "retry: 50\n: ok\n\nid: 7\nevent: feed\ndata: {\"collection\":\"places\"}\n\n",
            "retry: 50\n: ok\n\nid: 8\nevent: resync\ndata: {}\n\nid: 9\nevent: layout\ndata: {}\n\n",
        ]
        let opened = Locked(0)
        StubProtocol.handler = { _ in
            let n = opened.get()
            opened.set(n + 1)
            return .init(body: Data(bodies[min(n, 1)].utf8), headers: ["Content-Type": "text/event-stream"])
        }
        let client = SyncClient(baseURL: URL(string: "https://odeon.test")!, client: Fixtures.client, session: StubProtocol.session())
        let live = LiveChannel(client: client)
        live.random = { 0 }
        var asked: [SyncRequest] = []
        live.onSync = { asked.append($0) }
        live.start(key: "ed-1") { client.liveRequest(edition: "ed-1", lastEventId: $0) }
        for _ in 0..<250 where StubProtocol.requests.count < 3 || asked.count < 3 { try await Task.sleep(for: .milliseconds(20)) }
        live.stop()
        let requests = StubProtocol.requests
        XCTAssertNil(requests[0].value(forHTTPHeaderField: "Last-Event-ID"))
        XCTAssertEqual(requests[1].value(forHTTPHeaderField: "Last-Event-ID"), "7")
        XCTAssertEqual(requests[2].value(forHTTPHeaderField: "Last-Event-ID"), "9")
        // The first stream's feed; the second's opening (a full round) and layout, its resync dropped.
        XCTAssertEqual(asked.first, syncRequestFeed(feed: "places"))
        XCTAssertTrue(asked.contains(syncRequestFull()) && asked.contains(syncRequestPointer()), "\(asked)")
        XCTAssertFalse(asked.contains(syncRequestEveryFeed()))
    }

    func testASuspendedOrganizationEndsTheStream() async throws {
        StubProtocol.handler = { _ in .init(status: 503, body: Fixtures.json(["error": ["code": "organization_suspended"]])) }
        let client = SyncClient(baseURL: URL(string: "https://odeon.test")!, client: Fixtures.client, session: StubProtocol.session())
        let live = LiveChannel(client: client)
        var stopped: [AnswerUpdate] = []
        live.onStop = { stopped.append($0) }
        live.start(key: "ed-1") { client.liveRequest(edition: "ed-1", lastEventId: $0) }
        for _ in 0..<250 where stopped.isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(stopped, [AnswerUpdate(suspended: true)])
        XCTAssertFalse(live.isHeld)
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(StubProtocol.requests.count, 1, "not asked again")
    }
}
