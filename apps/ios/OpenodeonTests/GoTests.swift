import Foundation
import OpenodeonCore
import XCTest
@testable import Openodeon

/// openodeon Go: what is no preview link, the draft's client, and a preview end to end against a
/// stubbed server.
final class GoLinkTests: XCTestCase {
    func testAnOrderOrTicketLinkIsNotAPreviewLink() throws {
        XCTAssertTrue(GoLink.isTicketLink(try XCTUnwrap(URL(string: "openodeon-go://order/o1.abc"))))
        XCTAssertTrue(GoLink.isTicketLink(try XCTUnwrap(URL(string: "openodeon-go://ticket/t1.v.abc"))))
        XCTAssertFalse(GoLink.isTicketLink(try XCTUnwrap(URL(string: "openodeon-go://open?link=x"))))
        XCTAssertFalse(GoLink.isTicketLink(try XCTUnwrap(URL(string: "openodeon://order/o1.abc"))))
        XCTAssertNil(GoLink.parse("openodeon-go://order/o1.abc"))
    }
}

/// The draft's client: the bytes it takes are those its ETag names.
final class DraftClientTests: XCTestCase {
    override func tearDown() {
        StubProtocol.handler = nil
        super.tearDown()
    }

    private let draft = DraftClient(client: SyncClient(baseURL: URL(string: "https://odeon.test")!, client: Fixtures.client, session: StubProtocol.session()),
                                    token: "the.token")

    private func body() throws -> Data { try Fixtures.bundle.snapshot(locale: "en") }

    func testABodyThatIsNotItsETagIsRejected() async throws {
        let data = try body()
        for headers in [["ETag": "\"\(String(repeating: "0", count: 64))\""], [:]] {
            StubProtocol.handler = { _ in .init(body: data, headers: headers) }
            do {
                _ = try await draft.fetch(locale: "en", stored: nil)
                XCTFail("accepted \(headers)")
            } catch {
                XCTAssertEqual(error as? SyncError, .digestMismatch)
            }
        }
        let name = ContentStore.sha256(data)
        StubProtocol.handler = { _ in .init(body: data, headers: ["ETag": "W/\"\(name.uppercased())\""]) }
        let weak = try await draft.fetch(locale: "en", stored: nil)
        XCTAssertEqual(weak, .snapshot(name: name, data: data), "a weak or upper-case tag names the same bytes")
        // Caddy's `encode` compresses the answer and sends `"<sha256>-gzip"`; the body read is decoded.
        for coding in ["gzip", "zstd", "br"] {
            StubProtocol.handler = { _ in .init(body: data, headers: ["ETag": "\"\(name)-\(coding)\""]) }
            let coded = try await draft.fetch(locale: "en", stored: nil)
            XCTAssertEqual(coded, .snapshot(name: name, data: data), "a tag marked \(coding) names the same bytes")
        }
    }
}

/// A preview from its link to an expired link, against a stubbed server.
@MainActor
final class GoSessionTests: XCTestCase {
    /// The draft the stubbed server answers, which a test changes.
    private final class Server: @unchecked Sendable {
        private let lock = NSLock()
        private var _draft: Data
        private var _status = 200

        init(draft: Data) { _draft = draft }

        var draft: Data {
            get { lock.withLock { _draft } }
            set { lock.withLock { _draft = newValue } }
        }

        var status: Int {
            get { lock.withLock { _status } }
            set { lock.withLock { _status = newValue } }
        }

        func respond(_ request: URLRequest) -> StubProtocol.Response? {
            let path = request.url!.path
            if path == "/v1/app/draft" {
                guard status == 200 else { return .init(status: status, body: Fixtures.json(["error": ["code": "preview_token_expired"]])) }
                let data = draft, name = ContentStore.sha256(data)
                if request.value(forHTTPHeaderField: "If-None-Match") == "\"\(name)\"" { return .init(status: 304, body: Data()) }
                return .init(body: data, headers: ["ETag": "\"\(name)\""])
            }
            if path.hasPrefix("/v1/feeds/") {
                let q = Fixtures.query(request)
                return .init(body: Fixtures.feed(String(path.dropFirst("/v1/feeds/".count)), cursor: (q["since"] ?? "") + "1", full: q["since"] == nil))
            }
            return nil
        }
    }

    override func tearDown() {
        StubProtocol.handler = nil
        super.tearDown()
    }

