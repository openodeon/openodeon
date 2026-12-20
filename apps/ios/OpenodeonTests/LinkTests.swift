import OpenodeonCore
import UserNotifications
import XCTest
@testable import Openodeon

final class PayloadTests: XCTestCase {
    private func payload(_ link: Any) -> [AnyHashable: Any] {
        let odeon: [String: Any] = ["v": 1, "notificationId": "n1", "eventId": "e1", "link": link]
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
}

/// App links: `https://{host}{linkPath}[/{target}]`, the scheme's grammar after the prefix.
final class AppLinkTests: XCTestCase {
    private let web = WebLinks(hosts: ["fest.odeon.example", "App.Example.com"], path: "/app")!
    private func parse(_ u: String) -> AppLink? { AppLink.parse(url: URL(string: u)!, web: web) }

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

    func testAScreenSelectsItsTabOrIsPushed() async throws {
        let model = try await started()
        await model.open(.entity("session", session))
        await model.open(.screen("programme"))
        XCTAssertEqual(model.router.selectedTab, "programme")
        XCTAssertEqual(model.router.path(for: "programme"), [], "a tab's screen opens at its root")
        await model.open(.screen("faq"))
        XCTAssertEqual(model.router.path(for: "programme"), [.screen("faq")], "a screen without a tab is pushed")
    }

    func testALinkBeforeTheContentShowsWaitsForIt() async throws {
        let model = try Fixtures.model(try Fixtures.store())
        await model.open(.entity("session", session))
        await model.start()
        // The queued link opens in a task of its own.
        for _ in 0..<50 where model.router.path(for: model.router.selectedTab).isEmpty { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertEqual(model.router.path(for: model.router.selectedTab), [.session(session)])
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

    func testCappedToTheSystemLimitByNearest() {
        let sessions = (0..<100).map { i in session(String(format: "s%03d", i), EventTime.iso(now.addingTimeInterval(Double(100 - i) * 3600))) }
        let plan = Reminders.plan(sessions: sessions, favorites: Set(sessions.map(\.id)), placeNames: [:], now: now, leadMinutes: 10)
        XCTAssertEqual(plan.count, 64)
        XCTAssertEqual(plan.first?.sessionId, "s099")
        XCTAssertEqual(plan.last?.sessionId, "s036")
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
