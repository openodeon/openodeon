import OpenodeonCore
import UserNotifications
import XCTest
@testable import Openodeon

final class PayloadTests: XCTestCase {
    private func payload(_ link: Any?, v: Any = 1, extra: [String: Any] = [:]) -> [AnyHashable: Any] {
        var odeon: [String: Any] = ["v": v, "notificationId": "n1", "eventId": "e1"]
        if let link { odeon["link"] = link }
        odeon.merge(extra) { $1 }
        return ["aps": ["alert": ["title": "Doors open", "body": "Gates A and B."], "mutable-content": 1], "odeon": odeon]
    }

    func testEveryLinkKind() {
        let cases: [([String: Any], AppLink?)] = [
            (["kind": "entity", "entity": "session", "id": "5e55"], .entity("session", "5e55")),
            (["kind": "entity", "entity": "participant", "id": "p-1"], .entity("participant", "p-1")),
            (["kind": "entity", "entity": "activity", "id": "ac1"], .entity("activity", "ac1")),
            (["kind": "entity", "entity": "place", "id": "pl_1"], .entity("place", "pl_1")),
            (["kind": "entity", "entity": "article", "id": "a1"], .entity("article", "a1")),
            (["kind": "screen", "screenId": "faq"], .screen("faq")),
            (["kind": "page", "pageId": "pg1"], .page("pg1")),
            (["kind": "url", "url": "https://example.org/x"], .url(URL(string: "https://example.org/x")!)),
            (["kind": "email", "email": "hi@example.org"], .email("hi@example.org")),
            (["kind": "phone", "phone": "+33 1 23"], .phone("+33 1 23")),
            // Unknown or incomplete: no link, never a crash.
            (["kind": "entity", "entity": "partner", "id": "x"], nil),
            (["kind": "entity", "entity": "session"], nil),
            (["kind": "entity", "entity": "session", "id": "../etc"], nil),
            (["kind": "url", "url": "javascript:alert(1)"], nil),
            (["kind": "screen"], nil),
            (["kind": "hologram", "id": "x"], nil),
            (["kind": 42], nil),
            ([:], nil),
        ]
        for (link, expected) in cases {
            let parsed = PushPayload.parse(payload(link))
            XCTAssertNotNil(parsed, "\(link)")
            XCTAssertEqual(parsed?.link, expected, "\(link)")
        }
    }

    func testFieldsAndUnknownKeys() throws {
        let p = try XCTUnwrap(PushPayload.parse(payload(["kind": "screen", "screenId": "home"], extra: ["test": true, "future": ["a": 1]])))
        XCTAssertEqual(p.version, 1)
        XCTAssertEqual(p.notificationId, "n1")
        XCTAssertEqual(p.eventId, "e1")
        XCTAssertTrue(p.test)
        XCTAssertEqual(p.link, .screen("home"))
    }

    func testAnUnknownVersionStillReadsWhatItCan() throws {
        XCTAssertEqual(PushPayload.parse(payload(["kind": "screen", "screenId": "home"], v: 7))?.link, .screen("home"))
        XCTAssertEqual(PushPayload.parse(payload(["kind": "screen", "screenId": "home"], v: "two"))?.version, nil)
        XCTAssertEqual(PushPayload.parse(payload("not an object"))?.link, nil)
    }

    func testOtherNotificationsAreNotOurs() {
        XCTAssertNil(PushPayload.parse(["aps": ["alert": "hi"]]))
        XCTAssertNil(PushPayload.parse(["odeon": 3]))
    }

    func testTheFcmStyleStringIsReadToo() {
        let s = #"{"v":1,"notificationId":"n","eventId":"e","link":{"kind":"entity","entity":"session","id":"s1"}}"#
        XCTAssertEqual(PushPayload.parse(["odeon": s])?.link, .entity("session", "s1"))
    }

    func testAReminderOpensItsSession() {
        XCTAssertEqual(PushCenter.link(for: [Reminders.userInfoKey: "5e55"]), .entity("session", "5e55"))
        XCTAssertEqual(PushCenter.link(for: payload(["kind": "screen", "screenId": "faq"])), .screen("faq"))
        XCTAssertNil(PushCenter.link(for: [:]))
    }

    func testDeepLinks() {
        let s = "fest"
        func parse(_ u: String) -> AppLink? { AppLink.parse(url: URL(string: u)!, scheme: s) }
        XCTAssertEqual(parse("fest://session/5e55"), .entity("session", "5e55"))
        XCTAssertEqual(parse("FEST://participant/p1"), .entity("participant", "p1"))
        XCTAssertEqual(parse("fest://place/pl1"), .entity("place", "pl1"))
        XCTAssertEqual(parse("fest://activity/ac1"), .entity("activity", "ac1"))
        XCTAssertEqual(parse("fest://article/a1"), .entity("article", "a1"))
        XCTAssertEqual(parse("fest://screen/faq"), .screen("faq"))
        XCTAssertEqual(parse("fest://settings"), .settings)
        XCTAssertEqual(parse("fest://settings/"), .settings)
        XCTAssertNil(parse("fest://session"))
        XCTAssertNil(parse("fest://session/a/b"))
        XCTAssertNil(parse("fest://session/%2E%2E%2Fx"))
        XCTAssertNil(parse("fest://partner/x"))
        XCTAssertNil(parse("other://session/5e55"))
        XCTAssertNil(parse("https://example.org/session/5e55"))
        XCTAssertNil(AppLink.parse(url: URL(string: "fest://session/1")!, scheme: nil))
    }

