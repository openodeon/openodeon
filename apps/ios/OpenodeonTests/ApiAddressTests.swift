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

    /// The moved answer of an install the event left.
    private static func moved(_ request: URLRequest) -> StubProtocol.Response {
        let target = "https://new.example.org" + request.url!.path + (request.url!.query.map { "?\($0)" } ?? "")
        return .init(status: 308, body: Fixtures.json(["error": ["code": "event_moved", "apiUrl": "https://new.example.org"]]),
                     headers: ["Location": target])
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
}
