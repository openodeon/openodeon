import XCTest
@testable import Openodeon

/// The API address the app reaches and when it moves.
final class ApiAddressTests: XCTestCase {
    private let event = "e7e00000-0000-4000-8000-000000000001"
    private let bundled = URL(string: "https://odeon.test")!
    private var defaults: UserDefaults!
    private var suite = ""

    override func setUp() {
        suite = "odeon-api-\(UUID().uuidString)"
        defaults = UserDefaults(suiteName: suite)
    }

    override func tearDown() {
        defaults.removePersistentDomain(forName: suite)
        StubProtocol.handler = nil
    }

    private func address() -> ApiAddress {
        ApiAddress(event: event, bundled: bundled, defaults: defaults)
    }

    private func syncer(_ address: ApiAddress) throws -> Syncer {
        Syncer(client: SyncClient(address: address, client: Fixtures.client, session: StubProtocol.session()),
               store: try Fixtures.store(), event: event)
    }

    private func pointer(apiUrl: String?) -> SnapshotPointer {
        SnapshotPointer(name: String(repeating: "a", count: 64), proto: 1, minSupportedBuild: 0, recommendedBuild: 0, apiUrl: apiUrl)
    }

    func testLaunchTakesTheArgumentThenTheMovedAddressThenTheBundle() {
        XCTAssertEqual(address().url, bundled)
        defaults.set("https://festival.example/_/api", forKey: ApiAddress.key(event: event))
        XCTAssertEqual(address().url.absoluteString, "https://festival.example/_/api")
        let launched = ApiAddress(event: event, bundled: bundled, defaults: defaults, launchArgument: "http://localhost:3000")
        XCTAssertEqual(launched.url.absoluteString, "http://localhost:3000")
        // Another event's moved address is not this one's.
        XCTAssertEqual(ApiAddress(event: "other", bundled: bundled, defaults: defaults).url, bundled)
    }

    func testAStoredAddressThatIsNotOneIsIgnored() {
        defaults.set("festival.example", forKey: ApiAddress.key(event: event))
        XCTAssertEqual(address().url, bundled)
    }

    func testTheAppMovesOnlyAfterTheOfferedAddressAnswers() async throws {
        let name = String(repeating: "b", count: 64)
        StubProtocol.handler = { request in
            request.url!.host() == "festival.example" && request.url!.path == "/_/api/v1/snapshots/current"
                ? .init(body: Fixtures.pointer(name)) : nil
        }
        let address = address()
        let moved = try await syncer(address).followPointer(pointer(apiUrl: "https://Festival.example/_/api/"), locale: "en")
        XCTAssertTrue(moved)
        XCTAssertEqual(address.url.absoluteString, "https://festival.example/_/api")
        XCTAssertEqual(Fixtures.query(StubProtocol.requests[0])["event"], event)
        // Kept for the next launch, and every later request goes there.
        XCTAssertEqual(self.address().url.absoluteString, "https://festival.example/_/api")
        let client = SyncClient(address: address, client: Fixtures.client, session: StubProtocol.session())
        XCTAssertEqual(client.url("feeds/sessions", query: [:]).absoluteString, "https://festival.example/_/api/v1/feeds/sessions")
        XCTAssertEqual(LinkClaim(address: address, client: Fixtures.client, session: .shared).baseURL, address.url)
    }

    func testAnAddressThatDoesNotAnswerIsNotTakenNorTriedAgainWithinTheHour() async throws {
        StubProtocol.handler = { _ in .init(status: 404, body: Fixtures.json(["error": ["code": "not_found"]])) }
        let address = address()
        let syncer = try syncer(address)
        let offer = pointer(apiUrl: "https://festival.example/_/api")
        let first = await syncer.followPointer(offer, locale: "en")
        XCTAssertFalse(first)
        XCTAssertEqual(address.url, bundled)
        XCTAssertNil(defaults.string(forKey: ApiAddress.key(event: event)))
        let second = await syncer.followPointer(offer, locale: "en")
        XCTAssertFalse(second)
        XCTAssertEqual(StubProtocol.requests.count, 1, "probed once")
        XCTAssertNotNil(address.candidate(offered: "https://festival.example/_/api", now: Date().addingTimeInterval(ApiAddress.refusalTTL + 1)))
    }