    func testDeepLinksToACustomItem() {
        func parse(_ u: String) -> AppLink? { AppLink.parse(url: URL(string: u)!, scheme: "fest") }
        XCTAssertEqual(parse("fest://collection/food-trucks/c2000000-0000-4000-8000-000000000001"),
                       .collectionItem(key: "food-trucks", id: "c2000000-0000-4000-8000-000000000001"))
        XCTAssertEqual(parse("fest://collection/stalls2/x_1"), .collectionItem(key: "stalls2", id: "x_1"))
        XCTAssertEqual(parse("FEST://Collection/trucks/c1"), .collectionItem(key: "trucks", id: "c1"))
        for bad in ["fest://collection", "fest://collection/trucks", "fest://collection/trucks/c1/x",
                    "fest://collection/Trucks/c1", "fest://collection/-trucks/c1", "fest://collection/trucks-/c1",
                    "fest://collection/food--trucks/c1", "fest://collection/food_trucks/c1", "fest://collection/trucks/%2E%2E%2Fx",
                    "other://collection/trucks/c1"] {
            XCTAssertNil(parse(bad), bad)
        }
        XCTAssertTrue(AppLink.isValidCollectionKey("a1-b2-c3"))
        XCTAssertFalse(AppLink.isValidCollectionKey(""))
    }
}

/// App links: `https://{host}{linkPath}[/{target}]`, the scheme's grammar after the prefix.
final class AppLinkTests: XCTestCase {
    private let web = WebLinks(hosts: ["fest.odeon.example", "App.Example.com"], path: "/app")!
    private func parse(_ u: String, _ web: WebLinks? = nil) -> AppLink? { AppLink.parse(url: URL(string: u)!, web: web ?? self.web) }

    func testEveryTargetKind() {
        XCTAssertEqual(parse("https://fest.odeon.example/app/session/5e55"), .entity("session", "5e55"))
        XCTAssertEqual(parse("https://fest.odeon.example/app/activity/ac1"), .entity("activity", "ac1"))
        XCTAssertEqual(parse("https://fest.odeon.example/app/participant/p-1"), .entity("participant", "p-1"))
        XCTAssertEqual(parse("https://fest.odeon.example/app/place/pl_1"), .entity("place", "pl_1"))
        XCTAssertEqual(parse("https://fest.odeon.example/app/article/a1"), .entity("article", "a1"))
        XCTAssertEqual(parse("https://fest.odeon.example/app/screen/faq"), .screen("faq"))
        XCTAssertEqual(parse("https://fest.odeon.example/app/collection/food-trucks/c1"), .collectionItem(key: "food-trucks", id: "c1"))
        XCTAssertEqual(parse("https://fest.odeon.example/app/map"), .map(nil, feature: nil))
        XCTAssertEqual(parse("https://fest.odeon.example/app/map/m1"), .map("m1", feature: nil))
        XCTAssertEqual(parse("https://fest.odeon.example/app/map/m1?feature=place:b1"), .map("m1", feature: "place:b1"))
        XCTAssertEqual(parse("https://fest.odeon.example/app/map?feature=f2"), .map(nil, feature: "f2"))
        XCTAssertEqual(parse("https://fest.odeon.example/app/session/5e55/"), .entity("session", "5e55"))
        // The scheme's rules after the prefix; what they refuse opens the closest parent, else the home.
        XCTAssertEqual(parse("https://fest.odeon.example/app/settings"), .home, "settings is not a target of the web")
        XCTAssertEqual(parse("https://fest.odeon.example/app/session"), .home)
        XCTAssertEqual(parse("https://fest.odeon.example/app/session/a/b"), .entity("session", "a"))
        XCTAssertEqual(parse("https://fest.odeon.example/app/partner/x"), .home)
        XCTAssertEqual(parse("https://fest.odeon.example/app/map/a1/b2"), .map("a1", feature: nil))
        XCTAssertEqual(parse("https://fest.odeon.example/app/collection/Trucks/c1"), .home)
    }

    /// A link of a newer release (a kind this build does not know, more segments) still opens the
    /// app: on the closest parent it reads, else its home.
    func testAnUnknownTargetOpensTheClosestParentOrTheHome() {
        XCTAssertEqual(parse("https://fest.odeon.example/app/lineup"), .home)
        // A buyer's link whose token is not one is said, not opened as the home.
        XCTAssertEqual(parse("https://fest.odeon.example/app/ticket/t1?utm_source=mail"), .badTicketLink)
        XCTAssertEqual(parse("https://fest.odeon.example/app/session/5e55/reviews"), .entity("session", "5e55"))
        XCTAssertEqual(parse("https://fest.odeon.example/app/collection/trucks/c1/menu"), .collectionItem(key: "trucks", id: "c1"))
        XCTAssertEqual(AppLink.parse(webTarget: "lineup/2027"), .home)
        XCTAssertEqual(AppLink.parse(webTarget: "place/p1/photos"), .entity("place", "p1"))
        XCTAssertNil(AppLink.parse(url: URL(string: "fest://lineup")!, scheme: "fest"), "the scheme keeps refusing")
        XCTAssertNil(parse("https://other.example.org/app/lineup"), "only the build's hosts")
    }

    func testTheHomeOpensTheAppWhereItIs() {
        XCTAssertEqual(parse("https://fest.odeon.example/app"), .home)
        XCTAssertEqual(parse("https://fest.odeon.example/app/"), .home)
        XCTAssertEqual(parse("https://fest.odeon.example/app?utm_source=poster"), .home)
        XCTAssertNil(AppLink.parse(url: URL(string: "fest://")!, scheme: "fest"), "the scheme has no home")
    }

