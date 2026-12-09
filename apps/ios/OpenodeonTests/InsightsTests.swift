import OpenodeonCore
import XCTest
@testable import Openodeon

/// The usage counters: sending, the session calls' order, the question and the switch,
/// and the impression rule.
final class InsightsTests: XCTestCase {
    private let eventId = "e7e70000-0000-4000-8000-000000000001"
    private var server: FakeDeviceServer!
    private var identities: MemoryIdentities!

    override func setUp() {
        super.setUp()
        server = FakeDeviceServer()
        server.install()
        identities = MemoryIdentities()
    }

    override func tearDown() {
        StubProtocol.handler = nil
        super.tearDown()
    }

    /// A store seeded from the bundle as the app's first launch does (build 10, as `Fixtures`).
    private func seededStore() throws -> ContentStore {
        let store = try Fixtures.store()
        try store.seed(from: Fixtures.bundle, manifest: try Fixtures.bundle.manifest(), build: Fixtures.client.build)
        _ = try store.ensureDeviceId()
        return store
    }

    /// Stores the bundled English snapshot with another `app.measurement`, as a sync would.
    private func put(_ store: ContentStore, measurement: String) throws {
        var doc = try XCTUnwrap(JSONSerialization.jsonObject(with: Fixtures.bundle.snapshot(locale: "en")) as? [String: Any])
        var app = try XCTUnwrap(doc["app"] as? [String: Any])
        app["measurement"] = measurement
        doc["app"] = app
        let data = try JSONSerialization.data(withJSONObject: doc, options: [.sortedKeys, .withoutEscapingSlashes])
        _ = try store.store.putSnapshot(locale: "en", name: ContentStore.sha256(data), data: data)
    }

    private func sync(_ store: ContentStore) -> DeviceSync {
        DeviceSync(client: DeviceClient(baseURL: URL(string: "https://odeon.test")!, client: Fixtures.client, session: StubProtocol.session()),
                   store: store, identities: identities)
    }

    private func register(_ devices: DeviceSync) async throws {
        _ = try await devices.refresh(eventId: eventId, state: DeviceState(appVersion: "0.1.0", build: 10, locale: "en", timeZone: "Europe/Paris",
                                                                            pushToken: nil, apnsEnvironment: .sandbox, notificationsEnabled: false))
    }

    /// Every count of the bodies, as `metric/kind/id: n`.
    private func counts(_ bodies: [[String: Any]]) -> [String: Int] {
        var out: [String: Int] = [:]
        for body in bodies {
            for case let hour as [String: Any] in body["hours"] as? [Any] ?? [] {
                for case let c as [String: Any] in hour["counts"] as? [Any] ?? [] {
                    let key = [c["m"] as? String, c["k"] as? String, c["id"] as? String].compactMap { $0 }.joined(separator: "/")
                    out[key, default: 0] += c["n"] as? Int ?? 0
                }
            }
        }
        return out
    }

