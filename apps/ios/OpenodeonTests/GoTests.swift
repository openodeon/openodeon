import Foundation
import OpenodeonCore
import XCTest
@testable import Openodeon

/// openodeon Go: its links, the draft's client and channel, and a preview end to end
/// against a stubbed server.
final class GoLinkTests: XCTestCase {
    func testTheAddressNamesTheServerAndTheToken() throws {
        let link = try XCTUnwrap(GoLink.parse("https://odeon.example/go/e7e0.1767225600.c2lnbmF0dXJl"))
        XCTAssertEqual(link.baseURL.absoluteString, "https://odeon.example")
        XCTAssertEqual(link.token, "e7e0.1767225600.c2lnbmF0dXJl")
        XCTAssertEqual(link.address.absoluteString, "https://odeon.example/go/e7e0.1767225600.c2lnbmF0dXJl")
        XCTAssertEqual(link.host, "odeon.example")
    }

    func testALocalServerWithAPortAndAPathPrefix() throws {
        let local = try XCTUnwrap(GoLink.parse("http://localhost:3000/go/tok"))
        XCTAssertEqual(local.baseURL.absoluteString, "http://localhost:3000")
        XCTAssertEqual(local.host, "localhost:3000")
        let prefixed = try XCTUnwrap(GoLink.parse("  https://example.org/odeon/api/go/tok/?utm=x#top\n"))
        XCTAssertEqual(prefixed.baseURL.absoluteString, "https://example.org/odeon/api")
        XCTAssertEqual(prefixed.token, "tok")
        XCTAssertEqual(prefixed.address.absoluteString, "https://example.org/odeon/api/go/tok", "query and fragment are not kept")
        // The API is under the prefix.
        let client = DraftClient(client: SyncClient(baseURL: prefixed.baseURL, client: Fixtures.client, session: StubProtocol.session()), token: prefixed.token)
        XCTAssertEqual(client.client.url("app/draft", query: ["token": "tok"]).absoluteString, "https://example.org/odeon/api/v1/app/draft?token=tok")
    }

    func testTheSchemeFormCarriesTheAddress() throws {
        let address = "http://192.168.1.20:3000/go/abc.def"
        let encoded = address.addingPercentEncoding(withAllowedCharacters: .alphanumerics)!
        let link = try XCTUnwrap(GoLink.parse("openodeon-go://open?link=\(encoded)"))
        XCTAssertEqual(link, GoLink.parse(address))
        XCTAssertEqual(link.baseURL.absoluteString, "http://192.168.1.20:3000")
        XCTAssertEqual(link.token, "abc.def")
        XCTAssertEqual(GoLink.parse(url: link.appURL), link, "the scheme form round-trips")
        XCTAssertEqual(GoLink.parse("OPENODEON-GO://open?link=\(encoded)"), link)
    }

    func testAnOrderOrTicketLinkIsNotAPreviewLink() throws {
        XCTAssertTrue(GoLink.isTicketLink(try XCTUnwrap(URL(string: "openodeon-go://order/o1.abc"))))
        XCTAssertTrue(GoLink.isTicketLink(try XCTUnwrap(URL(string: "openodeon-go://ticket/t1.v.abc"))))
        XCTAssertFalse(GoLink.isTicketLink(try XCTUnwrap(URL(string: "openodeon-go://open?link=x"))))
        XCTAssertFalse(GoLink.isTicketLink(try XCTUnwrap(URL(string: "openodeon://order/o1.abc"))))
        XCTAssertNil(GoLink.parse("openodeon-go://order/o1.abc"))
    }

    func testJunkIsNotALink() {
        for text in ["", "   ", "hello", "odeon.example/go/tok", "https://odeon.example", "https://odeon.example/go", "https://odeon.example/go/",
                     "https://odeon.example/tok", "https://odeon.example/x/tok", "https://odeon.example/go/tok/more", "ftp://odeon.example/go/tok",
                     "openodeon-go://open", "openodeon-go://other?link=https%3A%2F%2Fodeon.example%2Fgo%2Ftok",
                     "openodeon-go://open?link=openodeon-go%3A%2F%2Fopen", "openodeon-go://open?link=junk", "openodeon://session/s1",
                     "mailto:a@b.c", "https:///go/tok"] {
            XCTAssertNil(GoLink.parse(text), text)
        }
    }

