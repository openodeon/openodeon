import OpenodeonCore
import XCTest
@testable import Openodeon

/// The usage counters: sending, and the switch that stops them.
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

    // MARK: The switch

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
}