    func testOnlyTheBuildsHostsAndPath() {
        XCTAssertNil(parse("https://other.example.org/app/session/5e55"))
        XCTAssertNil(parse("https://odeon.example/app/session/5e55"))
        XCTAssertNil(parse("https://fest.odeon.example.evil.org/app/session/5e55"))
        XCTAssertNil(parse("http://fest.odeon.example/app/session/5e55"), "https only")
        XCTAssertNil(parse("https://fest.odeon.example/session/5e55"))
        XCTAssertNil(parse("https://fest.odeon.example/"))
        XCTAssertNil(parse("https://fest.odeon.example/programme/app/session/5e55"))
        XCTAssertNil(parse("https://fest.odeon.example/apple"))
        XCTAssertNil(parse("https://fest.odeon.example/app2/session/5e55"))
        XCTAssertNil(parse("https://fest.odeon.example/apps/session/5e55"))
        XCTAssertNil(parse("https://fest.odeon.example/App/session/5e55"), "the path is case-sensitive")
        XCTAssertNil(AppLink.parse(url: URL(string: "https://fest.odeon.example/app/session/5e55")!, web: nil), "a build without link hosts")
        XCTAssertNil(AppLink.parse(url: URL(string: "https://fest.odeon.example/app/session/5e55")!, scheme: "fest"))
        XCTAssertNil(AppLink.parse(url: URL(string: "fest://session/5e55")!, web: web))
    }

    func testHostsCompareWithoutCase() {
        XCTAssertEqual(parse("https://FEST.Odeon.EXAMPLE/app/session/5e55"), .entity("session", "5e55"))
        XCTAssertEqual(parse("https://app.example.com/app/screen/faq"), .screen("faq"), "any host of the build, not only the first")
        XCTAssertEqual(parse("HTTPS://fest.odeon.example/app/Session/5e55"), .entity("session", "5e55"), "the kind as the scheme reads it")
    }

    func testPercentEncoding() {
        XCTAssertEqual(parse("https://fest.odeon.example/app/%73ession/5e55"), .entity("session", "5e55"))
        XCTAssertEqual(parse("https://fest.odeon.example/app/session/5e%35%35"), .entity("session", "5e55"))
        XCTAssertEqual(parse("https://fest.odeon.example/app/session/%2E%2E%2Fx"), .home, "not an id: the home")
        XCTAssertEqual(parse("https://fest.odeon.example/app/session%2F5e55"), .home, "an encoded slash is not a separator")
        XCTAssertNil(parse("https://fest.odeon.example/ap%70/session/5e55"), "the prefix is matched as sent")
        XCTAssertEqual(parse("https://fest.odeon.example/app/map?feature=a%20b"), .home)
    }

    func testAPathWithTheEventsId() {
        let event = "e7e00000-0000-4000-8000-000000000001"
        let web = WebLinks(hosts: ["odeon.example.org"], path: "/app/\(event)")!
        XCTAssertEqual(parse("https://odeon.example.org/app/\(event)/session/5e55", web), .entity("session", "5e55"))
        XCTAssertEqual(parse("https://odeon.example.org/app/\(event)", web), .home)
        XCTAssertNil(parse("https://odeon.example.org/app/session/5e55", web))
        XCTAssertNil(parse("https://odeon.example.org/app/other-event/session/5e55", web))
        XCTAssertNil(parse("https://odeon.example.org/app/\(event)x/session/5e55", web))
    }

    /// The forms the scheme, the https link and the server all accept, and those they all refuse.
    func testLenientAndStrictFormsInEveryParser() {
        let scheme = { (t: String) in AppLink.parse(url: URL(string: "fest://\(t)")!, scheme: "fest") }
        let https = { (t: String) in self.parse("https://fest.odeon.example/app/\(t)") }
        let claimed = { (t: String) in AppLink.parse(webTarget: t) }
        let accepted: [(String, AppLink)] = [
            ("session/abc/", .entity("session", "abc")),
            ("map/m1/", .map("m1", feature: nil)),
            ("collection/trucks/c1/", .collectionItem(key: "trucks", id: "c1")),
            ("SESSION/abc", .entity("session", "abc")),
            ("Place/p1", .entity("place", "p1")),
            ("MAP?feature=f1", .map(nil, feature: "f1")),
            ("session/abc?utm_source=mail", .entity("session", "abc")),
            ("screen/faq?utm_source=mail&utm_medium=poster", .screen("faq")),
            ("map?feature=a&x=1", .map(nil, feature: "a")),
            ("map/m1?x=1&feature=a", .map("m1", feature: "a")),
        ]
        for (target, expected) in accepted {
            XCTAssertEqual(scheme(target), expected, "scheme: \(target)")
            XCTAssertEqual(https(target), expected, "https: \(target)")
            XCTAssertEqual(claimed(target), expected, "claimed: \(target)")
        }
        // Refused by the scheme; an app link opens the closest parent it reads, else the home.
        let refused: [(String, AppLink)] = [
            ("session/abc/extra", .entity("session", "abc")),
            ("map/a/b", .map("a", feature: nil)),
            ("collection/k/i/j", .collectionItem(key: "k", id: "i")),
            ("session/ab%20c", .home),
            ("session/%2561bc", .home),
            ("map?feature=a%20b", .home),
            ("map/m1?feature=place:a%20b", .home),
        ]
        for (target, opened) in refused {
            XCTAssertNil(scheme(target), "scheme: \(target)")
            XCTAssertEqual(https(target), opened, "https: \(target)")
            XCTAssertEqual(claimed(target), opened, "claimed: \(target)")
        }
    }

    func testTheBuildsHostsAndPath() {
        XCTAssertNil(WebLinks(hosts: [], path: "/app"))
        XCTAssertNil(WebLinks(hosts: [""], path: "/app"))
        XCTAssertNil(WebLinks(hosts: ["a.org"], path: "app"))
        XCTAssertNil(WebLinks(hosts: ["a.org"], path: "/app/"))
        XCTAssertNil(WebLinks.main, "the default app has no link hosts")
    }