    func testPlainHttpFromHttpsAndTheSameAddressAreNotProbed() async throws {
        StubProtocol.handler = { _ in .init(body: Fixtures.pointer(String(repeating: "c", count: 64))) }
        let address = address()
        let syncer = try syncer(address)
        let http = await syncer.followPointer(pointer(apiUrl: "http://festival.example"), locale: "en")
        let same = await syncer.followPointer(pointer(apiUrl: "https://odeon.test/"), locale: "en")
        let none = await syncer.followPointer(pointer(apiUrl: nil), locale: "en")
        XCTAssertEqual([http, same, none], [false, false, false])
        XCTAssertTrue(StubProtocol.requests.isEmpty)
        XCTAssertEqual(address.url, bundled)
    }

    func testTheAppsRequestsNameTheEvent() async throws {
        StubProtocol.handler = { _ in .init(body: Fixtures.json(["challenge": "x", "bits": 1])) }
        let address = address()
        let sync = SyncClient(address: address, client: Fixtures.client, session: StubProtocol.session())
        _ = try? await sync.pointer(event: event, locale: "en")
        XCTAssertEqual(sync.liveRequest(edition: "ed-1", lastEventId: nil).value(forHTTPHeaderField: "X-Odeon-Event"), event)
        _ = try await DeviceClient(address: address, client: Fixtures.client, session: StubProtocol.session()).challenge(eventId: event)
        _ = await LinkClaim(address: address, client: Fixtures.client, session: StubProtocol.session()).claim(eventId: event)
        XCTAssertEqual(StubProtocol.requests.count, 3)
        for request in StubProtocol.requests {
            XCTAssertEqual(request.value(forHTTPHeaderField: "X-Odeon-Event"), event, request.url!.path)
        }
        // openodeon Go's fixed address names no event.
        let go = SyncClient(baseURL: bundled, client: Fixtures.client, session: StubProtocol.session())
        XCTAssertNil(go.liveRequest(edition: "ed-1", lastEventId: nil).value(forHTTPHeaderField: "X-Odeon-Event"))
    }

    /// The moved answer of an install the event left.
    private static func moved(_ request: URLRequest) -> StubProtocol.Response {
        let target = "https://new.example.org" + request.url!.path + (request.url!.query.map { "?\($0)" } ?? "")
        return .init(status: 308, body: Fixtures.json(["error": ["code": "event_moved", "apiUrl": "https://new.example.org"]]),
                     headers: ["Location": target])
    }

    func testASyncReadFollowsTheMovedAnswer() async throws {
        let name = String(repeating: "e", count: 64)
        StubProtocol.handler = { request in
            request.url!.host() == "odeon.test" ? Self.moved(request) : .init(body: Fixtures.pointer(name))
        }
        let sync = SyncClient(address: address(), client: Fixtures.client, session: StubProtocol.session())
        let pointer = try await sync.pointer(event: event, locale: "en")
        XCTAssertEqual(pointer.name, name)
        XCTAssertEqual(StubProtocol.requests.last?.url?.host(), "new.example.org")
    }

    func testADeviceCallDoesNotFollowTheMovedAnswer() async throws {
        StubProtocol.handler = { request in
            request.url!.host() == "odeon.test" ? Self.moved(request) : .init(body: Fixtures.json([:]))
        }
        let devices = DeviceClient(address: address(), client: Fixtures.client, session: StubProtocol.session())
        do {
            try await devices.update(DeviceIdentity(id: "d-1", secret: "s"), [:])
            XCTFail("a 308 is not a success")
        } catch DeviceError.http(let status, _, _) {
            XCTAssertEqual(status, 308)
        }
        XCTAssertFalse(StubProtocol.requests.contains { $0.url?.host() == "new.example.org" })
    }

    // MARK: the fallback to the built address

    private let domain = "https://festival.example/_/api"

    /// An address kept on the event's domain, with the bundle's as the built one.
    private func keptOnDomain() -> ApiAddress {
        defaults.set(domain, forKey: ApiAddress.key(event: event))
        return address()
    }

    private func requests(to host: String) -> [URLRequest] {
        StubProtocol.requests.filter { $0.url?.host() == host }
    }