    private func drained(_ store: ContentStore) throws -> [String: Int] {
        guard let body = try store.store.drainStats(nowMs: StatCounter.ms(Date())) else { return [:] }
        return counts([try XCTUnwrap(JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any])])
    }

    // MARK: Sending

    func testCountsAreSentAndAcknowledged() async throws {
        let store = try seededStore()
        let devices = sync(store)
        try await register(devices)
        let stats = StatCounter(store: store)
        stats.screen("home")
        stats.screen("home")
        stats.view(.partner, "p1")
        stats.click(partner: "p1")
        stats.ticketClick()
        await stats.flush()

        let sent = await devices.sendStats()
        XCTAssertEqual(sent, 1)
        let id = try XCTUnwrap(identities.load()?.id)
        XCTAssertEqual(server.calls.filter { $0 == "POST /v1/devices/\(id)/stats" }.count, 1)
        let got = counts(server.stats)
        XCTAssertEqual(got["screen_view/screen/home"], 2)
        XCTAssertEqual(got["view/partner/p1"], 1)
        XCTAssertEqual(got["click/partner/p1"], 1)
        XCTAssertEqual(got["ticket_click"], 1)
        XCTAssertEqual(try drained(store), [:], "acknowledged: nothing pending")

        let again = await devices.sendStats()
        XCTAssertEqual(again, 0, "nothing to send, no call")
        XCTAssertEqual(server.stats.count, 1)
    }

    func testARefusedOrFailedSendKeepsTheCounts() async throws {
        let store = try seededStore()
        let devices = sync(store)
        try await register(devices)
        let stats = StatCounter(store: store)
        stats.mapOpen()
        await stats.flush()

        server.statsStatus = 500
        var sent = await devices.sendStats()
        XCTAssertEqual(sent, 0)
        StubProtocol.handler = nil
        sent = await devices.sendStats()
        XCTAssertEqual(sent, 0, "offline")

        server.statsStatus = 204
        server.install()
        sent = await devices.sendStats()
        XCTAssertEqual(sent, 1)
        XCTAssertEqual(counts(server.stats)["map_open"], 1, "the counts the failed sends dropped went later")
    }

    func testNothingIsSentBeforeRegisteringOrAfterDeleting() async throws {
        let store = try seededStore()
        let devices = sync(store)
        let stats = StatCounter(store: store)
        stats.screen("home")
        await stats.flush()
        var sent = await devices.sendStats()
        XCTAssertEqual(sent, 0)
        XCTAssertEqual(server.calls, [], "sending never registers")

        try await register(devices)
        try await devices.deleteRemote()
        sent = await devices.sendStats()
        XCTAssertEqual(sent, 0)
        XCTAssertFalse(server.calls.contains { $0.hasSuffix("/stats") })
    }

    // MARK: Sessions

    /// The session calls run in the order they were made, each at the instant it was made: back
    /// within 30 seconds continues the session.
    func testAQuickBackgroundAndForegroundContinueTheSession() async throws {
        let store = try seededStore()
        let clock = Clock()
        clock.now = Date().addingTimeInterval(-120)
        let stats = StatCounter(store: store, clock: { clock.now })
        let start = clock.now
        stats.foreground()
        clock.now = start.addingTimeInterval(10)
        stats.background()
        clock.now = start.addingTimeInterval(15)
        stats.foreground()
        clock.now = start.addingTimeInterval(75)
        stats.background()
        await stats.flush()

        let got = try drained(store)
        XCTAssertEqual(got["session"], 1)
        XCTAssertEqual(got["session_seconds"], 70)
    }

    // MARK: The question and the switch

    @MainActor
    func testAskIsShownUntilAnsweredOnce() async throws {
        let store = try seededStore()
        try put(store, measurement: "ask")
        let model = try Fixtures.model(store)
        await model.start()
        XCTAssertEqual(model.measurement?.setting, "ask")
        XCTAssertTrue(model.showsMeasurementAsk)
        XCTAssertEqual(model.measurement?.counting, false, "nothing counts before a yes")

        await model.setMeasurement(true)
        XCTAssertFalse(model.showsMeasurementAsk)
        XCTAssertEqual(model.measurement?.counting, true)
        XCTAssertEqual(model.measurement?.switchShown, true, "the switch can take it back")
        XCTAssertEqual(model.measurement?.switchOn, true)

        let next = try Fixtures.model(store)
        await next.start()
        XCTAssertFalse(next.showsMeasurementAsk, "asked once")
    }

    @MainActor
    func testTurningTheSwitchOffStopsCountingAndForgetsWhatWasPending() async throws {
        let store = try seededStore()
        let model = try Fixtures.model(store)
        await model.start()
        XCTAssertEqual(model.measurement?.setting, "choice", "the bundle's")
        XCTAssertFalse(model.showsMeasurementAsk)
        XCTAssertEqual(model.measurement?.switchShown, true)
        XCTAssertEqual(model.measurement?.switchOn, true, "on until the person turns it off")
        let stats = try XCTUnwrap(model.stats)
        stats.screen("home")

        await model.setMeasurement(false)
        XCTAssertEqual(model.measurement?.switchOn, false)
        XCTAssertEqual(model.measurement?.counting, false)
        stats.screen("home")
        await stats.flush()
        XCTAssertEqual(try drained(store), [:], "the pending counts are deleted and nothing new counts")
    }

    @MainActor
    func testAlwaysHasNoSwitchAndOffCountsNothing() async throws {
        let store = try seededStore()
        try put(store, measurement: "always")
        let model = try Fixtures.model(store)
        await model.start()
        XCTAssertEqual(model.measurement?.switchShown, false)
        XCTAssertEqual(model.measurement?.counting, true)

        try put(store, measurement: "off")
        await model.readMeasurement()
        XCTAssertEqual(model.measurement?.setting, "off")
        XCTAssertEqual(model.measurement?.switchShown, false)
        XCTAssertFalse(model.showsMeasurementAsk)
        XCTAssertFalse(try store.store.countStat(metric: "map_open", kind: nil, refId: nil, nowMs: StatCounter.ms(Date())))
    }

    @MainActor
    func testATicketShopIsATicketClick() async throws {
        let store = try seededStore()
        let tickets = try XCTUnwrap(URL(string: "https://tickets.example/demo-2027"))
        // The bundled snapshot with a tickets block on its first screen, as a sync would store it.
        var doc = try XCTUnwrap(JSONSerialization.jsonObject(with: Fixtures.bundle.snapshot(locale: "en")) as? [String: Any])
        var screens = try XCTUnwrap(doc["screens"] as? [[String: Any]])
        var blocks = try XCTUnwrap(screens[0]["blocks"] as? [[String: Any]])
        blocks.append(["id": "tix", "type": "tickets@1", "props": ["items": [[String: Any]](), "link": ["kind": "url", "url": tickets.absoluteString]]])
        screens[0]["blocks"] = blocks
        doc["screens"] = screens
        let data = try JSONSerialization.data(withJSONObject: doc, options: [.sortedKeys, .withoutEscapingSlashes])
        _ = try store.store.putSnapshot(locale: "en", name: ContentStore.sha256(data), data: data)
        let model = try Fixtures.model(store)
        await model.start()
        XCTAssertTrue(model.ticketAddresses.contains(tickets.absoluteString))
        model.browse(tickets)
        model.browse(URL(string: "https://example.org/elsewhere")!)
        XCTAssertEqual(model.router.browser?.url.absoluteString, "https://example.org/elsewhere")
        await model.stats?.flush()
        XCTAssertEqual(try drained(store), ["ticket_click": 1])
    }

    // MARK: Pushes

    func testAnOpenedPushIsCountedByItsNotificationId() {
        let id = "a1b2c3d4-0000-4000-8000-000000000001"
        XCTAssertEqual(PushCenter.openedId(for: ["odeon": ["v": 1, "notificationId": id, "eventId": eventId]]), id)
        XCTAssertEqual(PushCenter.openedId(for: ["odeon": "{\"v\":1,\"notificationId\":\"\(id)\"}"]), id)
        XCTAssertNil(PushCenter.openedId(for: ["odeon": ["v": 1, "notificationId": id, "test": true]]), "a test push")
        XCTAssertNil(PushCenter.openedId(for: [Reminders.userInfoKey: "s1"]), "a reminder is not a push")
        XCTAssertNil(PushCenter.openedId(for: ["odeon": ["v": 1, "notificationId": "not an id!"]]))
    }

    // MARK: Impressions

    @MainActor
    func testALogoHalfVisibleForTheDwellEarnsOneImpressionPerScreenView() async throws {
        var earned: [Sighting] = []
        let scope = ImpressionScope(dwell: .milliseconds(200)) { earned.append($0) }
        let a = UUID(), b = UUID()
        scope.begin()
        scope.update(view: a, of: .partner("p1"), fraction: 0.5)
        scope.update(view: b, of: .partner("p1"), fraction: 1)
        try await Task.sleep(for: .milliseconds(500))
        XCTAssertEqual(earned, [.partner("p1")], "two logos of one partner: one impression")

        scope.update(view: a, of: .partner("p1"), fraction: 0)
        scope.update(view: a, of: .partner("p1"), fraction: 1)
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(earned, [.partner("p1")], "once per screen view")

        scope.end()
        scope.begin()
        scope.update(view: a, of: .partner("p1"), fraction: 1)
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(earned, [.partner("p1"), .partner("p1")], "a new screen view counts again")
    }

    @MainActor
    func testABriefOrSmallGlimpseEarnsNothing() async throws {
        var earned: [Sighting] = []
        let scope = ImpressionScope(dwell: .milliseconds(200)) { earned.append($0) }
        scope.begin()
        scope.update(view: UUID(), of: .partner("small"), fraction: 0.49)
        let brief = UUID()
        scope.update(view: brief, of: .partner("brief"), fraction: 1)
        try await Task.sleep(for: .milliseconds(50))
        scope.update(view: brief, of: .partner("brief"), fraction: 0.2)
        let left = UUID()
        scope.update(view: left, of: .partner("left"), fraction: 1)
        scope.end()
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(earned, [], "under half, broken before the second, or the screen went away")
    }
}
