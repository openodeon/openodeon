import OpenodeonCore
import UIKit
import CoreImage
import XCTest
@testable import Openodeon

/// Links to orders and tickets: read only with a token of the right shape, never taken from the
/// link claim, and a broken one is said, not turned into the home.
final class TicketLinkTests: XCTestCase {
    static let order = "0a1b2c3d-0000-4000-8000-00000000000a.AbCdEfGhIjKlMnOpQrSt_-"
    static let view = "0a1b2c3d-0000-4000-8000-00000000000b.v.AbCdEfGhIjKlMnOpQrSt_-"
    static let manage = "0a1b2c3d-0000-4000-8000-00000000000b.m.AbCdEfGhIjKlMnOpQrSt_-"
    private let web = WebLinks(hosts: ["fest.example"], path: "/app")

    func testTheSchemeReadsOrdersAndTickets() {
        XCTAssertEqual(AppLink.parse(url: URL(string: "chanclachella://order/\(Self.order)")!, scheme: "chanclachella"), .order(Self.order))
        XCTAssertEqual(AppLink.parse(url: URL(string: "chanclachella://ticket/\(Self.view)")!, scheme: "chanclachella"), .ticket(Self.view))
        XCTAssertEqual(AppLink.parse(url: URL(string: "chanclachella://ticket/\(Self.manage)")!, scheme: "chanclachella"), .ticket(Self.manage))
        XCTAssertEqual(AppLink.parse(url: URL(string: "CHANCLACHELLA://Order/\(Self.order)")!, scheme: "chanclachella"), .order(Self.order))
    }

    func testAppLinksReadOrdersAndTickets() {
        XCTAssertEqual(AppLink.parse(url: URL(string: "https://fest.example/app/order/\(Self.order)")!, web: web), .order(Self.order))
        XCTAssertEqual(AppLink.parse(url: URL(string: "https://fest.example/app/ticket/\(Self.manage)")!, web: web), .ticket(Self.manage))
    }

    func testABadTokenIsSaidNotOpenedAsTheHome() {
        let bad = [
            "order/\(Self.view)",                                  // a ticket's token as an order
            "ticket/\(Self.order)",                                // an order's token as a ticket
            "order/0A1B2C3D-0000-4000-8000-00000000000A.AbCdEfGhIjKlMnOpQrSt_-", // uppercase id
            "order/0a1b2c3d-0000-4000-8000-00000000000a.AbCdEfGhIjKlMnOpQrSt_",  // 21 characters
            "order/0a1b2c3d-0000-4000-8000-00000000000a.AbCdEfGhIjKlMnOpQrSt_-x",
            "ticket/0a1b2c3d-0000-4000-8000-00000000000b.x.AbCdEfGhIjKlMnOpQrSt_-",
            "ticket/0a1b2c3d-0000-4000-8000-00000000000b.v.AbCdEfGhIjKlMnOpQrSt+-",
            "order",
            "order/\(Self.order)/more",
        ]
        for target in bad {
            XCTAssertEqual(AppLink.parse(url: URL(string: "chanclachella://\(target)")!, scheme: "chanclachella"), .badTicketLink, target)
            XCTAssertEqual(AppLink.parse(url: URL(string: "https://fest.example/app/\(target)")!, web: web), .badTicketLink, target)
        }
        XCTAssertTrue(AppLink.badTicketLink.carriesTicketToken)
        XCTAssertFalse(AppLink.home.carriesTicketToken)
    }

    func testTheAccessTokenGrammar() {
        XCTAssertEqual(AppLink.accessKind(Self.order), .order)
        XCTAssertEqual(AppLink.accessKind(Self.view), .view)
        XCTAssertEqual(AppLink.accessKind(Self.manage), .manage)
        XCTAssertNil(AppLink.accessKind("not-a-token"))
        XCTAssertNil(AppLink.accessKind(""))
    }

    func testTheLinkClaimNeverOpensATicketLink() async {
        defer { StubProtocol.handler = nil }
        for target in ["order/\(Self.order)", "ticket/\(Self.view)", "order/broken"] {
            StubProtocol.handler = { _ in .init(body: Fixtures.json(["link": target])) }
            let claim = LinkClaim(baseURL: URL(string: "https://odeon.test")!, client: Fixtures.client, session: StubProtocol.session())
            let link = await claim.claim(eventId: "e7e00000-0000-4000-8000-000000000001")
            XCTAssertNil(link, target)
        }
        StubProtocol.handler = { _ in .init(body: Fixtures.json(["link": "session/abc"])) }
        let claim = LinkClaim(baseURL: URL(string: "https://odeon.test")!, client: Fixtures.client, session: StubProtocol.session())
        let link = await claim.claim(eventId: "e7e00000-0000-4000-8000-000000000001")
        XCTAssertEqual(link, .entity("session", "abc"))
    }

    func testTheCheckoutAddress() {
        XCTAssertEqual(Checkout.url("https://fest.example/tickets")?.absoluteString, "https://fest.example/tickets?source=app")
        XCTAssertEqual(Checkout.url("https://fest.example/tickets", session: "s1")?.absoluteString, "https://fest.example/tickets?session=s1&source=app")
        XCTAssertEqual(Checkout.url("https://odeon.example/tickets/e1")?.absoluteString, "https://odeon.example/tickets/e1?source=app")
        XCTAssertNil(Checkout.url(nil))
        XCTAssertNil(Checkout.url("ftp://x"))
    }

    /// openodeon Go's test checkout: its key stays, and Go names itself so the order page opens Go.
    func testTheTestCheckoutKeepsItsKey() {
        let test = "https://fest.example/tickets?test=Abc-_123"
        XCTAssertEqual(Checkout.url(test)?.absoluteString, "https://fest.example/tickets?test=Abc-_123&source=app")
        XCTAssertEqual(Checkout.url(test, session: "s1", source: "go")?.absoluteString,
                       "https://fest.example/tickets?test=Abc-_123&session=s1&source=go")
        XCTAssertEqual(Checkout.url("http://localhost:3401/tickets/e1/fr?test=k", source: "go")?.absoluteString,
                       "http://localhost:3401/tickets/e1/fr?test=k&source=go")
    }

    /// A choice made in the app: its lines in the address, then `hold=1`; a session's after it;
    /// Go's test key first, and the claim code in the fragment the wallet adds.
    func testTheAddressOfAChoice() throws {
        XCTAssertEqual(Checkout.url("https://fest.example/tickets", lines: [("t1", 2), ("t2", 0), ("t3", 1)])?.absoluteString,
                       "https://fest.example/tickets?t1=2&t3=1&hold=1&source=app")
        XCTAssertEqual(Checkout.url("https://fest.example/tickets?test=k", session: "s1", lines: [("a", 2)], source: "go")?.absoluteString,
                       "https://fest.example/tickets?test=k&session=s1&a=2&hold=1&source=go")
        // Nothing chosen: no hold.
        XCTAssertEqual(Checkout.url("https://fest.example/tickets", lines: [("t1", 0)])?.absoluteString, "https://fest.example/tickets?source=app")
        let url = try XCTUnwrap(Checkout.url("https://fest.example/tickets?test=k", lines: [("t1", 2)], source: "go"))
        XCTAssertTrue(Checkout.isCheckout(url, ticketsUrl: "https://fest.example/tickets?test=k"))
        XCTAssertEqual(CheckoutClaim.address(url, code: "C0de").absoluteString,
                       "https://fest.example/tickets?test=k&t1=2&hold=1&source=go#claim=C0de")
    }