    func testTheAddressADraftGives() throws {
        let host = try XCTUnwrap(WebLinks(home: "https://fest.odeon.example/app"))
        XCTAssertEqual(host, WebLinks(hosts: ["fest.odeon.example"], path: "/app"))
        XCTAssertEqual(host.url(.entity(entity: "session", id: "s1"))?.absoluteString, "https://fest.odeon.example/app/session/s1")
        let api = try XCTUnwrap(WebLinks(home: "http://192.168.1.20:3000/app/e1"))
        XCTAssertEqual(api.url(.entity(entity: "activity", id: "a1"))?.absoluteString, "http://192.168.1.20:3000/app/e1/activity/a1")
        XCTAssertEqual(MapLink.url(scheme: nil, web: api, mapId: "m1", feature: "f1")?.absoluteString,
                       "http://192.168.1.20:3000/app/e1/map/m1?feature=f1")
        for bad in [nil, "", "/app", "fest://app", "https://fest.odeon.example", "https://fest.odeon.example/app/", "https://u@fest.odeon.example/app",
                    "https://fest.odeon.example/app?x=1", "https://fest.odeon.example/app#x"] {
            XCTAssertNil(WebLinks(home: bad), bad ?? "nil")
        }
    }

    @MainActor
    func testContentSharesOnTheDraftsAddress() throws {
        var s = try JSONDecoder().decode(LayoutSnapshot.self, from: Fixtures.bundle.snapshot(locale: "en"))
        let store = try Fixtures.store().store
        XCTAssertNil(Resolver.resolve(snapshot: s, store: store, locale: "en", now: Fixtures.beforeFestival).shareLinks, "a published snapshot gives none")
        s.event.appLinkUrl = "https://fest.odeon.example/app"
        let content = Resolver.resolve(snapshot: s, store: store, locale: "en", now: Fixtures.beforeFestival)
        XCTAssertEqual(content.shareLinks?.url(.entity(entity: "participant", id: "p1"))?.absoluteString, "https://fest.odeon.example/app/participant/p1")
        XCTAssertEqual(content.shareLinks?.url(.entity(entity: "place", id: "pl1"))?.absoluteString, "https://fest.odeon.example/app/place/pl1")
        XCTAssertEqual(content.shareLinks?.url(.collection(key: "trucks", id: "c1"))?.absoluteString, "https://fest.odeon.example/app/collection/trucks/c1")
    }

    func testAClaimedTarget() {
        XCTAssertEqual(AppLink.parse(webTarget: "session/abc"), .entity("session", "abc"))
        XCTAssertEqual(AppLink.parse(webTarget: "map/m1?feature=f2"), .map("m1", feature: "f2"))
        XCTAssertEqual(AppLink.parse(webTarget: "collection/trucks/c1"), .collectionItem(key: "trucks", id: "c1"))
        XCTAssertEqual(AppLink.parse(webTarget: "place/p%31"), .entity("place", "p1"))
        for bad in ["", "https://evil.org/app/session/abc", "//evil.org/session/abc"] {
            XCTAssertNil(AppLink.parse(webTarget: bad), bad)
        }
        for unread in ["settings", "session", "partner/x", "session/../x"] {
            XCTAssertEqual(AppLink.parse(webTarget: unread), .home, unread)
        }
    }

    func testTheSharedMapLink() {
        let feature = "place:b1"
        let app = MapLink.url(scheme: "fest", web: web, mapId: "m1", feature: feature)
        XCTAssertEqual(app?.absoluteString, "https://fest.odeon.example/app/map/m1?feature=place%3Ab1", "on the first host")
        XCTAssertEqual(app.flatMap { parse($0.absoluteString) }, .map("m1", feature: feature))
        XCTAssertEqual(MapLink.url(scheme: nil, web: web, mapId: nil, feature: nil)?.absoluteString, "https://fest.odeon.example/app/map")
        let withEvent = WebLinks(hosts: ["odeon.example.org"], path: "/app/e1")!
        XCTAssertEqual(MapLink.url(scheme: "fest", web: withEvent, mapId: nil, feature: "f1")?.absoluteString,
                       "https://odeon.example.org/app/e1/map?feature=f1")
        let scheme = MapLink.url(scheme: "fest", web: nil, mapId: "m1", feature: feature)
        XCTAssertEqual(scheme?.absoluteString, "fest://map/m1?feature=place%3Ab1", "the scheme without link hosts")
        XCTAssertEqual(scheme.flatMap { AppLink.parse(url: $0, scheme: "fest") }, .map("m1", feature: feature))
    }
}

/// The target of a link tapped before the install: `POST /v1/app/link-claim`, once.
@MainActor
final class LinkClaimTests: XCTestCase {
    private let eventId = "e7e00000-0000-4000-8000-000000000001"
    private let session = "5e550000-0000-4000-8000-000000000004"
    private let web = WebLinks(hosts: ["fest.odeon.example"], path: "/app")

    override func tearDown() {
        StubProtocol.handler = nil
        super.tearDown()
    }

    private var claim: LinkClaim {
        LinkClaim(baseURL: URL(string: "https://odeon.test")!, client: Fixtures.client, session: StubProtocol.session())
    }

    private func answer(_ body: Any, status: Int = 200) {
        let data = Fixtures.json(body)
        StubProtocol.handler = { r in
            r.url?.path == "/v1/app/link-claim" ? .init(status: status, body: data) : nil
        }
    }