    func testOneStorePerServerAndEvent() throws {
        let a = try XCTUnwrap(GoLink.parse("https://a.example/go/t1"))
        let a2 = try XCTUnwrap(GoLink.parse("https://a.example/go/t2"))
        let b = try XCTUnwrap(GoLink.parse("https://b.example/go/t1"))
        let event = "e7e00000-0000-4000-8000-000000000001"
        XCTAssertEqual(a.storeName(eventId: event), a2.storeName(eventId: event), "another link to the same event")
        XCTAssertNotEqual(a.storeName(eventId: event), b.storeName(eventId: event))
        // Two installs on one machine differ by their port, or by the path the API is under.
        let port3000 = try XCTUnwrap(GoLink.parse("http://localhost:3000/go/t1"))
        let port3700 = try XCTUnwrap(GoLink.parse("http://localhost:3700/go/t1"))
        let prefixed = try XCTUnwrap(GoLink.parse("http://localhost:3000/odeon/go/t1"))
        XCTAssertEqual(Set([port3000, port3700, prefixed].map { $0.storeName(eventId: event) }).count, 3)
        XCTAssertTrue(a.storeName(eventId: event).hasPrefix("go-"))
        XCTAssertTrue(a.storeName(eventId: event).hasSuffix("-\(event)"))
    }
}

/// The draft's launch screen as Go previews it.
final class GoLaunchTests: XCTestCase {
    private func app(_ fields: [String: Any] = [:], background: String? = nil) throws -> SnapshotApp {
        var json: [String: Any] = [
            "homeScreenId": "home", "navigation": ["tabs": [Any](), "more": [Any]()], "measurement": "choice",
            "theme": ["colors": background.map { ["background": $0] } ?? [:], "density": "regular", "fontDesign": "default", "motion": "full"],
        ]
        json.merge(fields) { _, new in new }
        return try JSONDecoder().decode(SnapshotApp.self, from: JSONSerialization.data(withJSONObject: json))
    }

    func testADraftWithoutALaunchScreenShowsNoneWhenItOpens() throws {
        let launch = GoLaunch(app: try app(background: "#101010"), media: [:])
        XCTAssertFalse(launch.customised)
        XCTAssertNil(launch.imageId)
        // From the menu it is the theme's background, else the shell's.
        XCTAssertEqual(launch.background, "#101010")
        XCTAssertEqual(GoLaunch(app: try app(), media: [:]).background, ThemeEngine.shell.background)
        XCTAssertFalse(GoLaunch(app: nil, media: [:]).customised)
    }

    func testTheLaunchBackgroundWinsOverTheThemesAndTheImageIsTheStoresItem() throws {
        let id = "3ed1a000-0000-4000-8000-000000000009"
        let item = try JSONDecoder().decode(MediaUpsert.self, from: Fixtures.json([
            "id": id, "fileId": "f1e00000-0000-4000-8000-000000000001", "contentType": "image/png", "size": 10,
            "url": "https://odeon.test/media/a", "schemaVersion": 1, "updatedAt": "2026-01-01T00:00:00Z",
        ]))
        let colour = GoLaunch(app: try app(["splashColor": "#146EB4"], background: "#101010"), media: [:])
        XCTAssertTrue(colour.customised)
        XCTAssertEqual(colour.background, "#146EB4")
        // The item comes with the first sync round: until then the id alone.
        let waiting = GoLaunch(app: try app(["splashId": id]), media: [:])
        XCTAssertTrue(waiting.customised)
        XCTAssertEqual(waiting.imageId, id)
        XCTAssertNil(waiting.image)
        XCTAssertEqual(GoLaunch(app: try app(["splashId": id]), media: [id: item]).image, item)
    }
}