    /// A step from 0 goes to the fewest per order, a step down from it to 0, never above the most.
    func testTheSteps() {
        XCTAssertEqual(SaleRules.step(0, by: 1, min: 1, max: 10), 1)
        XCTAssertEqual(SaleRules.step(0, by: 1, min: 4, max: 10), 4)
        XCTAssertEqual(SaleRules.step(4, by: -1, min: 4, max: 10), 0)
        XCTAssertEqual(SaleRules.step(5, by: -1, min: 4, max: 10), 4)
        XCTAssertEqual(SaleRules.step(10, by: 1, min: 1, max: 10), 10)
        XCTAssertEqual(SaleRules.step(0, by: -1, min: 1, max: 10), 0)
        XCTAssertEqual(SaleRules.step(0, by: 1, min: 6, max: 4), 4)
    }

    /// The total counts what can be chosen now, at the prices shown, each within its limits; a
    /// type that sold out since it was chosen is left out.
    func testTheTotalOfAChoice() {
        let options = [
            SaleOption(id: "pass", name: "Pass", price: 12_000, max: 4),
            SaleOption(id: "day", name: "Friday", price: 4_550, fewLeft: true),
            SaleOption(id: "gone", name: "Saturday", price: 4_550, closed: .soldOut),
        ]
        let total = SaleRules.total(["pass": 2, "day": 1, "gone": 3, "other": 1], options: options)
        XCTAssertEqual(total.count, 3)
        XCTAssertEqual(total.amount, 28_550)
        XCTAssertEqual(SaleRules.lines(["pass": 9], options: options).map(\.quantity), [4])
    }

    /// A type's state for choosing: its sale's dates first, then the state of the moment.
    func testWhatKeepsATypeFromBeingChosen() throws {
        let now = try Date("2027-07-02T10:00:00Z", strategy: .iso8601)
        func type(saleFrom: String? = nil, saleUntil: String? = nil) -> TicketTypeUpsert {
            TicketTypeUpsert(id: "t", name: "Pass", kind: .admission, scope: .edition, price: 1000, saleFrom: saleFrom, saleUntil: saleUntil,
                             minPerOrder: 2, maxPerOrder: 6, position: 0, status: .published, schemaVersion: 1, updatedAt: "2027-06-01T00:00:00Z")
        }
        let open = SaleOption(type: type(), price: 1000, state: "fewLeft", now: now)
        XCTAssertNil(open.closed)
        XCTAssertTrue(open.fewLeft)
        XCTAssertEqual([open.min, open.max], [2, 6])
        XCTAssertEqual(SaleOption(type: type(), price: 1000, state: "soldOut", now: now).closed, .soldOut)
        XCTAssertEqual(SaleOption(type: type(), price: 1000, state: "inCheckout", now: now).closed, .inCheckout)
        XCTAssertEqual(SaleOption(type: type(saleFrom: "2027-07-05T08:00:00Z"), price: 1000, state: "onSale", now: now).closed,
                       .opens(try Date("2027-07-05T08:00:00Z", strategy: .iso8601)))
        XCTAssertEqual(SaleOption(type: type(saleUntil: "2027-07-01T00:00:00Z"), price: 1000, state: nil, now: now).closed, .ended)
        // A state this build does not know is never chosen.
        XCTAssertEqual(SaleOption(type: type(), price: 1000, state: "paused", now: now).closed, .unavailable)
        XCTAssertNil(SaleOption(type: type(), price: 1000, state: "onSale", now: now).closed)
        XCTAssertTrue(SaleRules.lines(["t": 1], options: [SaleOption(type: type(), price: 1000, state: "paused", now: now)]).isEmpty)
    }