    func testTheRequest() async throws {
        answer(["link": "session/abc"])
        let link = await claim.claim(eventId: eventId)
        XCTAssertEqual(link, .entity("session", "abc"))
        let request = try XCTUnwrap(StubProtocol.requests.first)
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.url?.absoluteString, "https://odeon.test/v1/app/link-claim?event=\(eventId)")
        XCTAssertNotNil(request.value(forHTTPHeaderField: ClientInfo.headerName))
        XCTAssertNil(request.httpBody ?? request.httpBodyStream.map(Self.read))
    }

    func testNoLinkWhateverGoesWrong() async {
        answer(["link": NSNull()])
        var link = await claim.claim(eventId: eventId)
        XCTAssertNil(link, "null")
        answer(["link": "map/m1?feature=f2"])
        link = await claim.claim(eventId: eventId)
        XCTAssertEqual(link, .map("m1", feature: "f2"))
        answer(["link": "settings"])
        link = await claim.claim(eventId: eventId)
        XCTAssertEqual(link, .home, "a target outside the grammar opens the home")
        answer(["other": 1])
        link = await claim.claim(eventId: eventId)
        XCTAssertNil(link)
        answer(["error": ["code": "rate_limited"]], status: 429)
        link = await claim.claim(eventId: eventId)
        XCTAssertNil(link)
        answer(["link": "session/abc"], status: 404)
        link = await claim.claim(eventId: eventId)
        XCTAssertNil(link, "only a 200 answers")
        StubProtocol.handler = nil
        link = await claim.claim(eventId: eventId)
        XCTAssertNil(link, "offline")
    }

    func testOnceWhateverTheAnswer() async throws {
        let store = try Fixtures.store()
        StubProtocol.handler = nil
        var link = await claim.claimOnce(eventId: eventId, store: store)
        XCTAssertNil(link)
        XCTAssertEqual(StubProtocol.requests.count, 1, "asked, and failed")
        answer(["link": "session/abc"])
        link = await claim.claimOnce(eventId: eventId, store: store)
        XCTAssertNil(link)
        XCTAssertEqual(StubProtocol.requests.count, 0, "never asked again")
        let mark = try await store.run { try $0.setting(key: SettingKey.linkClaimed) }
        XCTAssertEqual(mark, "1")
    }

    func testALateAnswerIsDropped() async throws {
        let store = try Fixtures.store()
        StubProtocol.handler = { r in
            guard r.url?.path == "/v1/app/link-claim" else { return nil }
            Thread.sleep(forTimeInterval: 0.3)
            return .init(body: Fixtures.json(["link": "session/abc"]))
        }
        var late = claim
        late.deadline = 0.1
        let link = await late.claimOnce(eventId: eventId, store: store)
        XCTAssertNil(link, "answered after the deadline")
        XCTAssertEqual(StubProtocol.requests.count, 1)
        let mark = try await store.run { try $0.setting(key: SettingKey.linkClaimed) }
        XCTAssertEqual(mark, "1", "the mark stays")
        let onTime = await claim.claim(eventId: eventId)
        XCTAssertEqual(onTime, .entity("session", "abc"), "the same answer within 5 seconds counts")
        XCTAssertEqual(LinkClaim(baseURL: URL(string: "https://odeon.test")!, client: Fixtures.client, session: .shared).deadline, 5)
    }

    func testTheFirstLaunchOpensTheClaimedTargetOnce() async throws {
        answer(["link": "session/\(session)"])
        let store = try Fixtures.store()
        let model = try Fixtures.model(store, syncer: Fixtures.syncer(store), links: web)
        await model.start()
        let tab = model.router.selectedTab
        for _ in 0..<100 where model.router.path(for: tab).isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(model.router.path(for: tab), [.session(session)])
        XCTAssertEqual(StubProtocol.requests.filter { $0.url?.path == "/v1/app/link-claim" }.count, 1)

        let again = try Fixtures.model(store, syncer: Fixtures.syncer(store), links: web)
        await again.start()
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertEqual(again.router.path(for: again.router.selectedTab), [], "the next launch asks nothing")
        XCTAssertEqual(StubProtocol.requests.filter { $0.url?.path == "/v1/app/link-claim" }.count, 1)
    }

    func testNoClaimWithoutLinkHosts() async throws {
        answer(["link": "session/\(session)"])
        let store = try Fixtures.store()
        let model = try Fixtures.model(store, syncer: Fixtures.syncer(store))
        await model.start()
        try await Task.sleep(for: .milliseconds(200))
        XCTAssertTrue(StubProtocol.requests.filter { $0.url?.path == "/v1/app/link-claim" }.isEmpty)
        let mark = try await store.run { try $0.setting(key: SettingKey.linkClaimed) }
        XCTAssertNil(mark)
    }

    func testALinkThatOpenedTheAppWins() async throws {
        let store = try Fixtures.store()
        let model = try Fixtures.model(store, syncer: Fixtures.syncer(store), links: web)
        StubProtocol.handler = { r in
            guard r.url?.path == "/v1/app/link-claim" else { return nil }
            Thread.sleep(forTimeInterval: 0.2)
            return .init(body: Fixtures.json(["link": "screen/programme"]))
        }
        model.openURL(URL(string: "https://fest.odeon.example/app/session/\(session)")!)
        await model.start()
        let tab = model.router.selectedTab
        for _ in 0..<100 where StubProtocol.requests.isEmpty || model.router.path(for: tab).isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        try await Task.sleep(for: .milliseconds(400))
        XCTAssertEqual(model.router.selectedTab, tab)
        XCTAssertEqual(model.router.path(for: tab), [.session(session)])
    }

    private static func read(_ stream: InputStream) -> Data {
        stream.open()
        defer { stream.close() }
        var data = Data()
        var buffer = [UInt8](repeating: 0, count: 1024)
        while stream.hasBytesAvailable {
            let n = stream.read(&buffer, maxLength: buffer.count)
            if n <= 0 { break }
            data.append(buffer, count: n)
        }
        return data
    }
}