    func testAPointerWithoutAnAnswerIsAskedAgainThenFallsBackToTheBuiltAddressForTheRound() async throws {
        let name = String(repeating: "f", count: 64)
        StubProtocol.handler = { request in
            guard request.url!.host() == "odeon.test" else { return nil }
            return request.url!.path == "/v1/snapshots/current"
                ? .init(body: Fixtures.json(["name": name, "proto": 1, "minSupportedBuild": 0, "recommendedBuild": 0, "apiUrl": "https://odeon.test"]))
                : .init(status: 404, body: Fixtures.json(["error": ["code": "not_found"]]))
        }
        let address = keptOnDomain()
        let syncer = try syncer(address)
        // The snapshot is not stubbed: the check fails after the pointer, on the override.
        _ = try? await syncer.checkPointer(locale: "en")
        XCTAssertEqual(requests(to: "festival.example").count, 2, "the kept address, and one normal retry")
        XCTAssertEqual(StubProtocol.requests.last?.url?.absoluteString, "https://odeon.test/v1/snapshots/\(name)")
        XCTAssertEqual(address.url, bundled, "the rest of the round")
        XCTAssertEqual(address.base, domain)
        // Nothing kept: not the override, not the built address the pointer there offered.
        XCTAssertEqual(defaults.string(forKey: ApiAddress.key(event: event)), domain)
        XCTAssertEqual(self.address().url.absoluteString, domain)

        // The next round starts on the kept address.
        StubProtocol.handler = { _ in nil }
        _ = try? await syncer.checkPointer(locale: "en")
        XCTAssertEqual(StubProtocol.requests.first?.url?.host(), "festival.example")
        XCTAssertEqual(address.url.absoluteString, domain)
        address.useOverride(bundled)
        address.clearOverride()
        XCTAssertEqual(address.url.absoluteString, domain)
    }

    func testA4xxWithoutAnErrorCodeIsAnotherWebHostsAndFallsBackToTheBuiltAddress() async throws {
        let name = String(repeating: "e", count: 64)
        // The domain now leads to a web host that knows no /_/api: its own 404 page.
        StubProtocol.handler = { request in
            request.url!.host() == "festival.example"
                ? .init(status: 404, body: Data("<html>Not found</html>".utf8))
                : request.url!.path == "/v1/snapshots/current" ? .init(body: Fixtures.pointer(name)) : nil
        }
        let address = keptOnDomain()
        _ = try? await syncer(address).checkPointer(locale: "en")
        XCTAssertEqual(requests(to: "festival.example").count, 1, "an answer is not asked again")
        XCTAssertFalse(requests(to: "odeon.test").isEmpty)
        XCTAssertEqual(address.url, bundled, "the rest of the round")
        XCTAssertEqual(defaults.string(forKey: ApiAddress.key(event: event)), domain, "nothing kept")
    }

    func testAnHttpAnswerOfTheKeptAddressHasNoFallback() async throws {
        for (status, code) in [(404, "event_not_found"), (503, "organization_suspended"), (308, "event_moved")] {
            StubProtocol.handler = { request in
                request.url!.host() == "festival.example"
                    ? .init(status: status, body: Fixtures.json(["error": ["code": code]]))
                    : .init(body: Fixtures.pointer(String(repeating: "a", count: 64)))
            }
            let address = keptOnDomain()
            do {
                _ = try await syncer(address).checkPointer(locale: "en")
                XCTFail("\(status) is the kept address's answer")
            } catch {}
            XCTAssertEqual(StubProtocol.requests.count, 1, "\(status): not asked again")
            XCTAssertTrue(requests(to: "odeon.test").isEmpty, "\(status)")
            XCTAssertEqual(address.url.absoluteString, domain)
        }
    }

    func testNoFallbackWhenTheBuiltAddressIsTheKeptOne() async throws {
        StubProtocol.handler = { _ in nil }
        let address = address()
        _ = try? await syncer(address).checkPointer(locale: "en")
        XCTAssertEqual(StubProtocol.requests.count, 2)
        XCTAssertEqual(address.url, bundled)
    }

    func testThePointerCheckFollowsTheOffer() async throws {
        let name = String(repeating: "d", count: 64)
        StubProtocol.handler = { request in
            switch (request.url!.host(), request.url!.path) {
            case ("odeon.test", "/v1/snapshots/current"):
                return .init(body: Fixtures.json(["name": name, "proto": 1, "minSupportedBuild": 0, "recommendedBuild": 0,
                                                  "apiUrl": "https://festival.example/_/api"]))
            case ("festival.example", "/_/api/v1/snapshots/current"): return .init(body: Fixtures.pointer(name))
            default: return nil
            }
        }
        let address = address()
        // The snapshot itself is not stubbed: the check fails after the move.
        _ = try? await syncer(address).checkPointer(locale: "en")
        XCTAssertEqual(address.url.absoluteString, "https://festival.example/_/api")
        XCTAssertEqual(StubProtocol.requests.last?.url?.absoluteString, "https://festival.example/_/api/v1/snapshots/\(name)")
    }
}