    /// Empty defaults of the test's own, removed after it.
    private func freshDefaults() -> UserDefaults {
        let suite = "go-tests-\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        addTeardownBlock { UserDefaults(suiteName: suite)?.removePersistentDomain(forName: suite) }
        return defaults
    }

    /// The bundled English snapshot under another app name: another draft of the same event.
    private func renamed(_ data: Data, _ name: String) throws -> Data {
        var doc = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
        var app = try XCTUnwrap(doc["app"] as? [String: Any])
        app["name"] = name
        doc["app"] = app
        return try JSONSerialization.data(withJSONObject: doc, options: [.sortedKeys])
    }

    private func session(_ defaults: UserDefaults,
                         directory: URL = FileManager.default.temporaryDirectory.appending(path: "odeon-go-\(UUID().uuidString)")) -> GoSession {
        GoSession(defaults: defaults, directory: directory, preferredLanguages: ["en-GB"], clock: { Fixtures.beforeFestival }) {
            DraftClient(client: SyncClient(baseURL: $0.baseURL, client: Fixtures.client, session: StubProtocol.session()), token: $0.token)
        }
    }

    func testALinkOpensTheDraftWhichFollowsEditsUntilTheLinkExpires() async throws {
        let server = Server(draft: try Fixtures.bundle.snapshot(locale: "en"))
        StubProtocol.handler = { server.respond($0) }
        let defaults = freshDefaults()
        let directory = FileManager.default.temporaryDirectory.appending(path: "odeon-go-\(UUID().uuidString)")
        let go = session(defaults, directory: directory)
        let link = try XCTUnwrap(GoLink.parse("https://odeon.test/go/the.token"))

        await go.open(link)
        let model = try XCTUnwrap(go.model)
        XCTAssertTrue(model.isPreview)
        XCTAssertEqual(model.phase, .ready)
        XCTAssertEqual(model.locale, "en")
        XCTAssertEqual(model.app?.name, "Demo Festival")
        XCTAssertEqual(model.snapshotSource, "remote", "nothing comes from a bundle")
        XCTAssertEqual(model.gate, .open)
        XCTAssertNil(model.devices)
        XCTAssertNil(model.push)
        // Go claims test orders bought in the preview, under an identity registered at the first
        // claim: none yet.
        XCTAssertNotNil(model.wallet)
        // A preview is not a visit: nothing counts, nothing is asked or sent.
        XCTAssertNil(model.stats)
        XCTAssertEqual(model.measurement?.preview, true)
        XCTAssertEqual(model.measurement?.counting, false)
        XCTAssertFalse(model.showsMeasurementAsk)
        XCTAssertFalse(try model.store.store.countStat(metric: "screen_view", kind: "screen", refId: "home", nowMs: StatCounter.ms(Fixtures.beforeFestival)))
        XCTAssertNil(try model.store.store.drainStats(nowMs: StatCounter.ms(Fixtures.beforeFestival)))
        XCTAssertEqual(defaults.string(forKey: GoSession.linkKey), link.address.absoluteString)
        let storeFile = directory.appending(path: "\(link.storeName(eventId: "e7e00000-0000-4000-8000-000000000001")).sqlite")
        XCTAssertTrue(FileManager.default.fileExists(atPath: storeFile.path), "one store per server and event")
        let first = try XCTUnwrap(StubProtocol.requests.first)
        XCTAssertEqual(first.url?.path, "/v1/app/draft", "the draft before anything else")
        XCTAssertNil(Fixtures.query(first)["locale"])

        // Nothing changed: a 304, and nothing to read.
        await model.sync(syncRequestPointer())
        XCTAssertEqual(model.draftUpdates, 0)

        // An edit in the admin.
        server.draft = try renamed(server.draft, "Demo Festival (draft)")
        await model.sync(syncRequestPointer())
        XCTAssertEqual(model.app?.name, "Demo Festival (draft)")
        XCTAssertEqual(model.draftUpdates, 1)
        XCTAssertTrue(StubProtocol.requests.contains { $0.url!.path.hasPrefix("/v1/feeds/") }, "a new draft reads its feeds")
        XCTAssertFalse(StubProtocol.requests.contains { $0.url!.path.hasPrefix("/v1/snapshots") || $0.url!.path.hasPrefix("/v1/devices") })

        // The link expires.
        server.status = 410
        await model.sync()
        guard case .failed(.expired, _) = go.state else { return XCTFail("\(go.state)") }
        XCTAssertNil(defaults.string(forKey: GoSession.linkKey), "an expired link is forgotten")
    }
}