@MainActor
final class RoutingTests: XCTestCase {
    private let session = "5e550000-0000-4000-8000-000000000004"

    private func started() async throws -> AppModel {
        let model = try Fixtures.model(try Fixtures.store())
        await model.start()
        XCTAssertEqual(model.phase, .ready)
        return model
    }

    func testAnEntityOpensItsDetailOnTheCurrentTab() async throws {
        let model = try await started()
        let tab = model.router.selectedTab
        await model.open(.entity("session", session))
        XCTAssertEqual(model.router.path(for: tab), [.session(session)])
        await model.open(.entity("participant", "9a470000-0000-4000-8000-000000000001"))
        XCTAssertEqual(model.router.path(for: tab).last, .participant("9a470000-0000-4000-8000-000000000001"))
    }

    func testAMissingTargetIsIgnored() async throws {
        let model = try await started()
        let tab = model.router.selectedTab
        await model.open(.entity("session", "5e550000-0000-4000-8000-0000000000ff"))
        await model.open(.screen("removed"))
        await model.open(.page("p1"))
        XCTAssertEqual(model.router.path(for: tab), [])
        XCTAssertEqual(model.router.selectedTab, tab)
        XCTAssertNil(model.router.browser)
    }

    func testAScreenSelectsItsTabOrIsPushed() async throws {
        let model = try await started()
        await model.open(.entity("session", session))
        await model.open(.screen("programme"))
        XCTAssertEqual(model.router.selectedTab, "programme")
        XCTAssertEqual(model.router.path(for: "programme"), [], "a tab's screen opens at its root")
        await model.open(.screen("faq"))
        XCTAssertEqual(model.router.path(for: "programme"), [.screen("faq")], "a screen without a tab is pushed")
    }

    func testAnAddressOpensTheBrowserAndSettingsArePushed() async throws {
        let model = try await started()
        await model.open(.url(URL(string: "https://example.org")!))
        XCTAssertEqual(model.router.browser?.url.absoluteString, "https://example.org")
        await model.open(.settings)
        XCTAssertNil(model.router.browser, "a link closes the browser")
        XCTAssertEqual(model.router.path(for: model.router.selectedTab), [.settings])
    }

    func testAnAppLinkOpensAsTheSchemeDoes() async throws {
        let model = try Fixtures.model(try Fixtures.store(), links: WebLinks(hosts: ["fest.odeon.example"], path: "/app"))
        await model.start()
        let tab = model.router.selectedTab
        model.openURL(URL(string: "https://fest.odeon.example/app")!)
        model.openURL(URL(string: "https://elsewhere.org/app/session/\(session)")!)
        try await Task.sleep(for: .milliseconds(100))
        XCTAssertEqual(model.router.path(for: tab), [], "the home and other addresses go nowhere")
        model.openURL(URL(string: "https://fest.odeon.example/app/session/\(session)")!)
        for _ in 0..<50 where model.router.path(for: tab).isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(model.router.path(for: tab), [.session(session)])
    }

    func testALinkBeforeTheContentShowsWaitsForIt() async throws {
        let model = try Fixtures.model(try Fixtures.store())
        await model.open(.entity("session", session))
        await model.start()
        // The queued link opens in a task of its own.
        for _ in 0..<50 where model.router.path(for: model.router.selectedTab).isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(model.router.path(for: model.router.selectedTab), [.session(session)])
    }

    func testACustomItemOpensItsScreen() async throws {
        let model = try await started()
        let tab = model.router.selectedTab
        try MapTests.put(model.store.store, "collection:trucks", CollectionTests.trucks)
        try MapTests.put(model.store.store, "collections", CollectionTests.definitions)
        await model.open(.collectionItem(key: "trucks", id: CollectionTests.crepeId))
        XCTAssertEqual(model.router.path(for: tab), [.collectionItem("trucks", CollectionTests.crepeId)])
        await model.open(.collectionItem(key: "trucks", id: "c2000000-0000-4000-8000-0000000000ff"))
        XCTAssertEqual(model.router.path(for: tab).count, 1, "an item that is not stored is ignored")
    }

    func testALinkToACollectionTheAppDoesNotSyncSyncsItFirst() async throws {
        defer { StubProtocol.handler = nil }
        let store = try Fixtures.store()
        let model = try Fixtures.model(store, syncer: Fixtures.syncer(store))
        await model.start()
        let tab = model.router.selectedTab
        let trucks = Fixtures.feed("collection:trucks", cursor: "1", upserts: CollectionTests.trucks, full: true)
        let definitions = Fixtures.feed("collections", cursor: "1", upserts: CollectionTests.definitions, full: true)
        StubProtocol.handler = { r in
            switch r.url!.path {
            case "/v1/feeds/collections/trucks": .init(body: trucks)
            case "/v1/feeds/collections": .init(body: definitions)
            default: nil
            }
        }
        XCTAssertFalse(model.feedPlan().contains("collection:trucks"))
        await model.open(.collectionItem(key: "trucks", id: CollectionTests.crepeId))
        XCTAssertEqual(model.router.path(for: tab), [.collectionItem("trucks", CollectionTests.crepeId)], "shown once synced")
        let plan = model.feedPlan()
        XCTAssertTrue(plan.contains("collection:trucks") && plan.contains("collections"), "kept in sync from then on")
        // An item the server does not have either is ignored.
        StubProtocol.handler = nil
        await model.open(.collectionItem(key: "stalls", id: "x"))
        XCTAssertEqual(model.router.path(for: tab).count, 1)
    }