/// The preview button's resting place, and what is remembered about it.
final class GoButtonTests: XCTestCase {
    private let room = CGSize(width: 400, height: 800)

    func testTheButtonRestsAgainstASideInsideTheMargin() {
        let right = GoButtonPlacement(side: .right, height: 0.5).center(in: room, diameter: 48, margin: 10)
        XCTAssertEqual(right, CGPoint(x: 366, y: 400))
        let left = GoButtonPlacement(side: .left, height: 0).center(in: room, diameter: 48, margin: 10)
        XCTAssertEqual(left, CGPoint(x: 34, y: 34))
        XCTAssertEqual(GoButtonPlacement(side: .left, height: 1).center(in: room, diameter: 48, margin: 10).y, 766)
    }

    func testADragEndsOnTheNearerSideAtTheHeightItWasLeft() {
        let dropped = GoButtonPlacement.nearest(to: CGPoint(x: 150, y: 400), in: room, diameter: 48, margin: 10)
        XCTAssertEqual(dropped, GoButtonPlacement(side: .left, height: 0.5))
        // Flung past the corner: the corner.
        let flung = GoButtonPlacement.nearest(to: CGPoint(x: 900, y: -200), in: room, diameter: 48, margin: 10)
        XCTAssertEqual(flung, GoButtonPlacement(side: .right, height: 0))
        // A room too small to travel in.
        let cramped = GoButtonPlacement.nearest(to: CGPoint(x: 10, y: 10), in: CGSize(width: 60, height: 60), diameter: 48, margin: 10)
        XCTAssertEqual(cramped.height, 0)
    }

    @MainActor
    func testThePlacementAndTheHiddenButtonAreRemembered() throws {
        let name = "go-button-\(UUID().uuidString)"
        let defaults = try XCTUnwrap(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let button = GoButton(defaults: defaults)
        XCTAssertTrue(button.hidden)
        XCTAssertEqual(button.placement, GoButtonPlacement())
        button.hidden = false
        button.placement = GoButtonPlacement(side: .left, height: 0.25)
        let again = GoButton(defaults: defaults)
        XCTAssertFalse(again.hidden)
        XCTAssertEqual(again.placement, GoButtonPlacement(side: .left, height: 0.25))
    }
}

final class DraftClientTests: XCTestCase {
    override func tearDown() {
        StubProtocol.handler = nil
        super.tearDown()
    }

    private let draft = DraftClient(client: SyncClient(baseURL: URL(string: "https://odeon.test")!, client: Fixtures.client, session: StubProtocol.session()),
                                    token: "the.token")

    private func body() throws -> Data { try Fixtures.bundle.snapshot(locale: "en") }

    func testTheDraftIsCheckedAgainstItsETag() async throws {
        let data = try body()
        let name = ContentStore.sha256(data)
        StubProtocol.handler = { _ in .init(body: data, headers: ["ETag": "\"\(name)\""]) }
        let answer = try await draft.fetch(locale: "fr", stored: nil)
        XCTAssertEqual(answer, .snapshot(name: name, data: data))
        let request = try XCTUnwrap(StubProtocol.requests.first)
        XCTAssertEqual(request.url?.path, "/v1/app/draft")
        XCTAssertEqual(Fixtures.query(request), ["token": "the.token", "locale": "fr"])
        XCTAssertNil(request.value(forHTTPHeaderField: "If-None-Match"))
        XCTAssertTrue(request.value(forHTTPHeaderField: "X-Odeon-Client")!.contains("caps \(ClientInfo.renderedHash)"))

        let defaultLocale = try await draft.fetch(locale: nil, stored: nil)
        XCTAssertEqual(defaultLocale, .snapshot(name: name, data: data))
        XCTAssertNil(Fixtures.query(StubProtocol.requests[1])["locale"], "no locale: the event's default")
    }