    /// A card of the `tickets` block offers its link on sale only: an availability this build does
    /// not know offers nothing.
    func testATicketsCardSellsOnlyOnSale() throws {
        func offer(_ item: String) throws -> TicketCardOffer {
            TicketCardOffer(try JSONDecoder().decode(TicketsBlockItem.self, from: Data(item.utf8)).availability)
        }
        XCTAssertEqual(try offer(#"{"id":"a","name":"Pass","availability":"paused","link":{"kind":"url","url":"https://fest.example/buy"}}"#), .nothing)
        XCTAssertEqual(try offer(#"{"id":"a","name":"Pass","availability":"onSale"}"#), .buy)
        XCTAssertEqual(try offer(#"{"id":"a","name":"Pass"}"#), .buy)
        XCTAssertEqual(try offer(#"{"id":"a","name":"Pass","availability":"soldOut"}"#), .soldOut)
        XCTAssertEqual(try offer(#"{"id":"a","name":"Pass","availability":"comingSoon"}"#), .comingSoon)
    }

    /// A day ticket is offered until the end of its sale the feed serves (the server's: at the
    /// latest when its last day ends), whatever its days say on the phone's clock.
    @MainActor
    func testADayTicketIsOfferedUntilTheEndOfItsSale() throws {
        let now = try Date("2027-07-11T10:00:00Z", strategy: .iso8601)
        func type(_ id: String, scope: Openodeon.TicketScope, days: [String]? = nil, saleUntil: String? = nil) -> TicketTypeUpsert {
            TicketTypeUpsert(id: id, name: id, kind: .admission, scope: scope, days: days, price: 1000, saleUntil: saleUntil,
                             position: 0, status: .published, schemaVersion: 1, updatedAt: "2027-06-01T00:00:00Z")
        }
        let sale = TicketSale(types: [type("pass", scope: .edition, saleUntil: "2027-07-11T22:00:00Z"),
                                      type("fri", scope: .days, days: ["2027-07-09", "2027-07-10"], saleUntil: "2027-07-10T22:00:00Z"),
                                      type("sat", scope: .days, days: ["2027-07-10", "2027-07-11"], saleUntil: "2027-07-11T22:00:00Z")],
                              availability: nil, checkedAt: nil, fresh: false)
        XCTAssertEqual(sale.passOptions(at: now).map { $0.id }, ["pass", "sat"])
        XCTAssertEqual(sale.passOptions(at: try Date("2027-07-10T21:59:59Z", strategy: .iso8601)).map { $0.id }, ["pass", "fri", "sat"])
    }

    func testPricesInMinorUnits() {
        let en = Locale(identifier: "en_US")
        XCTAssertEqual(TicketMoney.format(minor: 12000, currency: "EUR", locale: en, free: "Free"), "€120")
        XCTAssertEqual(TicketMoney.format(minor: 3450, currency: "EUR", locale: en, free: "Free"), "€34.50")
        XCTAssertEqual(TicketMoney.format(minor: 1500, currency: "JPY", locale: en, free: "Free"), "¥1,500")
        XCTAssertEqual(TicketMoney.format(minor: 0, currency: "EUR", locale: en, free: "Free"), "Free")
    }
}

/// The drawn code reads back as the secret (read by Core Image's detector), on white with a quiet zone of four modules.
final class TicketQRTests: XCTestCase {
    func testTheCodeDecodesToTheSecret() throws {
        // A Base45 secret as the server signs it.
        let secret = "NCF:6ZK4N7$9C-F6:Q1QZ0X1JE2C3%M8W0O.L5HG10*SM6U7JBNVA3:%D9GC2PVM3*I0R8M/BQ9I7KC"
        let image = try XCTUnwrap(TicketQR.image(secret))
        // Quiet zone: the first and last four rows and columns are white; the finder starts at 4.
        let size = image.width
        XCTAssertEqual(image.height, size)
        let pixels = try XCTUnwrap(image.dataProvider?.data as Data?)
        let px = { (x: Int, y: Int) in pixels[y * image.bytesPerRow + x] }
        for i in 0..<size {
            for q in 0..<TicketQR.quietZone {
                XCTAssertEqual(px(i, q), 255)
                XCTAssertEqual(px(q, i), 255)
                XCTAssertEqual(px(i, size - 1 - q), 255)
                XCTAssertEqual(px(size - 1 - q, i), 255)
            }
        }
        XCTAssertEqual(px(4, 4), 0, "the finder pattern starts right after the quiet zone")

        // Scaled up as the screen draws it, then read by Vision.
        let scale = 8
        let big = UIGraphicsImageRenderer(size: CGSize(width: size * scale, height: size * scale), format: {
            let f = UIGraphicsImageRendererFormat(); f.scale = 1; f.opaque = true; return f
        }()).image { ctx in
            ctx.cgContext.interpolationQuality = .none
            ctx.cgContext.draw(image, in: CGRect(x: 0, y: 0, width: size * scale, height: size * scale))
        }
        // Core Image's detector: Vision's needs an inference context the simulator does not have.
        let detector = try XCTUnwrap(CIDetector(ofType: CIDetectorTypeQRCode, context: nil, options: [CIDetectorAccuracy: CIDetectorAccuracyHigh]))
        let payloads = detector.features(in: CIImage(cgImage: big.cgImage!)).compactMap { ($0 as? CIQRCodeFeature)?.messageString }
        XCTAssertEqual(payloads, [secret])
    }
}

/// Claims, the kept links, refreshes and passes, against a fake server.
@MainActor
final class TicketWalletTests: XCTestCase {
    private let eventId = "e7e70000-0000-4000-8000-000000000001"
    private var server: FakeDeviceServer!
    private var identities: MemoryIdentities!
    private var pending: MemoryPending!
    private var tickets: FakeTickets!

    override func setUp() async throws {
        server = FakeDeviceServer()
        server.install()
        identities = MemoryIdentities()
        pending = MemoryPending()
        tickets = FakeTickets()
        let tickets = self.tickets!
        server.routes = { method, parts, body, device in tickets.handle(method, parts, body, device) }
    }

    override func tearDown() async throws {
        StubProtocol.handler = nil
    }

    private func wallet(_ store: ContentStore) -> TicketWallet {
        let sync = DeviceSync(client: DeviceClient(baseURL: URL(string: "https://odeon.test")!, client: Fixtures.client, session: StubProtocol.session()),
                              store: store, identities: identities)
        let w = TicketWallet(store: store, devices: sync, pending: pending)
        let state = DeviceState(appVersion: "0.1.0", build: 10, locale: "en", timeZone: "Europe/Paris", pushToken: nil,
                                apnsEnvironment: .sandbox, notificationsEnabled: false)
        let event = eventId
        w.inputs = { (event, state, "en") }
        return w
    }

    func testAClaimRegistersTheInstallWithoutNotificationsAndKeepsTheTickets() async throws {
        let store = try Fixtures.store()
        let w = wallet(store)
        XCTAssertNil(identities.load(), "no registration yet")
        let notice = await w.claim(order: true, token: TicketLinkTests.order)
        XCTAssertEqual(notice, .claimed(2))
        XCTAssertEqual(server.devices.count, 1, "registered to claim")
        XCTAssertEqual(w.tickets.map(\.id), [FakeTickets.pass, FakeTickets.day])
        XCTAssertEqual(w.pendingCount, 0)
        XCTAssertTrue(pending.load().isEmpty)
        // The token went in a body only.
        XCTAssertFalse(StubProtocol.requests.isEmpty)
        for r in StubProtocol.requests { XCTAssertFalse(r.url!.absoluteString.contains("AbCdEfGh")) }
        // Kept in the store: a new wallet over it shows them offline.
        StubProtocol.handler = nil
        let again = wallet(store)
        await again.load()
        XCTAssertEqual(again.tickets.count, 2)
    }

    func testAClaimWithoutAnswerIsKeptAndSentLater() async throws {
        let store = try Fixtures.store()
        let w = wallet(store)
        let handler = StubProtocol.handler
        StubProtocol.handler = nil
        let notice = await w.claim(order: false, token: TicketLinkTests.manage)
        XCTAssertEqual(notice, .pending)
        XCTAssertEqual(pending.load(), [PendingClaim(order: false, token: TicketLinkTests.manage)])
        XCTAssertEqual(w.pendingCount, 1)
        StubProtocol.handler = handler
        await w.retryPending()
        XCTAssertEqual(w.notice, .claimed(1))
        XCTAssertTrue(pending.load().isEmpty)
        XCTAssertEqual(w.tickets.map(\.id), [FakeTickets.day])
    }

    func testARefusedLinkIsDroppedAndSaid() async throws {
        let w = wallet(try Fixtures.store())
        let notice = await w.claim(order: true, token: "0a1b2c3d-0000-4000-8000-0000000000ff.AbCdEfGhIjKlMnOpQrSt_-")
        XCTAssertEqual(notice, .refused)
        XCTAssertTrue(pending.load().isEmpty)
    }

    func testAnUnpaidOrderIsSavedAndSaysSo() async throws {
        tickets.paid = false
        let w = wallet(try Fixtures.store())
        let notice = await w.claim(order: true, token: TicketLinkTests.order)
        XCTAssertEqual(notice, .claimedUnpaid)
        XCTAssertTrue(w.tickets.isEmpty)
    }

    func testDeletedDataKeepsTheLink() async throws {
        identities.setDeleted(true)
        let w = wallet(try Fixtures.store())
        let notice = await w.claim(order: true, token: TicketLinkTests.order)
        XCTAssertEqual(notice, .syncOff)
        XCTAssertEqual(pending.load().count, 1)
        XCTAssertTrue(server.devices.isEmpty)
    }

    func testARevokedLinkTakesItsTicketsAwayOnRefresh() async throws {
        let w = wallet(try Fixtures.store())
        await w.claim(order: true, token: TicketLinkTests.order)
        XCTAssertEqual(w.tickets.count, 2)
        tickets.revoked = true
        await w.refresh()
        XCTAssertTrue(w.tickets.isEmpty)
    }

    func testARebuiltStoreGetsItsTicketsBackFromTheServer() async throws {
        let dir = FileManager.default.temporaryDirectory.appending(path: "odeon-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        let event = "e7e00000-0000-4000-8000-000000000001"
        let first = try ContentStore.open(event: event, in: dir)
        _ = try first.ensureDeviceId()
        await wallet(first).claim(order: true, token: TicketLinkTests.order)
        // The file is lost: a store rebuilt empty, the identity still in the Keychain.
        try Data(repeating: 0x5a, count: 4096).write(to: dir.appending(path: "\(event).sqlite"))
        try? FileManager.default.removeItem(at: dir.appending(path: "\(event).sqlite-wal"))
        let rebuilt = try ContentStore.open(event: event, in: dir)
        XCTAssertNotNil(rebuilt.store.recovery())
        _ = try rebuilt.ensureDeviceId()
        let w = wallet(rebuilt)
        await w.load()
        XCTAssertTrue(w.tickets.isEmpty)
        let devices = server.devices.count
        await w.refresh()
        XCTAssertEqual(w.tickets.count, 2)
        XCTAssertEqual(server.devices.count, devices, "the same registration")
    }

    func testAnUnknownInstallRegistersAgainAndClaimsItsTicketsAgain() async throws {
        let w = wallet(try Fixtures.store())
        await w.claim(order: true, token: TicketLinkTests.order)
        server.forget(identities.load()!.id)
        await w.refresh()
        XCTAssertEqual(server.devices.count, 1)
        XCTAssertEqual(w.tickets.count, 2, "claimed again with the tickets' own links")
    }

    func testANewIdentityClaimsTheStoredTicketsBeforeItsAnswerReplacesThem() async throws {
        let w = wallet(try Fixtures.store())
        await w.claim(order: true, token: TicketLinkTests.order)
        let first = identities.load()!.id
        // Registered anew elsewhere (another address, a lost Keychain entry): a new device id.
        identities.clear()
        await w.refresh()
        XCTAssertNotEqual(identities.load()?.id, first)
        XCTAssertEqual(w.tickets.count, 2, "claimed again under the new identity, then refreshed")
        tickets.revoked = true
        await w.refresh()
        XCTAssertTrue(w.tickets.isEmpty, "the new identity's answers replace the tickets from then on")
    }

    func testAnIdentityThatKnowsNoneOfTheTicketsNeverWipesThem() async throws {
        let w = wallet(try Fixtures.store())
        await w.claim(order: true, token: TicketLinkTests.order)
        // Another server with the same event: it registers the install and knows no link.
        identities.clear()
        tickets.stranger = true
        await w.refresh()
        XCTAssertEqual(w.tickets.map(\.id), [FakeTickets.pass, FakeTickets.day])
        await w.refresh()
        XCTAssertEqual(w.tickets.count, 2, "still kept, and claimed again at each call")
        // Once the links are taken under the new identity, its answers replace the tickets.
        tickets.stranger = false
        await w.refresh()
        XCTAssertEqual(w.tickets.count, 2)
        tickets.revoked = true
        await w.refresh()
        XCTAssertTrue(w.tickets.isEmpty)
    }

    func testAPassBooksAndCancels() async throws {
        let w = wallet(try Fixtures.store())
        await w.claim(order: true, token: TicketLinkTests.order)
        let sessions = try await w.passSessions(FakeTickets.pass)
        XCTAssertEqual(sessions.entry(session: FakeTickets.session)?.state, "bookable")
        try await w.book(passId: FakeTickets.pass, sessionId: FakeTickets.session)
        XCTAssertEqual(w.bookings(of: FakeTickets.pass).map(\.sessionId), [FakeTickets.session])
        XCTAssertEqual(w.tickets(session: FakeTickets.session).count, 1)
        try await w.cancelBooking(passId: FakeTickets.pass, bookingId: FakeTickets.booking)
        XCTAssertTrue(w.bookings(of: FakeTickets.pass).isEmpty)
        tickets.refuseBooking = "no_uses_left"
        do {
            try await w.book(passId: FakeTickets.pass, sessionId: FakeTickets.session)
            XCTFail("refused")
        } catch {
            XCTAssertEqual(error, .refused("no_uses_left"))
        }
        StubProtocol.handler = nil
        do {
            _ = try await w.passSessions(FakeTickets.pass, fresh: true)
            XCTFail("offline")
        } catch {
            XCTAssertEqual(error, .offline)
        }
    }

    // MARK: A verified address

    func testAnAddressFoundByEmailBringsItsTickets() async throws {
        let w = wallet(try Fixtures.store())
        await w.claim(order: true, token: TicketLinkTests.order)
        // Offered once the server said it sends mail (My tickets asks when it shows).
        await w.readEmailOffer()
        XCTAssertTrue(w.offersEmail)
        try await w.sendEmailCode(" Ana+Fest@example.org ")
        XCTAssertTrue(w.codeWaiting(for: "ana+fest@example.org"))
        do {
            try await w.verifyEmail("ana+fest@example.org", code: "654321")
            XCTFail("a wrong code")
        } catch {
            XCTAssertEqual(error, .codeInvalid)
        }
        let found = try await w.verifyEmail("ana+fest@example.org", code: FakeTickets.emailCode)
        XCTAssertEqual(found, 1)
        XCTAssertEqual(w.notice, .emailFound(1))
        XCTAssertEqual(w.tickets.map(\.id), [FakeTickets.pass, FakeTickets.day, FakeTickets.web])
        XCTAssertEqual(w.ticket(FakeTickets.web)?.byEmail, true)
        XCTAssertEqual(w.emailLink?.email, FakeTickets.webEmail)
        XCTAssertEqual(w.emailLink?.name, "Ana María")
        XCTAssertFalse(w.emailLapsed)
        XCTAssertFalse(w.codeWaiting(for: FakeTickets.webEmail), "the code is spent")
        // The checkout the app opens is filled with the address and the name, in the fragment.
        let opened = w.openCheckout(URL(string: "https://fest.example/tickets?source=app")!)
        let fragment = try XCTUnwrap(opened.fragment(percentEncoded: true))
        XCTAssertTrue(fragment.hasSuffix("&email=ana%2Bfest%40example.org&name=Ana%20Mar%C3%ADa"), fragment)
        // A ticket the address brought is not removed alone.
        do {
            try await w.remove(FakeTickets.web)
            XCTFail("refused")
        } catch {
            XCTAssertEqual(error, .refused("order_from_email"))
        }
    }

    func testAnAddressWithoutOrdersSaysSoHonestly() async throws {
        let w = wallet(try Fixtures.store())
        try await w.sendEmailCode("bea@example.org")
        let found = try await w.verifyEmail("bea@example.org", code: FakeTickets.emailCode)
        XCTAssertEqual(found, 0)
        XCTAssertEqual(w.notice, .emailNone)
        XCTAssertEqual(w.emailLink?.email, "bea@example.org")
    }

    func testAServerWithoutMailHidesTheEntry() async throws {
        tickets.mailAvailable = false
        let w = wallet(try Fixtures.store())
        do {
            try await w.sendEmailCode("ana@example.org")
            XCTFail("no mail")
        } catch {
            XCTAssertEqual(error, .unavailable)
        }
        XCTAssertFalse(w.offersEmail)
        // Kept: a new wallet over the store hides it too.
        let again = wallet(w.store)
        await again.load()
        XCTAssertFalse(again.offersEmail)
    }

    /// The entry shows only once the server said it sends mail, and the answer is kept; the same
    /// on Android.
    func testFindingByEmailIsOfferedOnlyOnceTheServerSaidItSendsMail() async throws {
        tickets.mailAvailable = false
        let store = try Fixtures.store()
        let w = wallet(store)
        await w.load()
        XCTAssertFalse(w.offersEmail, "unknown: hidden")
        await w.readEmailOffer()
        XCTAssertEqual(w.emailAvailable, false)
        XCTAssertFalse(w.offersEmail)
        tickets.mailAvailable = true
        let again = wallet(store)
        await again.load()
        XCTAssertEqual(again.emailAvailable, false, "kept")
        // A refresh reads it again.
        await again.refresh()
        XCTAssertTrue(again.offersEmail)
        let third = wallet(store)
        await third.load()
        XCTAssertTrue(third.offersEmail)
    }

    func testARateLimitSaysHowLongToWait() async throws {
        let w = wallet(try Fixtures.store())
        let inner = StubProtocol.handler
        StubProtocol.handler = { request in
            if request.httpMethod == "POST", request.url?.path.hasSuffix("/email") == true {
                return .init(status: 429, body: Fixtures.json(["error": ["code": "rate_limited"]]), headers: ["Retry-After": "300"])
            }
            return inner?(request)
        }
        do {
            try await w.sendEmailCode("ana@example.org")
            XCTFail("limited")
        } catch {
            XCTAssertEqual(error, .rateLimited(300))
        }
    }

    func testANewIdentityKeepsTheTicketsTheAddressBroughtUntilItIsConfirmedAgain() async throws {
        let w = wallet(try Fixtures.store())
        await w.claim(order: true, token: TicketLinkTests.order)
        try await w.sendEmailCode(FakeTickets.webEmail)
        try await w.verifyEmail(FakeTickets.webEmail, code: FakeTickets.emailCode)
        // Registered anew: the new identity has no address.
        identities.clear()
        await w.refresh()
        let device = try XCTUnwrap(identities.load()?.id)
        XCTAssertEqual(Set(w.tickets.map(\.id)), [FakeTickets.pass, FakeTickets.day, FakeTickets.web], "nothing wiped")
        XCTAssertTrue(w.emailLapsed, "My tickets asks to confirm the address again")
        XCTAssertFalse(tickets.linkClaims[device, default: []].contains(FakeTickets.web), "not claimed by its link")
        await w.refresh()
        XCTAssertNotNil(w.ticket(FakeTickets.web), "kept at every answer until then")
        // Confirmed again: the server's answers stand from then on.
        try await w.sendEmailCode(FakeTickets.webEmail)
        try await w.verifyEmail(FakeTickets.webEmail, code: FakeTickets.emailCode)
        XCTAssertFalse(w.emailLapsed)
        try await w.removeEmail()
        XCTAssertNil(w.emailLink)
        XCTAssertEqual(w.tickets.map(\.id), [FakeTickets.pass, FakeTickets.day], "the address's ticket left, the links' stayed")
    }

    func testDeletingTheDataForgetsTheAddressAndKeepsWhatItBrought() async throws {
        let w = wallet(try Fixtures.store())
        try await w.sendEmailCode(FakeTickets.webEmail)
        try await w.verifyEmail(FakeTickets.webEmail, code: FakeTickets.emailCode)
        try await w.sendEmailCode(FakeTickets.webEmail)
        await w.forgetEmail()
        XCTAssertNil(w.emailLink)
        XCTAssertNil(w.codeSent, "no code screen waits")
        XCTAssertTrue(w.emailLapsed)
        XCTAssertNotNil(w.ticket(FakeTickets.web))
    }

    func testTheCheckoutsFragment() {
        let url = URL(string: "https://fest.example/tickets?session=s1&source=app")!
        let code = String(repeating: "A", count: 43)
        XCTAssertEqual(CheckoutClaim.address(url, code: code).absoluteString, "\(url.absoluteString)#claim=\(code)")
        XCTAssertEqual(CheckoutClaim.address(url, code: code, email: "a+b@x.org", name: "Zoë & Co = 1").absoluteString,
                       "\(url.absoluteString)#claim=\(code)&email=a%2Bb%40x.org&name=Zo%C3%AB%20%26%20Co%20%3D%201")
        XCTAssertEqual(CheckoutClaim.address(url, code: code, email: "a@x.org", name: nil).absoluteString,
                       "\(url.absoluteString)#claim=\(code)&email=a%40x.org")
    }

    // MARK: The home's ticket of the day

    func testTheTicketsOfToday() throws {
        var event = EventInfo.placeholder
        event.timeZoneId = "Europe/Paris"
        event.timeZone = TimeZone(identifier: "Europe/Paris")!
        event.dayStartsAt = "06:00"
        event.startsOn = "2027-07-09"
        event.endsOn = "2027-07-11"
        // 01:30 in Paris on the 11th: still the festival day of the 10th.
        let now = try Date("2027-07-10T23:30:00Z", strategy: .iso8601)
        func t(_ id: String, type: String = "s", start: String? = nil, end: String? = nil, state: String = "valid") -> DeviceTicket {
            var json: [String: Any] = ["id": id, "ticketTypeId": type, "name": id, "state": state, "test": false, "price": 0,
                                       "capability": "manage", "personalized": false, "secret": "S"]
            if let start {
                var session: [String: Any] = ["id": "s-\(id)", "startsAt": start, "cancelled": false]
                if let end { session["endsAt"] = end }
                json["sessionId"] = "s-\(id)"
                json["session"] = session
            }
            return try! JSONDecoder().decode(DeviceTicket.self, from: JSONSerialization.data(withJSONObject: json))
        }
        func type(_ id: String, _ scope: Openodeon.TicketScope, days: [String]? = nil) -> TicketTypeUpsert {
            TicketTypeUpsert(id: id, name: id, kind: .admission, scope: scope, days: days, price: 0, position: 0, status: .published,
                             schemaVersion: 1, updatedAt: "2027-01-01T00:00:00Z")
        }
        let tickets = [
            t("late", start: "2027-07-11T00:00:00Z"),
            t("ended", start: "2027-07-10T18:00:00Z", end: "2027-07-10T20:00:00Z"),
            t("early", start: "2027-07-10T22:00:00Z"),
            t("tomorrow", start: "2027-07-11T18:00:00Z"),
            t("cancelled", start: "2027-07-10T22:00:00Z", state: "cancelled"),
            t("pass", type: "p"),
            t("day10", type: "d10"),
            t("day11", type: "d11"),
            t("unknown", type: "x"),
        ]
        let types = [type("p", .edition), type("d10", .days, days: ["2027-07-10"]), type("d11", .days, days: ["2027-07-11"])]
        XCTAssertEqual(TodayTickets.usable(tickets, types: types, event: event, now: now).map(\.id), ["early", "late", "pass", "day10"])
        // After the edition, a pass is for no day.
        let after = try Date("2027-07-13T12:00:00Z", strategy: .iso8601)
        XCTAssertEqual(TodayTickets.usable(tickets, types: types, event: event, now: after).map(\.id), [])
    }

    func testGroups() throws {
        let now = try Date("2027-07-10T12:00:00Z", strategy: .iso8601)
        func t(_ id: String, start: String? = nil, state: String = "valid", pass: Bool = false) -> DeviceTicket {
            var json: [String: Any] = ["id": id, "ticketTypeId": "t", "name": id, "state": state, "test": false, "price": 0,
                                       "capability": "manage", "personalized": false]
            if let start { json["sessionId"] = "s-\(id)"; json["session"] = ["id": "s-\(id)", "startsAt": start, "cancelled": false] }
            if pass { json["pass"] = ["uses": 0] }
            return try! JSONDecoder().decode(DeviceTicket.self, from: JSONSerialization.data(withJSONObject: json))
        }
        let groups = TicketGroups([t("late", start: "2027-07-11T20:00:00Z"), t("pass", pass: true), t("early", start: "2027-07-10T20:00:00Z"),
                                   t("over", start: "2027-07-08T20:00:00Z"), t("gone", start: "2027-07-12T20:00:00Z", state: "cancelled")], now: now)
        XCTAssertEqual(groups.upcoming.map(\.id), ["early", "late"])
        XCTAssertEqual(groups.passes.map(\.id), ["pass"])
        XCTAssertEqual(Set(groups.past.map(\.id)), ["over", "gone"])
    }
}

/// A checkout opened with a claim code: the code, the timetable of asking, and what each answer
/// does, against the fake server, with a clock that the waits move on.
@MainActor
final class CheckoutClaimTests: XCTestCase {
    private let eventId = "e7e70000-0000-4000-8000-000000000001"
    private let checkout = URL(string: "https://fest.example/tickets?session=s1&source=app")!
    private var server: FakeDeviceServer!
    private var identities: MemoryIdentities!
    private var pending: MemoryPending!
    private var tickets: FakeTickets!
    private var sleeper: Sleeper!

    /// The waits asked for, the clock they move on, and how many more there may be before the
    /// next one throws (ending the asking as a cancelled wait would).
    final class Sleeper: @unchecked Sendable {
        private let lock = NSLock()
        private var _now = Date(timeIntervalSince1970: 1_800_000_000)
        private var _delays: [TimeInterval] = []
        private var _remaining = Int.max
        /// Runs before each wait returns, with how many waits there were.
        var onWait: (@Sendable (Int) -> Void)?
        var now: Date { lock.withLock { _now } }
        var delays: [TimeInterval] { lock.withLock { _delays } }
        var remaining: Int {
            get { lock.withLock { _remaining } }
            set { lock.withLock { _remaining = newValue } }
        }
        func advance(_ s: TimeInterval) { lock.withLock { _now += s } }

        func sleep(_ s: TimeInterval) async throws {
            let count: Int? = lock.withLock {
                guard _remaining > 0 else { return nil }
                _remaining -= 1
                _delays.append(s)
                _now += s
                return _delays.count
            }
            guard let count else { throw CancellationError() }
            onWait?(count)
            await Task.yield()
        }
    }

    override func setUp() async throws {
        server = FakeDeviceServer()
        server.install()
        identities = MemoryIdentities()
        pending = MemoryPending()
        tickets = FakeTickets()
        sleeper = Sleeper()
        let tickets = self.tickets!
        server.routes = { method, parts, body, device in tickets.handle(method, parts, body, device) }
    }

    override func tearDown() async throws {
        StubProtocol.handler = nil
    }

    private func wallet(_ store: ContentStore) -> TicketWallet {
        let sync = DeviceSync(client: DeviceClient(baseURL: URL(string: "https://odeon.test")!, client: Fixtures.client, session: StubProtocol.session()),
                              store: store, identities: identities)
        let sleeper = self.sleeper!
        let w = TicketWallet(store: store, devices: sync, pending: pending, now: { sleeper.now }, sleep: { try await sleeper.sleep($0) })
        let state = DeviceState(appVersion: "0.1.0", build: 10, locale: "en", timeZone: "Europe/Paris", pushToken: nil,
                                apnsEnvironment: .sandbox, notificationsEnabled: false)
        let event = eventId
        w.inputs = { (event, state, "en") }
        return w
    }

    /// Until the wallet stops asking.
    private func settle(_ w: TicketWallet) async {
        for _ in 0..<4000 where w.isWatchingCheckouts {
            try? await Task.sleep(for: .milliseconds(2))
        }
        XCTAssertFalse(w.isWatchingCheckouts, "still asking")
    }

    private var claimCalls: Int { server.calls.filter { $0.hasSuffix("/claims") }.count }

    func testTheTimetable() {
        XCTAssertEqual(CheckoutSchedule.whileOpen(sinceOpened: 0), 4)
        XCTAssertEqual(CheckoutSchedule.whileOpen(sinceOpened: 599), 4)
        XCTAssertEqual(CheckoutSchedule.whileOpen(sinceOpened: 600), 15)
        XCTAssertEqual(CheckoutSchedule.whileOpen(sinceOpened: 44 * 60), 15)
        XCTAssertNil(CheckoutSchedule.whileOpen(sinceOpened: 45 * 60))
        let waits = (0..<20).compactMap { CheckoutSchedule.burst(step: $0) }
        XCTAssertEqual(waits.count, 15)
        XCTAssertEqual(waits.prefix(4), [0, 2, 2, 3])
        XCTAssertEqual(waits.reduce(0, +), 120, "two minutes after it starts")
    }

    func testTheCheckoutIsKnownByItsAddress() {
        let tickets = "https://fest.example/tickets"
        XCTAssertTrue(Checkout.isCheckout(checkout, ticketsUrl: tickets))
        XCTAssertTrue(Checkout.isCheckout(URL(string: "https://fest.example/tickets?test=k&source=go")!, ticketsUrl: "https://fest.example/tickets?test=k"))
        XCTAssertFalse(Checkout.isCheckout(URL(string: "https://fest.example/tickets")!, ticketsUrl: tickets), "not opened as the app's")
        XCTAssertFalse(Checkout.isCheckout(URL(string: "https://other.example/tickets?source=app")!, ticketsUrl: tickets))
        XCTAssertFalse(Checkout.isCheckout(URL(string: "https://fest.example/order/x?source=app")!, ticketsUrl: tickets))
        XCTAssertFalse(Checkout.isCheckout(checkout, ticketsUrl: nil))
    }

    func testACheckoutOpensWithANewCodeKeptSealed() throws {
        sleeper.remaining = 0
        let w = wallet(try Fixtures.store())
        let opened = w.openCheckout(checkout)
        let code = try XCTUnwrap(pending.loadCheckouts().last?.code)
        XCTAssertEqual(opened.absoluteString, "\(checkout.absoluteString)#claim=\(code)")
        XCTAssertNotNil(code.range(of: "^[A-Za-z0-9_-]{43}$", options: .regularExpression))
        XCTAssertNotEqual(CheckoutClaim.newCode(), code)
        // Opened again, the same code: one to ask about however often the checkout opens.
        for _ in 0..<6 { XCTAssertEqual(w.openCheckout(checkout), opened) }
        XCTAssertEqual(pending.loadCheckouts().map(\.code), [code])
        XCTAssertTrue(w.awaitsCheckout)
        // An hour after its last opening it is over: a new one.
        w.checkoutClosed()
        sleeper.advance(61 * 60)
        XCTAssertFalse(w.awaitsCheckout)
        _ = w.openCheckout(checkout)
        XCTAssertEqual(pending.loadCheckouts().count, 1)
        XCTAssertNotEqual(pending.loadCheckouts().last?.code, code)
    }

    func testWaitingThenClaimedKeepsTheTicketsAndClosesTheSheet() async throws {
        let w = wallet(try Fixtures.store())
        var closed = 0
        w.onCheckoutClaimed = { closed += 1 }
        let tickets = self.tickets!
        sleeper.onWait = { n in if n == 3 { tickets.codeState = "claimed" } }
        _ = w.openCheckout(checkout)
        await settle(w)
        XCTAssertEqual(sleeper.delays, [0, 4, 4], "at once, which names the code as the install's, then every 4 seconds while the sheet shows")
        XCTAssertEqual(tickets.asked.count, 3)
        XCTAssertEqual(Set(tickets.asked).count, 1, "the one code")
        XCTAssertEqual(closed, 1)
        XCTAssertEqual(w.notice, .claimed(2))
        XCTAssertEqual(w.tickets.map(\.id), [FakeTickets.pass, FakeTickets.day])
        XCTAssertTrue(pending.loadCheckouts().isEmpty, "the code is spent")
        // The code went in a body only.
        for r in StubProtocol.requests { XCTAssertFalse(r.url!.absoluteString.contains(tickets.asked[0])) }
    }

    func testEndedWhileTheSheetShowsIsAskedAgainThenDroppedOnceClosed() async throws {
        tickets.codeState = "ended"
        let w = wallet(try Fixtures.store())
        sleeper.remaining = 3
        _ = w.openCheckout(checkout)
        await settle(w)
        XCTAssertEqual(tickets.asked.count, 3, "asked after each wait")
        XCTAssertEqual(pending.loadCheckouts().count, 1, "kept while the sheet shows: another hold may come")
        sleeper.remaining = 5
        w.checkoutClosed()
        await settle(w)
        XCTAssertEqual(tickets.asked.count, 4, "once more at once, then dropped")
        XCTAssertEqual(sleeper.delays.last, 0, "the burst starts at once")
        XCTAssertTrue(pending.loadCheckouts().isEmpty)
    }

    func testARateLimitWaitsItsRetryAfter() async throws {
        tickets.codeState = "limited"
        let w = wallet(try Fixtures.store())
        sleeper.remaining = 3
        _ = w.openCheckout(checkout)
        await settle(w)
        XCTAssertEqual(sleeper.delays, [0, 9, 9])
        XCTAssertEqual(pending.loadCheckouts().count, 1)
    }

    func testTheBurstAfterTheSheetClosesStopsAfterTwoMinutes() async throws {
        let w = wallet(try Fixtures.store())
        sleeper.remaining = 0
        _ = w.openCheckout(checkout)
        await settle(w)
        sleeper.remaining = .max
        w.checkoutClosed()
        await settle(w)
        XCTAssertEqual(sleeper.delays, CheckoutSchedule.burstAt.indices.compactMap { CheckoutSchedule.burst(step: $0) })
        XCTAssertEqual(tickets.asked.count, 15)
        XCTAssertEqual(pending.loadCheckouts().count, 1, "still waiting: asked again at the next launch or foreground")
    }

    func testAWaitingCodeIsAskedAboutAtTheNextLaunch() async throws {
        let store = try Fixtures.store()
        let first = wallet(store)
        sleeper.remaining = 0
        _ = first.openCheckout(checkout)
        await settle(first)
        XCTAssertEqual(claimCalls, 0)
        // Relaunched: a new wallet over the same Keychain and store.
        tickets.codeState = "claimed"
        sleeper.remaining = .max
        let again = wallet(store)
        var closed = 0
        again.onCheckoutClaimed = { closed += 1 }
        await again.load()
        again.wakeCheckouts()
        await settle(again)
        XCTAssertEqual(closed, 1)
        XCTAssertEqual(again.tickets.count, 2)
        XCTAssertTrue(pending.loadCheckouts().isEmpty)
        // An hour later a code is not asked about any more.
        sleeper.remaining = 0
        _ = again.openCheckout(checkout)
        await settle(again)
        again.checkoutClosed()
        await settle(again)
        let calls = claimCalls
        sleeper.advance(61 * 60)
        sleeper.remaining = .max
        again.wakeCheckouts()
        await settle(again)
        XCTAssertEqual(claimCalls, calls)
    }

    func testTheLinkFirstThenTheCodeShowsNothingTwice() async throws {
        let w = wallet(try Fixtures.store())
        var closed = 0, paid = 0
        w.onCheckoutClaimed = { closed += 1 }
        w.onCheckoutPaid = { paid += 1 }
        sleeper.remaining = 0
        _ = w.openCheckout(checkout)
        await settle(w)
        // "Save to the app" came first.
        let linked = await w.claim(order: true, token: TicketLinkTests.order)
        XCTAssertEqual(linked, .claimed(2))
        w.notice = nil
        tickets.codeState = "claimed"
        sleeper.remaining = .max
        w.checkoutClosed()
        await settle(w)
        XCTAssertEqual(tickets.asked.count, 1)
        XCTAssertEqual(closed, 0, "no second navigation")
        XCTAssertEqual(paid, 1, "what was chosen is bought all the same")
        XCTAssertNil(w.notice)
        XCTAssertEqual(w.tickets.count, 2)
        XCTAssertTrue(pending.loadCheckouts().isEmpty)
    }

    func testAClaimedCheckoutClosesTheBrowserAndShowsMyTickets() throws {
        let model = try Fixtures.model(try Fixtures.store())
        model.router.browser = Router.BrowserPage(url: checkout, checkout: true)
        model.checkoutClaimed(after: 0)
        XCTAssertNil(model.router.browser)
        let shown = model.router.paths.values.contains { $0.last == .tickets }
        XCTAssertTrue(shown, "My tickets shows")
    }

    func testAClaimedCheckoutLeavesTheConfirmationUpForAMoment() async throws {
        let model = try Fixtures.model(try Fixtures.store())
        model.router.browser = Router.BrowserPage(url: checkout, checkout: true)
        model.checkoutClaimed(after: 0.05)
        XCTAssertNotNil(model.router.browser, "the page still says the app is coming")
        try await Task.sleep(for: .seconds(0.3))
        XCTAssertNil(model.router.browser)
        XCTAssertTrue(model.router.paths.values.contains { $0.last == .tickets }, "My tickets shows")
        // Another page opened meanwhile is not closed.
        model.router.browser = Router.BrowserPage(url: checkout, checkout: true)
        model.checkoutClaimed(after: 0.05)
        let other = Router.BrowserPage(url: URL(string: "https://example.org/")!)
        model.router.browser = other
        try await Task.sleep(for: .seconds(0.3))
        XCTAssertEqual(model.router.browser, other)
    }
}

final class MemoryPending: PendingClaimStore, @unchecked Sendable {
    private let lock = NSLock()
    private var claims: [PendingClaim] = []
    private var checkouts: [CheckoutClaim] = []
    func load() -> [PendingClaim] { lock.withLock { claims } }
    func save(_ claims: [PendingClaim]) { lock.withLock { self.claims = claims } }
    func loadCheckouts() -> [CheckoutClaim] { lock.withLock { checkouts } }
    func saveCheckouts(_ checkouts: [CheckoutClaim]) { lock.withLock { self.checkouts = checkouts } }
}

/// The server's side of claims and passes, for one order: a pass that books sessions and a day
/// ticket; a pass booking is a ticket of its own.
final class FakeTickets: @unchecked Sendable {
    static let pass = "0a1b2c3d-0000-4000-8000-00000000000a"
    static let day = "0a1b2c3d-0000-4000-8000-00000000000b"
    static let booking = "0a1b2c3d-0000-4000-8000-00000000000c"
    static let session = "5e550000-0000-4000-8000-000000000001"

    private let lock = NSLock()
    var paid = true
    var revoked = false
    var refuseBooking: String?
    /// Another server: it knows none of the links.
    var stranger = false
    /// What `POST /claims` answers: `waiting`, `claimed` (the order, claimed for the asking
    /// install), `ended`, or `limited` (429 with `Retry-After: 9`).
    var codeState = "waiting"
    /// The codes asked about, in order.
    private(set) var asked: [String] = []
    /// An order made on the web with `webEmail`, one ticket, which a verified address brings.
    static let web = "0a1b2c3d-0000-4000-8000-00000000000d"
    static let webEmail = "ana+fest@example.org"
    static let emailCode = "123456"
    /// Whether the install's server sends mail.
    var mailAvailable = true
    /// The address each device verified, and the one it was last sent a code for.
    private var verified: [String: String] = [:]
    private var codeFor: [String: String] = [:]
    /// The ticket ids each device claimed by a link (`POST /tickets`), to see none of the address's is.
    private(set) var linkClaims: [String: Set<String>] = [:]
    private var booked = false
    /// What each device claimed: the order, or the ticket ids.
    private var claims: [String: Set<String>] = [:]

    private func ticket(_ id: String) -> [String: Any] {
        var t: [String: Any] = ["id": id, "ticketTypeId": "a1", "name": id == Self.pass ? "5 films" : "Day ticket", "state": "valid",
                                "test": false, "price": 0, "orderCode": "K7Q-4M2", "capability": "manage", "personalized": false,
                                "secret": "SECRET-\(id.suffix(2))", "manageToken": "\(id).m.AbCdEfGhIjKlMnOpQrSt_-",
                                "shareUrl": "https://fest.example/ticket/\(id).m.AbCdEfGhIjKlMnOpQrSt_-"]
        if id == Self.pass { t["pass"] = ["uses": booked ? 1 : 0, "maxUses": 5, "usesLeft": booked ? 4 : 5] }
        if id == Self.web {
            t["name"] = "Weekend pass"
            t["byEmail"] = true
        }
        if id == Self.booking {
            t["bookedWith"] = Self.pass
            t["sessionId"] = Self.session
            t["session"] = ["id": Self.session, "title": "Opening film", "startsAt": "2027-07-10T20:00:00Z", "cancelled": false]
            t.removeValue(forKey: "manageToken")
        }
        return t
    }

    private func list(_ device: String) -> [[String: Any]] {
        guard paid, !revoked else { return [] }
        let ids = claims[device] ?? []
        var out: [[String: Any]] = []
        for id in [Self.pass, Self.day] where ids.contains(id) {
            out.append(ticket(id))
            if id == Self.pass, booked { out.append(ticket(Self.booking)) }
        }
        if verified[device] == Self.webEmail { out.append(ticket(Self.web)) }
        return out
    }

    private func answer(_ device: String, claimed: [String]? = nil, status: Int = 200) -> StubProtocol.Response {
        var body: [String: Any] = ["tickets": list(device)]
        if let claimed { body["claimed"] = claimed }
        return .init(status: status, body: Fixtures.json(body))
    }

    private func error(_ status: Int, _ code: String) -> StubProtocol.Response {
        .init(status: status, body: Fixtures.json(["error": ["code": code]]))
    }

    func handle(_ method: String, _ parts: [String], _ body: [String: Any], _ device: String) -> StubProtocol.Response? {
        lock.withLock {
            switch (method, parts.count, parts.first) {
            case ("POST", 1, "orders"):
                guard !stranger, body["token"] as? String == TicketLinkTests.order else { return error(404, "order_not_found") }
                claims[device, default: []].formUnion([Self.pass, Self.day])
                return answer(device, claimed: paid ? [Self.pass, Self.day] : [])
            case ("POST", 1, "tickets"):
                guard !stranger, let token = body["token"] as? String, let kind = AppLink.accessKind(token), kind != .order else { return error(404, "order_not_found") }
                let id = String(token.prefix(36))
                claims[device, default: []].insert(id)
                linkClaims[device, default: []].insert(id)
                return answer(device, claimed: paid ? [id] : [])
            case ("POST", 1, "claims"):
                asked.append(body["code"] as? String ?? "")
                switch codeState {
                case "claimed":
                    claims[device, default: []].formUnion([Self.pass, Self.day])
                    var out: [String: Any] = ["state": "claimed", "tickets": list(device), "claimed": [Self.pass, Self.day]]
                    out["tickets"] = list(device)
                    return .init(body: Fixtures.json(out))
                case "limited":
                    return .init(status: 429, body: Fixtures.json(["error": ["code": "rate_limited"]]), headers: ["Retry-After": "9"])
                default:
                    return .init(body: Fixtures.json(["state": codeState]))
                }
            case ("GET", 1, "tickets"):
                return answer(device)
            case ("GET", 1, "email"):
                let email = verified[device]
                var out: [String: Any] = ["available": mailAvailable]
                out["email"] = email ?? NSNull()
                out["name"] = email == Self.webEmail ? "Ana María" : NSNull()
                return .init(body: Fixtures.json(out))
            case ("POST", 1, "email"):
                guard mailAvailable else { return error(409, "mail_not_configured") }
                guard let email = body["email"] as? String, email.contains("@") else { return error(400, "invalid_body") }
                codeFor[device] = email.lowercased()
                return .init(status: 202, body: Data())
            case ("POST", 2, "email") where parts[1] == "verify":
                guard let email = body["email"] as? String, codeFor[device] == email.lowercased(),
                      body["code"] as? String == Self.emailCode else { return error(422, "code_invalid") }
                verified[device] = email.lowercased()
                codeFor[device] = nil
                return answer(device)
            case ("DELETE", 1, "email"):
                verified[device] = nil
                return .init(status: 204, body: Data())
            case ("DELETE", 2, "tickets") where parts[1] == Self.web && verified[device] == Self.webEmail:
                return error(409, "order_from_email")
            case ("GET", 3, "tickets") where parts[2] == "sessions":
                let state = booked ? "booked" : "bookable"
                return .init(body: Fixtures.json(["ticketId": parts[1], "uses": ["uses": booked ? 1 : 0, "maxUses": 5],
                                                  "sessions": [["session": ["id": Self.session, "title": "Opening film", "cancelled": false],
                                                                "state": state] as [String: Any]]]))
            case ("POST", 3, "tickets") where parts[2] == "bookings":
                if let refuse = refuseBooking { return error(409, refuse) }
                booked = true
                return answer(device, status: 201)
            case ("DELETE", 4, "tickets") where parts[2] == "bookings":
                booked = false
                return answer(device)
            default:
                return nil
            }
        }
    }
}