    /// Devices register and claim under the manifest's event (or `-OdeonEvent`'s), never the shown
    /// snapshot's: before the first sync of a build that names another event, the snapshot is the
    /// bundled event's.
    func testTheEventIdDevicesRegisterWithIsTheManifests() async throws {
        let model = try Fixtures.model(try Fixtures.store())
        XCTAssertEqual(model.eventId, "e7e00000-0000-4000-8000-000000000001", "before any snapshot shows")
        await model.start()
        XCTAssertEqual(model.eventId, model.manifest.event)
        var manifest = model.manifest
        manifest.event = "c1e00000-0000-4000-8000-0000000000c1"
        let other = AppModel(store: try Fixtures.store(), bundle: Fixtures.bundle, manifest: manifest, syncer: nil, client: Fixtures.client,
                             links: nil, preferredLanguages: ["en"])
        await other.start()
        XCTAssertEqual(other.eventId, "c1e00000-0000-4000-8000-0000000000c1")
    }
}

final class ReminderTests: XCTestCase {
    private let now = try! Date("2027-07-09T12:00:00Z", strategy: .iso8601)

    private func session(_ id: String, _ start: String?, place: String? = nil, cancelledAt: String? = nil) -> SessionUpsert {
        let json: [String: Any?] = ["id": id, "title": "Set \(id)", "kind": "performance", "startsAt": start, "placeId": place, "position": 0, "status": "published", "cancelledAt": cancelledAt, "schemaVersion": 1, "updatedAt": "2026-11-14T11:57:01Z"]
        return try! JSONDecoder().decode(SessionUpsert.self, from: Fixtures.json(json.compactMapValues { $0 }))
    }

    func testACancelledSessionGetsNoReminder() {
        let before = Reminders.plan(sessions: [session("a", "2027-07-09T14:00:00Z"), session("b", "2027-07-09T15:00:00Z")], favorites: ["a", "b"], placeNames: [:], now: now, leadMinutes: 15)
        XCTAssertEqual(before.map(\.sessionId), ["a", "b"])
        // Cancelled after its reminder was scheduled: the next plan leaves it out, so the pass removes it.
        let after = Reminders.plan(sessions: [session("a", "2027-07-09T14:00:00Z", cancelledAt: "2027-07-09T11:30:00Z"), session("b", "2027-07-09T15:00:00Z")], favorites: ["a", "b"], placeNames: [:], now: now, leadMinutes: 15)
        XCTAssertEqual(after.map(\.sessionId), ["b"])
    }

    func testAPostponedSessionGetsNoReminderAndIsNeverOn() {
        var a = session("a", "2027-07-09T14:00:00Z")
        a.postponedAt = "2027-07-09T11:30:00Z"
        let plan = Reminders.plan(sessions: [a, session("b", "2027-07-09T15:00:00Z")], favorites: ["a", "b"], placeNames: [:], now: now, leadMinutes: 15)
        XCTAssertEqual(plan.map(\.sessionId), ["b"])
        var on = session("c", "2027-07-09T11:00:00Z")
        on.endsAt = "2027-07-09T13:00:00Z"
        on.postponedAt = "2027-07-09T10:00:00Z"
        XCTAssertFalse(EventTime.isOn(on, at: now))
        XCTAssertEqual(EventTime.status(on), .postponed)
    }

    func testASessionsPriceStatusAndTicketLink() {
        let en = Locale(identifier: "en_US")
        var s = session("a", "2027-07-09T14:00:00Z")
        XCTAssertNil(EventTime.price(s, locale: en, free: "Free"))
        s.priceMin = 0
        XCTAssertEqual(EventTime.price(s, locale: en, free: "Free"), "Free")
        s.priceMin = 25
        s.currency = "EUR"
        XCTAssertEqual(EventTime.price(s, locale: en, free: "Free"), "€25")
        s.priceMax = 35
        XCTAssertEqual(EventTime.price(s, locale: en, free: "Free"), "€25 – €35")
        s.availability = .soldOut
        XCTAssertEqual(EventTime.status(s), .soldOut)
        s.cancelledAt = "2027-07-09T10:00:00Z"
        XCTAssertEqual(EventTime.status(s), .cancelled)
        XCTAssertNil(EventTime.ticketURL(s))
        s.links = [Link(kind: .website, url: "https://a.example"), Link(kind: .tickets, url: "https://t.example/a")]
        XCTAssertEqual(EventTime.ticketURL(s)?.absoluteString, "https://t.example/a")
    }

    func testACancelledSessionIsNeverOnAndIsSpokenAsCancelled() {
        var s = session("a", "2027-07-09T11:00:00Z")
        s.endsAt = "2027-07-09T13:00:00Z"
        XCTAssertTrue(EventTime.isOn(s, at: now))
        s.cancelledAt = "2027-07-09T10:00:00Z"
        XCTAssertFalse(EventTime.isOn(s, at: now))
        let spoken = SessionMeta.spoken(s, content: ResolvedContent(), showPlace: false, timeZone: TimeZone(identifier: "UTC")!, strings: Strings(localeIdentifier: "en"), on: false)
        XCTAssertTrue(spoken.hasPrefix("Set a, Cancelled"), spoken)
    }