    func testAnUnchangedDraftIs304() async throws {
        StubProtocol.handler = { _ in .init(status: 304, body: Data()) }
        let answer = try await draft.fetch(locale: "en", stored: "abc")
        XCTAssertEqual(answer, .notModified)
        XCTAssertEqual(StubProtocol.requests.first?.value(forHTTPHeaderField: "If-None-Match"), "\"abc\"")
    }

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

    func testRefusals() async throws {
        let cases: [(Int, String, SyncError)] = [
            (401, "preview_token_invalid", .http(401, code: "preview_token_invalid")),
            (410, "preview_token_expired", .http(410, code: "preview_token_expired")),
            (404, "event_not_found", .http(404, code: "event_not_found")),
        ]
        for (status, code, expected) in cases {
            StubProtocol.handler = { _ in .init(status: status, body: Fixtures.json(["error": ["code": code]])) }
            do {
                _ = try await draft.fetch(locale: "en", stored: nil)
                XCTFail("\(status) accepted")
            } catch {
                XCTAssertEqual(error as? SyncError, expected)
                XCTAssertTrue((error as? SyncError)?.endsPreview ?? false, "\(status) ends the preview")
                XCTAssertEqual(GoSession.failure(for: error), [401: .invalid, 404: .invalid, 410: .expired][status])
            }
        }
        XCTAssertFalse(SyncError.http(500, code: nil).endsPreview)
        XCTAssertEqual(GoSession.failure(for: URLError(.notConnectedToInternet)), .offline)
    }

    func testAnUnknownCapsHashIsRetriedWithTheBlockList() async throws {
        let data = try body()
        let name = ContentStore.sha256(data)
        StubProtocol.handler = { request in
            Fixtures.query(request)["caps"] == nil
                ? .init(status: 400, body: Fixtures.json(["error": ["code": "caps_unknown"]]))
                : .init(body: data, headers: ["ETag": "\"\(name)\""])
        }
        _ = try await draft.fetch(locale: "en", stored: nil)
        XCTAssertEqual(StubProtocol.requests.count, 2)
        XCTAssertEqual(Fixtures.query(StubProtocol.requests[1])["caps"], ClientInfo.rendered.joined(separator: ","))
        XCTAssertEqual(Fixtures.query(StubProtocol.requests[1])["token"], "the.token")
    }

    func testTheLiveRequest() {
        let request = draft.liveRequest(lastEventId: "7")
        XCTAssertEqual(request.url?.absoluteString, "https://odeon.test/v1/app/draft/live?token=the.token")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Last-Event-ID"), "7")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Accept"), "text/event-stream")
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

    func testTheRememberedLinkReopensAndCloseForgetsIt() async throws {
        let server = Server(draft: try Fixtures.bundle.snapshot(locale: "en"))
        StubProtocol.handler = { server.respond($0) }
        let defaults = freshDefaults()
        defaults.set("https://odeon.test/go/the.token", forKey: GoSession.linkKey)
        let go = session(defaults)
        await go.launch()
        XCTAssertNotNil(go.model)
        go.close()
        guard case .start = go.state else { return XCTFail("\(go.state)") }
        XCTAssertNil(defaults.string(forKey: GoSession.linkKey))
    }

    func testFailuresSayWhatHappened() async throws {
        let go = session(freshDefaults())
        StubProtocol.handler = nil
        await go.open(text: "https://odeon.test/go/the.token")
        guard case .failed(.offline, let link?) = go.state else { return XCTFail("\(go.state)") }
        XCTAssertEqual(link.token, "the.token", "offline keeps the link to retry")

        StubProtocol.handler = { _ in .init(status: 401, body: Fixtures.json(["error": ["code": "preview_token_invalid"]])) }
        await go.retry()
        guard case .failed(.invalid, _) = go.state else { return XCTFail("\(go.state)") }

        await go.open(text: "not a link")
        guard case .failed(.invalid, nil) = go.state else { return XCTFail("\(go.state)") }
    }
}