    func testOneReminderPerFavoriteSessionStillAhead() {
        let sessions = [
            session("a", "2027-07-09T14:00:00Z", place: "main"),
            session("b", "2027-07-09T12:10:00Z"),  // its reminder time has passed
            session("c", "2027-07-09T11:00:00Z"),  // already started
            session("d", nil),                     // no time yet
            session("e", "2027-07-09T13:00:00Z"),
            session("f", "2027-07-09T13:30:00Z"),  // not a favorite
        ]
        let plan = Reminders.plan(sessions: sessions, favorites: ["a", "b", "c", "d", "e"], placeNames: ["main": "Main Stage"], now: now, leadMinutes: 15)
        XCTAssertEqual(plan.map(\.sessionId), ["e", "a"], "nearest first")
        XCTAssertEqual(plan.last?.fireDate, try! Date("2027-07-09T13:45:00Z", strategy: .iso8601))
        XCTAssertEqual(plan.last?.placeName, "Main Stage")
        XCTAssertEqual(plan.last?.id, "odeon.reminder.session.a")
    }

    func testOffMeansNone() {
        XCTAssertEqual(Reminders.plan(sessions: [session("a", "2027-07-09T14:00:00Z")], favorites: ["a"], placeNames: [:], now: now, leadMinutes: 0), [])
    }

    func testCappedToTheSystemLimitByNearest() {
        let sessions = (0..<100).map { i in session(String(format: "s%03d", i), EventTime.iso(now.addingTimeInterval(Double(100 - i) * 3600))) }
        let plan = Reminders.plan(sessions: sessions, favorites: Set(sessions.map(\.id)), placeNames: [:], now: now, leadMinutes: 10)
        XCTAssertEqual(plan.count, 64)
        XCTAssertEqual(plan.first?.sessionId, "s099")
        XCTAssertEqual(plan.last?.sessionId, "s036")
    }

    func testAMovedSessionMovesItsReminder() {
        let before = Reminders.plan(sessions: [session("a", "2027-07-09T14:00:00Z")], favorites: ["a"], placeNames: [:], now: now, leadMinutes: 30)
        let after = Reminders.plan(sessions: [session("a", "2027-07-09T16:00:00Z")], favorites: ["a"], placeNames: [:], now: now, leadMinutes: 30)
        XCTAssertEqual(before.first?.id, after.first?.id, "the same request is replaced")
        XCTAssertEqual(after.first?.fireDate, try! Date("2027-07-09T15:30:00Z", strategy: .iso8601))
    }

    func testTheRequestFiresAtTheReminderTime() throws {
        let p = try XCTUnwrap(Reminders.plan(sessions: [session("a", "2027-07-09T14:00:00Z", place: "m")], favorites: ["a"], placeNames: ["m": "Main Stage"], now: now, leadMinutes: 15).first)
        let request = ReminderScheduler.request(p, strings: Strings(localeIdentifier: "en"), timeZone: TimeZone(identifier: "Europe/Paris")!)
        XCTAssertEqual(request.identifier, "odeon.reminder.session.a")
        XCTAssertEqual(request.content.title, "Set a")
        XCTAssertTrue(request.content.body.contains("Main Stage"), request.content.body)
        XCTAssertTrue(request.content.body.contains("4:00") || request.content.body.contains("16:00"), request.content.body)
        XCTAssertEqual(request.content.userInfo[Reminders.userInfoKey] as? String, "a")
        let trigger = try XCTUnwrap(request.trigger as? UNCalendarNotificationTrigger)
        XCTAssertEqual(trigger.nextTriggerDate(), try! Date("2027-07-09T13:45:00Z", strategy: .iso8601))
    }
}

/// Link logos, the same cases as `packages/schema/test/link-logo.test.ts`.
final class LinkLogoTests: XCTestCase {
    func testDomainOfAWebAddress() {
        let cases: [(String, String?)] = [
            ("https://www.instagram.com/lesetoiles", "instagram.com"),
            ("https://youtu.be/dQw4w9WgXcQ", "youtube.com"),
            ("https://music.youtube.com/channel/x", "music.youtube.com"),
            ("https://open.spotify.com/artist/1", "spotify.com"),
            ("https://lesetoiles.bandcamp.com/album/nuit", "bandcamp.com"),
            ("https://m.facebook.com/lesetoiles", "facebook.com"),
            ("https://twitter.com/lesetoiles", "x.com"),
            ("https://t.me/lesetoiles", "telegram.org"),
            ("HTTPS://WWW.Brasserie.Example/menu?x=1", "brasserie.example"),
            ("http://shop.brasserie.example", "shop.brasserie.example"),
            // Not a public web address: no logo.
            ("mailto:hi@example.org", nil),
            ("tel:+33123456789", nil),
            ("https://localhost:3000/x", nil),
            ("https://192.168.1.10/x", nil),
            ("https://[::1]/x", nil),
            ("notspotify.community", nil),
            ("", nil),
        ]
        for (url, expected) in cases {
            XCTAssertEqual(LinkLogos.domain(url), expected, url)
        }
        // A host that only ends like a service's is its own site.
        XCTAssertEqual(LinkLogos.domain("https://notspotify.com/x"), "notspotify.com")
    }

    func testAddressOfALogo() {
        XCTAssertEqual(
            LinkLogos.url(token: "pk_test12345678", link: "https://youtu.be/x", dark: false)?.absoluteString,
            "https://img.logo.dev/youtube.com?token=pk_test12345678&size=64&format=png&theme=light&fallback=404"
        )
        XCTAssertEqual(
            LinkLogos.url(token: "pk_test12345678", link: "https://brasserie.example", dark: true)?.absoluteString,
            "https://img.logo.dev/brasserie.example?token=pk_test12345678&size=64&format=png&theme=dark&fallback=404"
        )
        // Without the install's key, or for an address without a domain, nothing is asked.
        XCTAssertNil(LinkLogos.url(token: nil, link: "https://youtu.be/x", dark: false))
        XCTAssertNil(LinkLogos.url(token: "", link: "https://youtu.be/x", dark: false))
        XCTAssertNil(LinkLogos.url(token: "pk_test12345678", link: "mailto:hi@example.org", dark: false))
    }
}
